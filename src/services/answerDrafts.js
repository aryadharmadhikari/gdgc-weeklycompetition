// Keeps unsent answers through a page refresh. sessionStorage belongs to one tab,
// so the next student on a shared computer does not get them.

const draftKey = (email, weekId) => `answer-draft:${weekId}:${email}`;

/** `answers` holds solutions, qna and explanations, each keyed by question ID. */
export const saveDraft = (email, weekId, answers) => {
    try {
        sessionStorage.setItem(draftKey(email, weekId), JSON.stringify({ ...answers, savedAtMs: Date.now() }));
    } catch {
        // Storage can be full or blocked. The student can still submit.
    }
};

/** The draft, or null if there is none or the submission is newer. */
export const loadDraft = (email, weekId, submission) => {
    try {
        const draft = JSON.parse(sessionStorage.getItem(draftKey(email, weekId)));
        const submittedAtMs = submission?.submittedAt?.toMillis?.() ?? 0;
        return draft && draft.savedAtMs > submittedAtMs ? draft : null;
    } catch {
        return null;
    }
};

export const clearDraft = (email, weekId) => {
    try {
        sessionStorage.removeItem(draftKey(email, weekId));
    } catch {
        // Nothing was stored.
    }
};
