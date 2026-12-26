// automation/submissions.mjs
// Reads a week's submissions and their private evaluations.

import { isLate } from './contestWindow.mjs';
import { toMillisSafe } from './scoring.mjs';

// Students can read their own submission, so marks and remarks live in this separate
// collection. No Firestore rule opens it, so only the Admin SDK and the console can read it.
const EVALUATIONS_COLLECTION = 'evaluations';

/** Load each on-time submission with its evaluation, or null if it still needs grading. */
export async function loadSubmissions(db, week) {
    const snapshot = await db.collection('submissions').where('weekId', '==', String(week.id)).get();
    const submissions = [];
    snapshot.forEach(doc => submissions.push({ id: doc.id, data: doc.data() }));

    const onTime = submissions.filter(({ data }) => data.student_email && !isLate(data, week));
    if (onTime.length < submissions.length) {
        console.log(`Week ${week.id}: ignored ${submissions.length - onTime.length} late or incomplete submissions.`);
    }
    return Promise.all(onTime
        .map(async ({ id, data }) => {
            const evaluationRef = db.collection(EVALUATIONS_COLLECTION).doc(id);
            const evaluation = await evaluationRef.get();
            return { data, evaluationRef, evaluation: currentEvaluation(evaluation, data) };
        }));
}

/** An evaluation with blank marks, or of an older version of the answers, does not count. */
function currentEvaluation(snapshot, submission) {
    if (!snapshot.exists) return null;
    const evaluation = snapshot.data();
    const isGraded = Object.values(evaluation.scores ?? {}).every(score => score !== null);
    const isCurrent = evaluation.submittedAtMs === toMillisSafe(submission.submittedAt);
    return isGraded && isCurrent ? evaluation : null;
}
