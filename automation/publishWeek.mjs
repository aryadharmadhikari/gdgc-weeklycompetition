// automation/publishWeek.mjs
// Step 2: put the reviewed totals on the public leaderboard and release the official solutions.

import { getParticipantId } from './participantIds.mjs';
import { computeSubmissionTiming } from './scoring.mjs';
import { loadSubmissions } from './submissions.mjs';

export async function publishWeek(db, weekSnap, { scheme, dryRun = false }) {
    const week = weekSnap.data();
    scheme.assertCovers(week);
    const submissions = await loadSubmissions(db, week);
    const ungradedCount = submissions.filter(({ evaluation }) => !evaluation).length;
    if (submissions.length === 0) throw new Error(`Week ${week.id} has no submissions to publish.`);
    if (ungradedCount > 0) throw new Error(`Week ${week.id} still has ${ungradedCount} ungraded submissions.`);

    const users = [];
    for (const submission of submissions) {
        users.push(await buildEntry(db, submission, week, { scheme, dryRun }));
    }
    if (!dryRun) {
        await db.collection('leaderboard').doc(`week_${week.id}`).set({
            weekNo: Number(week.id),
            publishedAt: new Date().toISOString(),
            users
        });
        await weekSnap.ref.update({ evaluationStatus: 'completed', solutionsReleased: true });
    }
    console.log(`Week ${week.id}: ${dryRun ? 'would publish' : 'published'} ${users.length} students.`);
}

/** This document is public. Marks per question would reveal the grading scheme. */
async function buildEntry(db, { data, evaluation }, week, { scheme, dryRun }) {
    const scores = scheme.clampScores(evaluation.scores);
    return {
        participantId: await getParticipantId(db, data.student_email, { dryRun }),
        name: data.student_name || await findProfileName(db, data.student_email) || 'Unknown Participant',
        total_score: scores.reduce((sum, score) => sum + score, 0),
        solved_count: scores.filter(score => score > 0).length,
        ...computeSubmissionTiming(data.submittedAt, week.startDate)
    };
}

async function findProfileName(db, email) {
    const profile = await db.collection('users').doc(email).get();
    return profile.exists ? profile.data().name : null;
}
