// automation/submissions.mjs
// Reads a week's submissions and their private evaluations.

import { toMillisSafe } from './scoring.mjs';

// Students can read their own submission, so marks and remarks live in this separate
// collection. No Firestore rule opens it, so only the Admin SDK and the console can read it.
const EVALUATIONS_COLLECTION = 'evaluations';

/** Load each submission with its evaluation, or null if it still needs grading. */
export async function loadSubmissions(db, weekId) {
    const snapshot = await db.collection('submissions').where('weekId', '==', weekId).get();
    const submissions = [];
    snapshot.forEach(doc => submissions.push({ id: doc.id, data: doc.data() }));

    return Promise.all(submissions
        .filter(({ data }) => data.student_email)
        .map(async ({ id, data }) => {
            const evaluationRef = db.collection(EVALUATIONS_COLLECTION).doc(id);
            const evaluation = await evaluationRef.get();
            return { data, evaluationRef, evaluation: currentEvaluation(evaluation, data) };
        }));
}

/** An evaluation of an older version of the answers does not count. */
function currentEvaluation(snapshot, submission) {
    if (!snapshot.exists) return null;
    const evaluation = snapshot.data();
    return evaluation.submittedAtMs === toMillisSafe(submission.submittedAt) ? evaluation : null;
}
