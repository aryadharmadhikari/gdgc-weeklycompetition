// automation/scoring.mjs
// Explanation parsing and submission timing (speed tie-breaker).

/**
 * Extract the logic explanation and QnA from the composite qna field stored by LiveQuiz.jsx.
 */
export function parseExplanationAndQna(rawQna = '') {
    if (typeof rawQna !== 'string') return { explanation: '', qna: '' };
    if (rawQna.includes('|||EXPL|||')) {
        const [explanation, ...rest] = rawQna.split('|||EXPL|||');
        return {
            explanation: (explanation || '').trim(),
            qna: rest.join('|||EXPL|||').trim()
        };
    }
    return { explanation: '', qna: rawQna.trim() };
}

/**
 * Convert a Firestore Timestamp / Date / ISO string / epoch number to epoch milliseconds.
 */
export function toMillisSafe(value) {
    if (value == null) return null;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value?.toMillis === 'function') return value.toMillis();
    if (typeof value?._seconds === 'number') {
        return value._seconds * 1000 + Math.floor((value._nanoseconds || 0) / 1e6);
    }
    if (typeof value?.seconds === 'number') {
        return value.seconds * 1000 + Math.floor((value.nanoseconds || 0) / 1e6);
    }
    const parsed = new Date(value).getTime();
    return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Compute submission timestamp and elapsed time since week start (for the submission-speed tie-breaker).
 */
export function computeSubmissionTiming(submittedAt, weekStartDate) {
    const submittedAtMs = toMillisSafe(submittedAt);
    const weekStartMs = toMillisSafe(weekStartDate);
    if (submittedAtMs == null) {
        return { submittedAtMs: null, submissionOffsetMs: null };
    }
    const submissionOffsetMs = weekStartMs != null
        ? Math.max(0, submittedAtMs - weekStartMs)
        : null;
    return { submittedAtMs, submissionOffsetMs };
}
