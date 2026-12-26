// automation/gradeWeek.mjs
// Step 1: grade every submission privately. Nothing here is visible to students.

import { evaluateSubmissionWithAI } from './llm.mjs';
import { redactEmails } from './redact.mjs';
import { toMillisSafe } from './scoring.mjs';
import { loadSubmissions } from './submissions.mjs';

const DEFAULT_DELAY_MS = 3500;

/**
 * Returns true once every submission has an evaluation.
 * Each one is saved as it is graded, so a run that hits the AI limit can be continued later.
 */
export async function gradeWeek(db, weekSnap, { scheme, force = false, dryRun = false, evaluate = evaluateSubmissionWithAI, delayMs = readDelay() }) {
    const week = weekSnap.data();
    scheme.assertCovers(week);
    const submissions = await loadSubmissions(db, String(week.id));
    const pending = submissions.filter(({ evaluation }) => force || !evaluation);
    console.log(`Week ${week.id}: ${submissions.length} submissions, ${pending.length} to grade.`);

    let gradedCount = 0;
    for (const submission of pending) {
        try {
            const result = await evaluate(week, submission.data, scheme);
            if (!dryRun) await saveEvaluation(submission, week, result);
        } catch (error) {
            console.error(`Stopped after ${gradedCount}/${pending.length}: ${redactEmails(error.message)}`);
            break;
        }
        gradedCount++;
        console.log(`  Graded ${gradedCount}/${pending.length}`);
        if (gradedCount < pending.length) await new Promise(resolve => setTimeout(resolve, delayMs));
    }

    const isComplete = gradedCount === pending.length;
    if (!dryRun && submissions.length > 0) {
        await weekSnap.ref.update({ evaluationStatus: isComplete ? 'graded' : 'in_progress' });
    }
    console.log(isComplete
        ? `Week ${week.id}: grading finished. Nothing is published yet.`
        : `Week ${week.id}: grading is incomplete. Run it again to continue.`);
    return isComplete;
}

/** Reviewers correct `scores` in the Firebase console. Publishing uses whatever is there. */
async function saveEvaluation({ data, evaluationRef }, week, { scores, remarks, model }) {
    await evaluationRef.set({
        weekId: String(week.id),
        student_email: data.student_email,
        student_name: data.student_name || null,
        submittedAtMs: toMillisSafe(data.submittedAt),
        scores,
        remarks,
        model,
        gradedAt: new Date().toISOString()
    });
}

function readDelay() {
    const delay = Number(process.env.AI_DELAY_MS || DEFAULT_DELAY_MS);
    return delay >= 0 ? delay : DEFAULT_DELAY_MS;
}
