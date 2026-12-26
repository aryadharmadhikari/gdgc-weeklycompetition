// automation/testHelpers.mjs

import { GradingScheme } from './gradingScheme.mjs';

// Invented marks. The real scheme is confidential and must not be copied here.
export const scheme = new GradingScheme({
    questions: [{ code: 10 }, { code: 20, explanation: 7 }],
    deductions: { minor: 3, major: 6 },
    rules: 'TEST RULES'
});

export const questions = [
    { title: 'Reverse', prompt: 'Reverse a string', testCases: ['abc -> cba'] },
    { title: 'Palindrome', prompt: 'Check a palindrome', testCases: ['aba -> true'] }
];

export function submissionBy(email, overrides = {}) {
    return {
        weekId: '1',
        student_email: email,
        student_name: email.split('@')[0],
        submittedAt: '2026-01-05T01:00:00Z',
        solutions: [
            { language: 'python', code: 'print(input()[::-1])' },
            { language: 'python', code: 's = input()\nprint(s == s[::-1])', qna: 'Compare with the reverse.|||EXPL|||' }
        ],
        ...overrides
    };
}

/** An AI reply with no mistakes unless overridden. */
export function replyWith({ q1 = {}, q2 = {} } = {}) {
    const correct = { trace: 'pass', attempt: 'relevant', mistakes: [], remark: 'Correct.' };
    return { q1: { ...correct, ...q1 }, q2: { ...correct, explanation_score: 7, ...q2 } };
}

/** Minimal in-memory Firestore with the calls the grader uses. */
export function createFakeDb(seed) {
    const store = new Map(Object.entries(seed));
    const docRef = path => ({
        id: path.split('/')[1],
        get: async () => snapshot(path),
        set: async data => { store.set(path, data); },
        update: async data => { store.set(path, { ...store.get(path), ...data }); }
    });
    const snapshot = path => ({
        id: path.split('/')[1],
        ref: docRef(path),
        exists: store.has(path),
        data: () => store.get(path)
    });
    const find = matches => {
        const docs = [...store.keys()].filter(matches).map(snapshot);
        return { docs, forEach: callback => docs.forEach(callback) };
    };
    const collection = name => ({
        doc: id => docRef(`${name}/${id}`),
        get: async () => find(path => path.startsWith(`${name}/`)),
        where: (field, _operator, value) => ({
            get: async () => find(path => path.startsWith(`${name}/`) && store.get(path)[field] === value)
        })
    });
    return { store, collection };
}
