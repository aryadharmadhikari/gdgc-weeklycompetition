// automation/participantIds.mjs
// Leaderboard documents are public, so they identify students by a random ID, not by email.

import { randomUUID } from 'node:crypto';

// Only the grader uses this collection. If the ID were in the user's own profile,
// a student who can edit it could move points to another student.
const PARTICIPANT_IDS_COLLECTION = 'participant_ids';

/** Return the student's ID, which stays the same every week so points and streaks add up. */
export async function getParticipantId(db, email, { dryRun = false } = {}) {
    const ref = db.collection(PARTICIPANT_IDS_COLLECTION).doc(email);
    const snap = await ref.get();
    const existingId = snap.exists ? snap.data().participantId : null;
    if (existingId) return existingId;

    const participantId = randomUUID();
    if (!dryRun) await ref.set({ participantId });
    return participantId;
}
