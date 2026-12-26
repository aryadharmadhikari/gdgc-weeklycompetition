// automation/evaluateClosedWeeks.mjs
// Automatically evaluates closed competition weeks (now > startDate + 2 hours),
// checkpoints per-student progress for free-tier daily limits,
// and publishes leaderboard/week_{id} in Firestore with zero manual review.

import { readFileSync, existsSync } from 'node:fs';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { evaluateSubmissionWithAI } from './llm.mjs';
import { getParticipantId } from './participantIds.mjs';
import { redactEmails } from './redact.mjs';
import { clampRawScores, computeSubmissionTiming, MARKS_PER_QUESTION } from './scoring.mjs';

const WEEKS_COLLECTION = 'weeks';
const SUBMISSIONS_COLLECTION = 'submissions';
const USERS_COLLECTION = 'users';
const LEADERBOARD_COLLECTION = 'leaderboard';

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

const SUBMISSION_WINDOW_HOURS = 2;
const SUBMISSION_WINDOW_MS = SUBMISSION_WINDOW_HOURS * 60 * 60 * 1000;

/**
 * Check if a week has passed its 2-hour submission window plus any admin extension (matches quizService.jsx).
 */
export function isWeekClosed(weekData, now = new Date()) {
    if (!weekData || !weekData.isVisible || !weekData.startDate) return false;
    const start = new Date(weekData.startDate);
    if (Number.isNaN(start.getTime())) return false;
    const rawExt = Number(weekData.extensionMinutes);
    const extraMs = Number.isFinite(rawExt) && rawExt > 0 ? Math.floor(rawExt) * 60 * 1000 : 0;
    const deadline = new Date(start.getTime() + SUBMISSION_WINDOW_MS + extraMs);
    return now > deadline;
}

/**
 * Parse CLI flags: --week <id> --force --dry-run
 */
function parseCliArgs(argv = process.argv.slice(2)) {
    const opts = { weekId: null, force: false, dryRun: false };
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--week' && argv[i + 1]) {
            opts.weekId = String(argv[++i]).trim();
        } else if (arg.startsWith('--week=')) {
            opts.weekId = arg.split('=')[1].trim();
        } else if (arg === '--force') {
            opts.force = true;
        } else if (arg === '--dry-run') {
            opts.dryRun = true;
        }
    }
    return opts;
}

/**
 * Initialize Firebase Admin SDK from FIREBASE_SERVICE_ACCOUNT_JSON (raw JSON or base64)
 * or GOOGLE_APPLICATION_CREDENTIALS file path.
 */
function initFirestore() {
    if (getApps().length === 0) {
        const rawCred = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
        const credFilePath = process.env.GOOGLE_APPLICATION_CREDENTIALS;

        let serviceAccount = null;

        if (rawCred && rawCred.trim()) {
            const trimmed = rawCred.trim();
            const jsonStr = trimmed.startsWith('{')
                ? trimmed
                : Buffer.from(trimmed, 'base64').toString('utf8');
            serviceAccount = JSON.parse(jsonStr);
        } else if (credFilePath && existsSync(credFilePath)) {
            serviceAccount = JSON.parse(readFileSync(credFilePath, 'utf8'));
        } else {
            throw new Error(
                'Missing Firebase Admin credentials. Set FIREBASE_SERVICE_ACCOUNT_JSON (raw or base64 JSON) or GOOGLE_APPLICATION_CREDENTIALS.'
            );
        }

        initializeApp({ credential: cert(serviceAccount) });
    }
    return getFirestore();
}

/**
 * Evaluate a single closed week and publish its leaderboard document.
 */
export async function processWeek(db, weekDocSnap, { force = false, dryRun = false }) {
    const weekData = weekDocSnap.data();
    const weekId = String(weekData.id);
    const weekRef = weekDocSnap.ref;
    const leaderboardDocId = `week_${weekId}`;
    const leaderboardRef = db.collection(LEADERBOARD_COLLECTION).doc(leaderboardDocId);

    console.log(`\n=== Evaluating Week ${weekId} (${weekData.title || weekDocSnap.id}) ===`);

    // 1. Fetch all submissions for this week
    const subSnap = await db
        .collection(SUBMISSIONS_COLLECTION)
        .where('weekId', '==', weekId)
        .get();

    const submissions = [];
    subSnap.forEach(doc => {
        submissions.push({ docId: doc.id, ref: doc.ref, ...doc.data() });
    });

    if (submissions.length === 0) {
        console.log(`Week ${weekId}: 0 submissions found. Skipping leaderboard write to preserve streaks.`);
        if (!dryRun) {
            await weekRef.update({
                evaluationStatus: 'completed',
                evaluatedAt: FieldValue.serverTimestamp(),
                evaluatedCount: 0
            });
        }
        return { weekId, status: 'completed', count: 0 };
    }

    console.log(`Week ${weekId}: Found ${submissions.length} submissions. Starting AI evaluation...`);

    // 2. Evaluate each student via Groq (primary) / OpenRouter (fallback), checkpointing each result
    const delayMs = Math.max(0, Number(process.env.AI_DELAY_MS ?? process.env.OPENROUTER_DELAY_MS ?? 3500));
    const aiResultsByEmail = new Map();
    let hitDailyQuota = false;

    for (let i = 0; i < submissions.length; i++) {
        const sub = submissions[i];
        const email = sub.student_email;

        if (!email) {
            console.warn(`  [${i + 1}/${submissions.length}] Skipping submission: missing student_email.`);
            continue;
        }

        // Reuse checkpointed AI evaluation from a previous partial run unless --force
        if (!force && sub.aiEvaluation && typeof sub.aiEvaluation.total_score === 'number') {
            console.log(`  [${i + 1}/${submissions.length}] Reusing cached AI evaluation`);
            aiResultsByEmail.set(email, sub.aiEvaluation);
            continue;
        }

        try {
            console.log(`  [${i + 1}/${submissions.length}] Grading submission...`);
            const aiEval = await evaluateSubmissionWithAI(weekData, sub);
            console.log(`    -> Score: ${aiEval.total_score}/${weekData.questions.length * MARKS_PER_QUESTION} (${aiEval.providerUsed}:${aiEval.modelUsed})`);
            aiResultsByEmail.set(email, aiEval);

            if (!dryRun) {
                await sub.ref.update({
                    aiEvaluation: {
                        ...aiEval,
                        evaluatedAt: new Date().toISOString()
                    }
                });
            }

            // Pace requests to stay smoothly within free-tier RPM/TPM limits
            if (i < submissions.length - 1 && delayMs > 0) {
                await sleep(delayMs);
            }
        } catch (err) {
            if (err?.code === 'AI_DAILY_LIMIT' || err?.code === 'OPENROUTER_DAILY_LIMIT') {
                console.warn(`AI daily free quota reached at submission ${i + 1}/${submissions.length}. Progress saved; will resume on next scheduled run.`);
                hitDailyQuota = true;
                break;
            }
            console.error(`  [${i + 1}/${submissions.length}] Error grading submission: ${redactEmails(err?.message ?? err)}`);
            hitDailyQuota = true;
            break;
        }
    }

    // Do NOT publish a partial leaderboard if any student failed or hit quota
    if (hitDailyQuota || aiResultsByEmail.size < submissions.filter(s => s.student_email).length) {
        if (!dryRun) {
            await weekRef.update({
                evaluationStatus: 'in_progress',
                lastEvaluationAttemptAt: FieldValue.serverTimestamp(),
                evaluatedProgress: `${aiResultsByEmail.size}/${submissions.length}`
            });
        }
        console.log(`Week ${weekId}: Saved partial progress (${aiResultsByEmail.size}/${submissions.length}). Leaderboard will publish once all students are evaluated.`);
        return { weekId, status: 'in_progress', count: aiResultsByEmail.size };
    }

    // 3. Build final leaderboard entries directly from each student's earned AI scores
    const leaderboardUsers = [];
    const questionCount = Array.isArray(weekData.questions) && weekData.questions.length > 0
        ? weekData.questions.length
        : undefined;

    for (const sub of submissions) {
        const email = sub.student_email;
        if (!email) continue;

        const aiEval = aiResultsByEmail.get(email);
        const finalScores = clampRawScores(aiEval, questionCount);
        const timing = computeSubmissionTiming(sub.submittedAt, weekData.startDate);

        let studentName = sub.student_name;
        if (!studentName) {
            const userSnap = await db.collection(USERS_COLLECTION).doc(email).get();
            studentName = userSnap.exists ? userSnap.data()?.name : null;
        }

        leaderboardUsers.push({
            participantId: await getParticipantId(db, email, { dryRun }),
            name: studentName || 'Unknown Participant',
            ...finalScores,
            submittedAtMs: timing.submittedAtMs,
            submissionOffsetMs: timing.submissionOffsetMs
        });

        if (!dryRun) {
            // Save final evaluation audit record on the submission document
            await sub.ref.update({
                status: 'evaluated',
                evaluation: {
                    finalScores,
                    feedback: aiEval.feedback,
                    providerUsed: aiEval.providerUsed || 'unknown',
                    modelUsed: aiEval.modelUsed,
                    evaluatedAt: new Date().toISOString()
                }
            });
        }
    }

    // 4. Publish leaderboard/week_{weekId} and mark week completed
    if (!dryRun) {
        await leaderboardRef.set({
            weekNo: Number(weekId),
            evaluatedAt: FieldValue.serverTimestamp(),
            evaluatedBy: 'ai-auto-evaluator',
            users: leaderboardUsers
        });

        await weekRef.update({
            evaluationStatus: 'completed',
            evaluatedAt: FieldValue.serverTimestamp(),
            evaluatedCount: leaderboardUsers.length
        });
    }

    console.log(
        `Week ${weekId}: ${dryRun ? '[DRY RUN] Would publish' : 'Published'} ${leaderboardDocId} with ${leaderboardUsers.length} students.`
    );

    return {
        weekId,
        status: 'completed',
        count: leaderboardUsers.length
    };
}

/**
 * Main entrypoint: scans for all closed, unevaluated weeks and processes them in order.
 */
async function main() {
    const cli = parseCliArgs();
    const db = initFirestore();
    const now = new Date();

    console.log(`Starting automated closed-week evaluator at ${now.toISOString()}`);
    if (cli.dryRun) console.log('Running in --dry-run mode (no Firestore writes).');

    const weeksSnap = await db.collection(WEEKS_COLLECTION).get();
    const candidateWeeks = [];

    for (const docSnap of weeksSnap.docs) {
        const data = docSnap.data();
        const idStr = String(data.id);

        if (cli.weekId && idStr !== cli.weekId) continue;

        if (!cli.force && !isWeekClosed(data, now)) {
            continue;
        }

        // Check if already evaluated (unless --force)
        if (!cli.force) {
            if (data.evaluationStatus === 'completed') continue;
            const lbSnap = await db.collection(LEADERBOARD_COLLECTION).doc(`week_${idStr}`).get();
            if (lbSnap.exists) {
                // Backfill evaluationStatus so future checks are instant
                if (!cli.dryRun) {
                    await docSnap.ref.update({ evaluationStatus: 'completed' });
                }
                continue;
            }
        }

        candidateWeeks.push(docSnap);
    }

    candidateWeeks.sort((a, b) => Number(a.data().id) - Number(b.data().id));

    if (candidateWeeks.length === 0) {
        console.log('No newly closed weeks pending evaluation. Exiting cleanly.');
        return;
    }

    console.log(`Found ${candidateWeeks.length} closed week(s) to evaluate: ${candidateWeeks.map(w => w.data().id).join(', ')}`);

    for (const weekSnap of candidateWeeks) {
        const result = await processWeek(db, weekSnap, cli);
        if (result.status === 'in_progress') {
            // Stop here if quota was hit; next scheduled run will resume cleanly
            break;
        }
    }

    console.log('\nAutomated evaluation run finished.');
}

// Run when executed directly from CLI
const isDirectExecution = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());
if (isDirectExecution) {
    main().catch(err => {
        console.error('Fatal evaluator error:', redactEmails(err));
        process.exit(1);
    });
}
