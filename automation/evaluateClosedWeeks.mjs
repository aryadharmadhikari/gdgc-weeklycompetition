// automation/evaluateClosedWeeks.mjs
// Command line entry for grading. Grading and publishing are separate so that
// people can review the marks before students see them:
//   --action grade   [--week <id>] [--force] [--dry-run]
//   --action publish  --week <id>  [--dry-run]

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { gradeWeek } from './gradeWeek.mjs';
import { GradingScheme } from './gradingScheme.mjs';
import { publishWeek } from './publishWeek.mjs';
import { redactEmails } from './redact.mjs';

const SUBMISSION_WINDOW_MS = 2 * 60 * 60 * 1000;

export async function run(db, { action, weekId, force = false, dryRun = false, scheme, now = new Date(), ...gradeOptions }) {
    if (!['grade', 'publish'].includes(action)) throw new Error('Use --action grade or --action publish.');
    if (action === 'publish' && !weekId) throw new Error('Publishing needs a week number.');

    const weeks = await findWeeks(db, { weekId, force, now });
    if (weeks.length === 0) {
        if (weekId) throw new Error(`Week ${weekId} does not exist or has not closed yet.`);
        console.log('No closed weeks are waiting for grading.');
    }
    for (const week of weeks) {
        if (action === 'publish') {
            await publishWeek(db, week, { scheme, dryRun });
        } else if (!await gradeWeek(db, week, { scheme, force, dryRun, ...gradeOptions })) {
            throw new Error('Grading did not finish.');
        }
    }
}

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

/** With a week number, return that week even if it was published before. */
async function findWeeks(db, { weekId, force, now }) {
    const snapshot = await db.collection('weeks').get();
    return snapshot.docs
        .filter(doc => !weekId || String(doc.data().id) === weekId)
        .filter(doc => weekId || doc.data().evaluationStatus !== 'completed')
        .filter(doc => (weekId && force) || isWeekClosed(doc.data(), now))
        .sort((a, b) => Number(a.data().id) - Number(b.data().id));
}

/** Uses FIREBASE_SERVICE_ACCOUNT_JSON (raw or base64 JSON), or a GOOGLE_APPLICATION_CREDENTIALS file. */
function connectFirestore(env = process.env) {
    const raw = env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim()
        || (env.GOOGLE_APPLICATION_CREDENTIALS && readFileSync(env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'));
    if (!raw) throw new Error('Set FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS.');
    initializeApp({ credential: cert(parseServiceAccount(raw)) });
    return getFirestore();
}

function parseServiceAccount(raw) {
    try {
        return JSON.parse(raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8'));
    } catch {
        // The parser's own message quotes the credentials.
        throw new Error('The Firebase service account is not valid JSON.');
    }
}

async function main() {
    const { values } = parseArgs({
        options: {
            action: { type: 'string', default: 'grade' },
            week: { type: 'string' },
            force: { type: 'boolean', default: false },
            'dry-run': { type: 'boolean', default: false }
        }
    });
    await run(connectFirestore(), {
        action: values.action,
        weekId: values.week?.trim(),
        force: values.force,
        dryRun: values['dry-run'],
        scheme: GradingScheme.fromEnv()
    });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch(error => {
        console.error('Grading failed:', redactEmails(error));
        process.exit(1);
    });
}
