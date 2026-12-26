// automation/automation.test.mjs
// Automated unit tests for AI scoring, Groq/OpenRouter fallback routing,
// closed-week detection, submission-speed timing, email redaction, and participant IDs.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    parseExplanationAndQna,
    clampRawScores,
    computeSubmissionTiming
} from './scoring.mjs';
import {
    extractJsonObject,
    buildEvaluationMessages,
    evaluateSubmissionWithAI
} from './llm.mjs';
import { isWeekClosed, processWeek } from './evaluateClosedWeeks.mjs';
import { redactEmails } from './redact.mjs';

test('parseExplanationAndQna extracts the explanation and QnA cleanly', () => {
    const parsed = parseExplanationAndQna('Two-pointer linear scan O(n)|||EXPL|||Any edge case?');
    assert.equal(parsed.explanation, 'Two-pointer linear scan O(n)');
    assert.equal(parsed.qna, 'Any edge case?');

    const noExpl = parseExplanationAndQna('Just a note');
    assert.equal(noExpl.explanation, '');
    assert.equal(noExpl.qna, 'Just a note');
});

test('clampRawScores strictly bounds out-of-range LLM scores', () => {
    const clamped = clampRawScores({ q1_score: 9, q2_score: -1, q3_score: 3.6 }, 4);
    assert.deepEqual(clamped, { q1_score: 5, q2_score: 0, q3_score: 4, q4_score: 0, total_score: 9 });
});

test('extractJsonObject strips <think> blocks and markdown code fences', () => {
    const raw = `<think>Reasoning about scores...</think>\n\`\`\`json\n{"q1_score":1,"q2_score":1,"q3_score":7}\n\`\`\``;
    const obj = extractJsonObject(raw);
    assert.deepEqual(obj, { q1_score: 1, q2_score: 1, q3_score: 7 });
});

test('evaluateSubmissionWithAI uses Groq first, falls back across Groq models, and fails over to OpenRouter', async () => {
    const calls = [];
    const mockFetch = async (url, init) => {
        const body = JSON.parse(init.body);
        calls.push({ url, model: body.model });

        // First Groq model hits daily limit
        if (url.includes('api.groq.com') && body.model === 'openai/gpt-oss-120b') {
            return {
                ok: false,
                status: 429,
                headers: new Map(),
                text: async () => 'Rate limit reached for tokens per day (TPD)'
            };
        }

        // Second Groq model returns retired/not-found
        if (url.includes('api.groq.com') && body.model === 'openai/gpt-oss-20b') {
            return {
                ok: false,
                status: 404,
                headers: new Map(),
                text: async () => 'Model not found'
            };
        }

        // Failover to OpenRouter succeeds
        return {
            ok: true,
            status: 200,
            json: async () => ({
                model: 'openrouter/free',
                choices: [{
                    message: {
                        content: JSON.stringify({
                            q1_score: 1,
                            q2_score: 1,
                            q3_score: 5,
                            q4_score: 5,
                            feedback: { q1: 'Good', q2: 'Good', q3: 'Good', q4: 'Clear logic' }
                        })
                    }
                }]
            })
        };
    };

    const weekData = {
        id: '1',
        title: 'Week 1',
        questions: [
            { title: 'Q1', prompt: 'Sanitize string', testCases: ['abc -> abc'] },
            { title: 'Q2', prompt: 'Reverse string', testCases: ['abc -> cba'] },
            { title: 'Q3', prompt: 'Uppercase string', testCases: ['abc -> ABC'] },
            { title: 'Q4', prompt: 'Palindrome check', testCases: ['aba -> true'] }
        ]
    };
    const submission = {
        student_email: 'student@dbit.in',
        solutions: [
            { language: 'python', code: 'def q1(s): return s' },
            { language: 'python', code: 'def q2(s): return s[::-1]' },
            { language: 'python', code: 'def q3(s): return s.upper()' },
            { language: 'python', code: 'def q4(s): return s == s[::-1]', qna: 'Compare string to its reverse.|||EXPL|||' }
        ]
    };

    const msgs = buildEvaluationMessages(weekData, submission);
    assert.ok(msgs[1].content.includes('<UNTRUSTED_STUDENT_CODE question="4">'));
    assert.ok(msgs[1].content.includes('<UNTRUSTED_STUDENT_EXPLANATION question="4">\nCompare string to its reverse.'));
    assert.ok(!msgs[1].content.includes('<UNTRUSTED_STUDENT_EXPLANATION question="3">'));
    assert.ok(msgs[0].content.includes('TOTAL 20 MARKS'));
    assert.ok(msgs[0].content.includes('"q4_score": 0'));

    const result = await evaluateSubmissionWithAI(weekData, submission, {
        groqApiKey: 'gsk_test',
        openrouterApiKey: 'sk-or-test',
        groqModels: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'],
        openrouterModels: ['openrouter/free'],
        maxRetriesPerModel: 0,
        fetchFn: mockFetch
    });

    assert.equal(calls.length, 3);
    assert.ok(calls[0].url.includes('api.groq.com'));
    assert.ok(calls[1].url.includes('api.groq.com'));
    assert.ok(calls[2].url.includes('openrouter.ai'));
    assert.equal(result.total_score, 12);
    assert.equal(result.feedback.q4, 'Clear logic');
    assert.equal(result.providerUsed, 'openrouter');
    assert.equal(result.modelUsed, 'openrouter/free');
});

test('evaluateSubmissionWithAI works with GROQ_API_KEY alone', async () => {
    const mockFetch = async (url, init) => {
        const body = JSON.parse(init.body);
        assert.ok(url.includes('api.groq.com'));
        assert.equal(body.model, 'openai/gpt-oss-120b');
        return {
            ok: true,
            status: 200,
            json: async () => ({
                model: 'openai/gpt-oss-120b',
                choices: [{
                    message: {
                        content: JSON.stringify({
                            q1_score: 1,
                            q2_score: 0,
                            q3_score: 4,
                            feedback: { q1: 'Good', q2: 'Wrong', q3: 'Solid' }
                        })
                    }
                }]
            })
        };
    };

    const result = await evaluateSubmissionWithAI(
        { id: '1', title: 'Week 1', questions: [{ title: 'Q1' }, { title: 'Q2' }, { title: 'Q3' }] },
        { student_email: 's@dbit.in', solutions: [{ code: 'a' }, { code: 'b' }, { code: 'c', qna: 'expl|||EXPL|||' }] },
        { groqApiKey: 'gsk_only', openrouterApiKey: '', maxRetriesPerModel: 0, fetchFn: mockFetch }
    );

    assert.equal(result.providerUsed, 'groq');
    assert.equal(result.modelUsed, 'openai/gpt-oss-120b');
    assert.equal(result.total_score, 5);
});

test('isWeekClosed returns true only after startDate + 2 hours for visible weeks', () => {
    const now = new Date('2026-12-23T12:00:00Z');
    assert.equal(isWeekClosed({ isVisible: true, startDate: '2026-12-23T09:59:00Z' }, now), true);
    assert.equal(isWeekClosed({ isVisible: true, startDate: '2026-12-23T10:30:00Z' }, now), false);
    assert.equal(isWeekClosed({ isVisible: true, startDate: '2026-12-23T10:00:00Z' }, now), false);
    assert.equal(isWeekClosed({ isVisible: false, startDate: '2026-12-23T09:00:00Z' }, now), false);
});

test('isWeekClosed respects admin extensionMinutes', () => {
    const now = new Date('2026-12-23T12:20:00Z');
    assert.equal(isWeekClosed({ isVisible: true, startDate: '2026-12-23T10:00:00Z', extensionMinutes: 30 }, now), false);
    assert.equal(isWeekClosed({ isVisible: true, startDate: '2026-12-23T10:00:00Z', extensionMinutes: 15 }, now), true);
    assert.equal(isWeekClosed({ isVisible: true, startDate: '2026-12-23T10:00:00Z', extensionMinutes: -30 }, now), true);
    assert.equal(isWeekClosed({ isVisible: true, startDate: '2026-12-23T10:00:00Z', extensionMinutes: 'bad' }, now), true);
});

test('computeSubmissionTiming ranks faster submitter with lower offset for the speed tie-breaker', () => {
    const weekStart = '2026-12-20T00:00:00Z';
    const fast = computeSubmissionTiming(
        { toMillis: () => new Date('2026-12-20T01:30:00Z').getTime() },
        weekStart
    );
    const slow = computeSubmissionTiming(
        { toMillis: () => new Date('2026-12-21T05:00:00Z').getTime() },
        weekStart
    );

    assert.equal(fast.submissionOffsetMs, 90 * 60 * 1000);
    assert.ok(fast.submissionOffsetMs < slow.submissionOffsetMs);

    const missing = computeSubmissionTiming(null, weekStart);
    assert.deepEqual(missing, { submittedAtMs: null, submissionOffsetMs: null });
});

test('redactEmails removes student emails from messages, document paths and stacks', () => {
    const path = 'No document to update: projects/p/databases/(default)/documents/submissions/week_3_first.last+x@college.edu.in';
    assert.equal(
        redactEmails(path),
        'No document to update: projects/p/databases/(default)/documents/submissions/[email]'
    );
    assert.equal(redactEmails('a@b.com and c@d.org failed'), '[email] and [email] failed');
    assert.doesNotMatch(redactEmails(new Error('Failed for a@b.com')), /a@b\.com/);
    assert.equal(redactEmails('Rate limit reached (429)'), 'Rate limit reached (429)');
});

/** Minimal in-memory Firestore with the calls the grader uses. */
function createFakeDb(seed) {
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
    const collection = name => ({
        doc: id => docRef(`${name}/${id}`),
        where: (field, _operator, value) => ({
            get: async () => [...store.keys()]
                .filter(path => path.startsWith(`${name}/`) && store.get(path)[field] === value)
                .map(snapshot)
        })
    });
    return { store, collection, snapshot };
}

/** A submission that already has an AI result, so grading it needs no network. */
function gradedSubmission(weekId, email, name) {
    return {
        weekId,
        student_email: email,
        student_name: name,
        solutions: [],
        aiEvaluation: { q1_score: 4, total_score: 4 }
    };
}

function createTwoWeekDb() {
    return createFakeDb({
        'weeks/week1': { id: 1, startDate: '2026-01-05T00:00', questions: [{}] },
        'weeks/week2': { id: 2, startDate: '2026-01-12T00:00', questions: [{}] },
        'submissions/week_1_a@x.edu': gradedSubmission('1', 'a@x.edu', 'Asha'),
        'submissions/week_1_b@y.edu': gradedSubmission('1', 'b@y.edu', 'Bilal'),
        'submissions/week_2_a@x.edu': gradedSubmission('2', 'a@x.edu', 'Asha')
    });
}

test('published leaderboards hold a stable random ID and no email', async () => {
    const db = createTwoWeekDb();
    await processWeek(db, db.snapshot('weeks/week1'), {});
    await processWeek(db, db.snapshot('weeks/week2'), {});

    const [asha, bilal] = db.store.get('leaderboard/week_1').users;
    const [ashaNextWeek] = db.store.get('leaderboard/week_2').users;

    assert.match(asha.participantId, /^[0-9a-f-]{36}$/);
    assert.notEqual(asha.participantId, bilal.participantId);
    assert.equal(ashaNextWeek.participantId, asha.participantId);
    for (const week of ['week_1', 'week_2']) {
        assert.doesNotMatch(JSON.stringify(db.store.get(`leaderboard/${week}`)), /@/);
    }
});

test('a dry run saves no participant IDs or leaderboard', async () => {
    const db = createTwoWeekDb();
    const before = db.store.size;
    await processWeek(db, db.snapshot('weeks/week1'), { dryRun: true });
    assert.equal(db.store.size, before);
});

test('identical code submissions receive full scores with no plagiarism deductions', async () => {
    const identicalCode = `
        int checkMirror(char *str) {
            int left = 0, right = strlen(str) - 1;
            while (left < right) {
                while (left < right && !isalnum(str[left])) left++;
                while (left < right && !isalnum(str[right])) right--;
                if (tolower(str[left]) != tolower(str[right])) return 0;
                left++; right--;
            }
            return 1;
        }
    `;
    const db = createFakeDb({
        'weeks/week1': { id: 1, startDate: '2026-01-05T00:00', questions: [{}] },
        'submissions/week_1_a@x.edu': {
            weekId: '1',
            student_email: 'a@x.edu',
            student_name: 'Asha',
            solutions: [{ language: 'c', code: identicalCode, qna: 'Two pointers.|||EXPL|||' }],
            aiEvaluation: { q1_score: 5, total_score: 5 }
        },
        'submissions/week_1_b@y.edu': {
            weekId: '1',
            student_email: 'b@y.edu',
            student_name: 'Bilal',
            solutions: [{ language: 'c', code: identicalCode, qna: 'Two pointers.|||EXPL|||' }],
            aiEvaluation: { q1_score: 5, total_score: 5 }
        }
    });

    await processWeek(db, db.snapshot('weeks/week1'), {});

    const [asha, bilal] = db.store.get('leaderboard/week_1').users;
    assert.equal(asha.total_score, 5);
    assert.equal(bilal.total_score, 5);
    assert.equal(asha.plagiarismFlag, undefined);
    assert.equal(bilal.plagiarismFlag, undefined);
});
