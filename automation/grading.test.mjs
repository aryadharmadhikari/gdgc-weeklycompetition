// automation/grading.test.mjs
// Tests for the grade and publish steps, using an in-memory Firestore.

import test from 'node:test';
import assert from 'node:assert/strict';

import { run } from './evaluateClosedWeeks.mjs';
import { SubmissionError } from './prompt.mjs';
import { createFakeDb, questions, scheme, submissionBy } from './testHelpers.mjs';

const now = new Date('2026-02-01T00:00:00Z');
const evaluate = async () => ({ scores: { q1: 4, q2: 0 }, remarks: { q1: 'Good', q2: 'Missing' }, model: 'groq:m' });
const grade = (db, options) => run(db, { action: 'grade', scheme, now, evaluate, delayMs: 0, ...options });
const publish = (db, options) => run(db, { action: 'publish', weekId: '1', scheme, now, ...options });

function createDb() {
    return createFakeDb({
        'weeks/week1': { id: '1', isVisible: true, startDate: '2026-01-05T00:00:00Z', questions },
        'weeks/week2': { id: '2', isVisible: true, startDate: '2026-01-12T00:00:00Z', questions },
        'submissions/week_1_a@x.edu': submissionBy('a@x.edu'),
        'submissions/week_1_b@y.edu': submissionBy('b@y.edu'),
        'submissions/week_2_a@x.edu': submissionBy('a@x.edu', { weekId: '2' })
    });
}

test('grading saves marks privately and publishes nothing', async () => {
    const db = createDb();
    const submissionBefore = structuredClone(db.store.get('submissions/week_1_a@x.edu'));
    await grade(db);

    assert.deepEqual(db.store.get('evaluations/week_1_a@x.edu').scores, { q1: 4, q2: 0 });
    // Students can read their own submission, so it must not change.
    assert.deepEqual(db.store.get('submissions/week_1_a@x.edu'), submissionBefore);
    assert.equal(db.store.get('weeks/week1').evaluationStatus, 'graded');
    assert.ok(![...db.store.keys()].some(path => path.startsWith('leaderboard/')));
});

test('grading logs no marks or emails', async t => {
    const lines = [];
    t.mock.method(console, 'log', line => lines.push(line));
    t.mock.method(console, 'error', line => lines.push(line));
    const failing = async () => { throw new Error('Failed for a@x.edu'); };
    await grade(createDb());
    await assert.rejects(grade(createDb(), { evaluate: failing }), /did not finish/);
    assert.doesNotMatch(lines.join('\n'), /@|score|marks/i);
});

test('an interrupted run continues where it stopped', async () => {
    const db = createDb();
    let calls = 0;
    const limited = async () => {
        if (++calls === 2) throw new Error('limit');
        return evaluate();
    };
    await assert.rejects(grade(db, { weekId: '1', evaluate: limited }));
    assert.equal(db.store.get('weeks/week1').evaluationStatus, 'in_progress');
    await assert.rejects(publish(db), /1 ungraded/);

    await grade(db, { weekId: '1', evaluate: limited });
    assert.equal(calls, 3);
    assert.equal(db.store.get('weeks/week1').evaluationStatus, 'graded');
});

test('a submission the AI cannot grade is skipped and can be marked by hand', async () => {
    const db = createDb();
    const failsForA = async (_week, { student_email }) => {
        if (student_email === 'a@x.edu') throw new SubmissionError('bad reply');
        return evaluate();
    };
    await assert.rejects(grade(db, { weekId: '1', evaluate: failsForA }), /did not finish/);
    assert.equal(db.store.get('evaluations/week_1_b@y.edu').scores.q1, 4);
    await assert.rejects(publish(db), /1 ungraded/);

    db.store.get('evaluations/week_1_a@x.edu').scores = { q1: 5, q2: 6 };
    await publish(db);
    assert.equal(db.store.get('leaderboard/week_1').users[0].total_score, 11);
});

test('solutions reach the grader but stay private until publishing', async () => {
    const db = createDb();
    const solution = { solutionCode: { python: 'SECRET' }, explanation: 'Why' };
    const named = questions.map((question, index) => ({ ...question, id: `w1q${index + 1}` }));
    db.store.get('weeks/week1').questions = named;
    db.store.set('solutions/week1', { questions: { w1q1: solution } });
    const seen = [];
    await grade(db, { weekId: '1', evaluate: async week => { seen.push(week.questions); return evaluate(); } });

    assert.deepEqual(seen[0], [{ ...named[0], ...solution }, named[1]]);
    assert.doesNotMatch(JSON.stringify(db.store.get('weeks/week1')), /SECRET|solutionsReleased/);
    await publish(db);
    assert.equal(db.store.get('weeks/week1').solutionsReleased, true);
});

test('publishing uses corrected marks and exposes only totals', async () => {
    const db = createDb();
    await grade(db);
    db.store.get('evaluations/week_1_a@x.edu').scores.q2 = 999;
    await publish(db);
    await publish(db, { weekId: '2' });

    const [first, second] = db.store.get('leaderboard/week_1').users;
    assert.deepEqual(Object.keys(first).sort(), [
        'name', 'participantId', 'solved_count', 'submissionOffsetMs', 'submittedAtMs', 'total_score'
    ]);
    assert.equal(first.total_score, 31);
    assert.equal(first.solved_count, 2);
    assert.equal(second.solved_count, 1);
    assert.notEqual(first.participantId, second.participantId);
    assert.equal(db.store.get('leaderboard/week_2').users[0].participantId, first.participantId);
    assert.doesNotMatch(JSON.stringify(db.store.get('leaderboard/week_1')), /@/);
    assert.equal(db.store.get('weeks/week1').evaluationStatus, 'completed');
});

test('answers changed after grading must be graded again', async () => {
    const db = createDb();
    await grade(db);
    db.store.get('submissions/week_1_a@x.edu').submittedAt = '2026-01-05T01:30:00Z';
    await assert.rejects(publish(db), /1 ungraded/);
});

test('late submissions are neither graded nor published', async () => {
    const db = createDb();
    db.store.get('submissions/week_1_b@y.edu').submittedAt = '2026-01-05T03:00:00Z';
    await grade(db);
    await publish(db);
    assert.ok(!db.store.has('evaluations/week_1_b@y.edu'));
    assert.deepEqual(db.store.get('leaderboard/week_1').users.map(({ name }) => name), ['a']);
});

test('a dry run saves nothing', async () => {
    const db = createDb();
    const before = structuredClone([...db.store]);
    await grade(db, { dryRun: true });
    assert.deepEqual([...db.store], before);
});

test('open weeks and publishing without a week number are refused', async () => {
    const db = createDb();
    const duringContest = new Date('2026-01-05T00:30:00Z');
    await assert.rejects(publish(db, { weekId: undefined }), /needs a week number/);
    await assert.rejects(publish(db, { now: duringContest }), /has not closed/);
    await assert.rejects(run(db, { action: 'other' }), /--action/);
});
