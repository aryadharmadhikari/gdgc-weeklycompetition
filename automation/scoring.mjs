// automation/scoring.mjs
// Pure scoring, plagiarism verdict, and Rulebook progressive penalty logic.

/**
 * Clamp and normalize raw AI evaluation scores strictly to GDGC Rulebook limits:
 *   Q1: 0..1, Q2: 0..1, Q3: 0..8, Total: 0..10
 */
export function clampRawScores(raw = {}) {
    const clampInt = (val, min, max) => {
        const n = Number(val);
        if (!Number.isFinite(n)) return min;
        return Math.min(max, Math.max(min, Math.round(n)));
    };

    const q1_score = clampInt(raw.q1_score, 0, 1);
    const q2_score = clampInt(raw.q2_score, 0, 1);
    const q3_score = clampInt(raw.q3_score, 0, 8);
    const total_score = q1_score + q2_score + q3_score;

    return { q1_score, q2_score, q3_score, total_score };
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
        reasons.push(`High-confidence AI-generated submission (${aiConfidence}%) with mismatched Q3 logic explanation`);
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
 * - 1st offense (priorStrikes === 0): 50% mark deduction (integer, keeping q1+q2+q3 === total), strikes -> 1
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
            finalScores: { q1_score: 0, q2_score: 0, q3_score: 0, total_score: 0 },
            rawScores: cleanRaw,
            plagiarismFlag: true,
            disqualified: true,
            strikesBefore,
            strikesAfter: strikesBefore + 1,
            penaltyApplied: '0 marks - Disqualified (repeated plagiarism offense)',
            reasons
        };
    }

    // 1st offense: 50% mark deduction while keeping q1 + q2 + q3 === total_score
    const targetTotal = Math.floor(cleanRaw.total_score * 0.5);
    let pointsToDeduct = cleanRaw.total_score - targetTotal;

    let q3 = cleanRaw.q3_score;
    let q2 = cleanRaw.q2_score;
    let q1 = cleanRaw.q1_score;

    const fromQ3 = Math.min(q3, pointsToDeduct);
    q3 -= fromQ3;
    pointsToDeduct -= fromQ3;

    const fromQ2 = Math.min(q2, pointsToDeduct);
    q2 -= fromQ2;
    pointsToDeduct -= fromQ2;

    const fromQ1 = Math.min(q1, pointsToDeduct);
    q1 -= fromQ1;

    return {
        finalScores: {
            q1_score: q1,
            q2_score: q2,
            q3_score: q3,
            total_score: q1 + q2 + q3
        },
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
 * Compute submission timestamp and elapsed time since week start (for Tie-Breaker #6).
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
