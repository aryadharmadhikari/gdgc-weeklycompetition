// automation/scoring.mjs
// Pure scoring, plagiarism verdict, and Rulebook progressive penalty logic.

export const MARKS_PER_QUESTION = 5;

const SCORE_KEY = /^q(\d+)_score$/;

/** Number of questions present in a scores object (q1_score, q2_score, ...). */
function countScoredQuestions(scores) {
    return Math.max(0, ...Object.keys(scores).map(key => Number(key.match(SCORE_KEY)?.[1]) || 0));
}

/**
 * Round and bound each question to 0..MARKS_PER_QUESTION, and recompute the total.
 * Questions the model left out score 0.
 */
export function clampRawScores(raw = {}, questionCount = countScoredQuestions(raw)) {
    const scores = {};
    let total = 0;
    for (let n = 1; n <= questionCount; n++) {
        const value = Math.round(Number(raw[`q${n}_score`]));
        const score = Number.isFinite(value) ? Math.min(MARKS_PER_QUESTION, Math.max(0, value)) : 0;
        scores[`q${n}_score`] = score;
        total += score;
    }
    return { ...scores, total_score: total };
}

/** Take marks away from the last question first, so the parts still add up to the total. */
function deductMarks(scores, marks) {
    const reduced = { ...scores };
    for (let n = countScoredQuestions(scores); n >= 1 && marks > 0; n--) {
        const taken = Math.min(reduced[`q${n}_score`], marks);
        reduced[`q${n}_score`] -= taken;
        marks -= taken;
    }
    return clampRawScores(reduced);
}

/**
 * Combine peer plagiarism results with AI integrity signals into a single verdict.
 * Conservative thresholds prevent false positives on standard optimal DSA code.
 */
export function determinePlagiarismVerdict(peerResult = {}, aiResult = {}) {
    const reasons = [];

    if (peerResult?.peerPlagiarismDetected) {
        const pct = Math.round((peerResult.maxSimilarity || 0) * 100);
        const types = [...new Set((peerResult.matches || []).map(m => m.type))].join('/');
        reasons.push(`Peer plagiarism detected (${pct}% ${types || 'code'} similarity with another submission)`);
    }

    if (aiResult?.prompt_injection_detected) {
        reasons.push('Prompt injection attempt detected in submission');
    }

    if (aiResult?.hardcoding_detected) {
        reasons.push('Hardcoded test-case outputs detected instead of a general algorithm');
    }

    const aiConfidence = Number(aiResult?.ai_plagiarism_confidence) || 0;
    const mismatch = Boolean(aiResult?.explanation_mismatch);

    if (aiConfidence >= 85 && mismatch) {
        reasons.push(`High-confidence AI-generated submission (${aiConfidence}%) with mismatched logic explanation`);
    } else if (aiConfidence >= 92) {
        reasons.push(`Verbatim AI-generated boilerplate detected (${aiConfidence}% confidence)`);
    }

    return {
        isPlagiarized: reasons.length > 0,
        reasons
    };
}

/**
 * Apply the GDGC Rulebook progressive penalty:
 * - No plagiarism: full marks, strikes unchanged
 * - 1st offense (priorStrikes === 0): 50% mark deduction (integer, question marks still add up to the total), strikes -> 1
 * - Repeated offense (priorStrikes >= 1): 0 marks (disqualified for this week), strikes -> priorStrikes + 1
 */
export function applyProgressivePenalty({ rawScores, isPlagiarized, priorStrikes = 0, reasons = [] }) {
    const cleanRaw = clampRawScores(rawScores);
    const strikesBefore = Math.max(0, Number(priorStrikes) || 0);

    if (!isPlagiarized) {
        return {
            finalScores: { ...cleanRaw },
            rawScores: cleanRaw,
            plagiarismFlag: false,
            disqualified: false,
            strikesBefore,
            strikesAfter: strikesBefore,
            penaltyApplied: null,
            reasons: []
        };
    }

    // 2nd+ offense: Immediate disqualification (0 marks for the week)
    if (strikesBefore >= 1) {
        return {
            finalScores: deductMarks(cleanRaw, cleanRaw.total_score),
            rawScores: cleanRaw,
            plagiarismFlag: true,
            disqualified: true,
            strikesBefore,
            strikesAfter: strikesBefore + 1,
            penaltyApplied: '0 marks - Disqualified (repeated plagiarism offense)',
            reasons
        };
    }

    // 1st offense: 50% mark deduction
    const targetTotal = Math.floor(cleanRaw.total_score * 0.5);

    return {
        finalScores: deductMarks(cleanRaw, cleanRaw.total_score - targetTotal),
        rawScores: cleanRaw,
        plagiarismFlag: true,
        disqualified: false,
        strikesBefore,
        strikesAfter: 1,
        penaltyApplied: '50% mark deduction (1st plagiarism offense)',
        reasons
    };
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
