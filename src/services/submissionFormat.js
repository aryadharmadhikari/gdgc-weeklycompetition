// The final question's logic explanation is stored inside its qna field, before this marker.
const EXPLANATION_SEPARATOR = '|||EXPL|||';

export const joinExplanation = (explanation, qna) => `${explanation}${EXPLANATION_SEPARATOR}${qna}`;

/** Split a saved submission into maps keyed by question ID. */
export const parseSubmission = (submission) => {
    const parsed = { solutions: {}, qna: {}, explanations: {} };
    submission.solutions.forEach(({ questionId, code, language, qna }) => {
        parsed.solutions[questionId] = { code, lang: language };
        if (qna?.includes(EXPLANATION_SEPARATOR)) {
            [parsed.explanations[questionId], parsed.qna[questionId]] = qna.split(EXPLANATION_SEPARATOR);
        } else {
            parsed.qna[questionId] = qna;
        }
    });
    return parsed;
};
