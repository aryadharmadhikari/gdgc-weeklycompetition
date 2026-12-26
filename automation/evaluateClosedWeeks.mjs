// automation/evaluateClosedWeeks.mjs
// Automatically evaluates closed competition weeks (now > startDate + 7 days),
// runs peer + AI plagiarism detection with Rulebook progressive penalties,
// checkpoints per-student progress for OpenRouter :free daily limits,
// and publishes leaderboard/week_{id} in Firestore with zero manual review.

import { readFileSync, existsSync } from 'node:fs';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { detectWeekPeerPlagiarism } from './plagiarism.mjs';
import { evaluateSubmissionWithAI } from './llm.mjs';
import { getParticipantId } from './participantIds.mjs';
import { redactEmails } from './redact.mjs';
import { determinePlagiarismVerdict, applyProgressivePenalty, computeSubmissionTiming, MARKS_PER_QUESTION } from './scoring.mjs';

const WEEKS_COLLECTION = 'weeks';
const SUBMISSIONS_COLLECTION = 'submissions';
const USERS_COLLECTION = 'users';
const LEADERBOARD_COLLECTION = 'leaderboard';

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Check if a week has passed its 7-day submission window (matches quizService.jsx).
 */
export function isWeekClosed(weekData, now = new Date()) {
    if (!weekData || !weekData.isVisible || !weekData.startDate) return false;
    const start = new Date(weekData.startDate);
    if (Number.isNaN(start.getTime())) return false;
    const deadline = new Date(start);
    deadline.setDate(start.getDate() + 7);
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
                evaluatedCount: 0,
                plagiarismFlaggedCount: 0
            });
        }
        return { weekId, status: 'completed', count: 0, flagged: 0 };
    }

    console.log(`Week ${weekId}: Found ${submissions.length} submissions. Running all-pairs peer plagiarism check...`);

    // 2. Deterministic all-pairs peer plagiarism detection across the full cohort
    const peerMap = detectWeekPeerPlagiarism(submissions);
    const peerFlaggedCount = [...peerMap.values()].filter(v => v.peerPlagiarismDetected).length;
    console.log(`Week ${weekId}: Peer plagiarism check done (${peerFlaggedCount} flagged).`);

    // 3. Evaluate each student via Groq (primary) / OpenRouter (fallback), checkpointing each result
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

    // 4. Compute final scores with Rulebook progressive plagiarism penalties
    const leaderboardUsers = [];
    let totalFlagged = 0;

    for (const sub of submissions) {
        const email = sub.student_email;
        if (!email) continue;

        const aiEval = aiResultsByEmail.get(email);
        const peerResult = peerMap.get(email) || { peerPlagiarismDetected: false, maxSimilarity: 0, matches: [] };
        const verdict = determinePlagiarismVerdict(peerResult, aiEval);

        // Fetch existing user strike count (ignoring any prior record for THIS same weekId on --force reruns)
        const userRef = db.collection(USERS_COLLECTION).doc(email);
        const userSnap = await userRef.get();
        const userDoc = userSnap.exists ? userSnap.data() : {};
        const existingHistory = Array.isArray(userDoc.plagiarismHistory) ? userDoc.plagiarismHistory : [];
        const otherWeeksHistory = existingHistory.filter(h => String(h.weekId) !== weekId);
        const priorStrikes = otherWeeksHistory.length > 0
            ? otherWeeksHistory.length
            : (existingHistory.some(h => String(h.weekId) === weekId)
                ? Math.max(0, (Number(userDoc.plagiarismStrikes) || 1) - 1)
                : Number(userDoc.plagiarismStrikes) || 0);

        const penalized = applyProgressivePenalty({
            rawScores: aiEval,
            isPlagiarized: verdict.isPlagiarized,
            priorStrikes,
            reasons: verdict.reasons
        });

        if (penalized.plagiarismFlag) {
            totalFlagged++;
        }

        const timing = computeSubmissionTiming(sub.submittedAt, weekData.startDate);

        leaderboardUsers.push({
            participantId: await getParticipantId(db, email, { dryRun }),
            name: sub.student_name || userDoc.name || 'Unknown Participant',
            ...penalized.finalScores,
            submittedAtMs: timing.submittedAtMs,
            submissionOffsetMs: timing.submissionOffsetMs,
            plagiarismFlag: penalized.plagiarismFlag,
            disqualified: penalized.disqualified,
            penaltyApplied: penalized.penaltyApplied
        });

        if (!dryRun) {
            // Save final evaluation audit record on the submission document
            await sub.ref.update({
                status: penalized.disqualified ? 'disqualified' : 'evaluated',
                evaluation: {
                    rawScores: penalized.rawScores,
                    finalScores: penalized.finalScores,
                    plagiarismFlag: penalized.plagiarismFlag,
                    disqualified: penalized.disqualified,
                    penaltyApplied: penalized.penaltyApplied,
                    reasons: penalized.reasons,
                    peerMatches: peerResult.matches.slice(0, 5),
                    feedback: aiEval.feedback,
                    providerUsed: aiEval.providerUsed || 'unknown',
                    modelUsed: aiEval.modelUsed,
                    evaluatedAt: new Date().toISOString()
                }
            });

            // Update student's plagiarism strike history if user doc exists
            if (userSnap.exists) {
                const updatedHistory = penalized.plagiarismFlag
                    ? [
                        ...otherWeeksHistory,
                        {
                            weekId,
                            reasons: penalized.reasons,
                            penaltyApplied: penalized.penaltyApplied,
                            recordedAt: new Date().toISOString()
                        }
                    ]
                    : otherWeeksHistory;

                await userRef.update({
                    plagiarismStrikes: penalized.strikesAfter,
                    plagiarismHistory: updatedHistory
                });
            }
        }
    }

    // 5. Publish leaderboard/week_{weekId} and mark week completed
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
            evaluatedCount: leaderboardUsers.length,
            plagiarismFlaggedCount: totalFlagged
        });
    }

    console.log(
        `Week ${weekId}: ${dryRun ? '[DRY RUN] Would publish' : 'Published'} ${leaderboardDocId} with ${leaderboardUsers.length} students (${totalFlagged} plagiarism-flagged).`
    );

    return {
        weekId,
        status: 'completed',
        count: leaderboardUsers.length,
        flagged: totalFlagged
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

    // Process weeks in chronological week-number order so progressive strikes apply in order!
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
