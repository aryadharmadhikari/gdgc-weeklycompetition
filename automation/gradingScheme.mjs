// automation/gradingScheme.mjs
// Marks and grading rules are confidential and this repo is public,
// so they come from the GRADING_SCHEME_JSON secret and never have defaults here.

const SEVERITIES = ['minor', 'major'];

function isMark(value) {
    return Number.isInteger(value) && value >= 0;
}

export class GradingScheme {
    constructor({ questions, deductions, rules } = {}) {
        const isValid = Array.isArray(questions) && questions.length > 0
            && questions.every(q => isMark(q?.code) && isMark(q.explanation ?? 0))
            && SEVERITIES.every(severity => isMark(deductions?.[severity]))
            && typeof rules === 'string' && rules.trim() !== '';
        if (!isValid) {
            throw new Error('GRADING_SCHEME_JSON needs questions, deductions and rules. See README.');
        }
        this.questions = questions;
        this.deductions = deductions;
        this.rules = rules.trim();
    }

    static fromEnv(env = process.env) {
        const raw = env.GRADING_SCHEME_JSON?.trim();
        if (!raw) throw new Error('Missing GRADING_SCHEME_JSON. See README.');
        let parsed;
        try {
            parsed = JSON.parse(raw);
        } catch {
            // The parser's own message quotes the secret.
            throw new Error('GRADING_SCHEME_JSON is not valid JSON.');
        }
        return new GradingScheme(parsed);
    }

    /** A mismatch would silently mark questions out of the wrong total. */
    assertCovers(weekData) {
        if (weekData?.questions?.length !== this.questions.length) {
            throw new Error(`Week ${weekData?.id} does not have the number of questions the grading scheme expects.`);
        }
    }

    explanationMarks(index) {
        return this.questions[index].explanation ?? 0;
    }

    maxMarks(index) {
        return this.questions[index].code + this.explanationMarks(index);
    }

    /** The AI only finds mistakes. Doing the arithmetic here keeps equal answers on equal marks. */
    markQuestion(index, { isRelevant, mistakes, explanationScore }) {
        if (!isRelevant) return 0;
        const lost = mistakes.reduce((sum, { severity }) => sum + this.deductions[severity], 0);
        const code = Math.max(1, this.questions[index].code - lost);
        return code + Math.min(this.explanationMarks(index), explanationScore);
    }

    /** Bound marks that a reviewer may have edited by hand. */
    clampScores(scores = {}) {
        return this.questions.map((_, index) => {
            const score = scores[`q${index + 1}`];
            if (typeof score !== 'number' || !Number.isFinite(score)) {
                throw new Error(`An evaluation has no valid mark for question ${index + 1}.`);
            }
            return Math.min(this.maxMarks(index), Math.max(0, score));
        });
    }
}
