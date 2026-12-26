// automation/marking.test.mjs
// Unit tests for the grading scheme, the prompt, and the AI call.

import test from 'node:test';
import assert from 'node:assert/strict';

import { GradingScheme } from './gradingScheme.mjs';
import { evaluateSubmissionWithAI, selectModel } from './llm.mjs';
import { SubmissionError, buildEvaluationMessages, readEvaluation } from './prompt.mjs';
import { questions, replyWith, scheme, submissionBy } from './testHelpers.mjs';

const week = { id: 1, questions };
const student = submissionBy('a@x.edu');
const minor = { what: 'x', severity: 'minor' };
const major = { what: 'y', severity: 'major' };

test('a missing or broken grading scheme stops the run without quoting it', () => {
    assert.throws(() => GradingScheme.fromEnv({}), /Missing GRADING_SCHEME_JSON/);
    assert.throws(() => GradingScheme.fromEnv({ GRADING_SCHEME_JSON: '{"rules": secret' }), error => !error.message.includes('secret'));
    assert.throws(() => GradingScheme.fromEnv({ GRADING_SCHEME_JSON: '{"questions":[{"code":1}]}' }), /needs questions, deductions and rules/);
    assert.throws(() => scheme.assertCovers({ id: 1, questions: [{}] }), /number of questions/);
});

test('marks are deducted per mistake and never drop below 1 for a relevant attempt', () => {
    const scoreFor = reply => readEvaluation(replyWith(reply), student, scheme).scores;
    assert.deepEqual(scoreFor({}), { q1: 10, q2: 27 });
    assert.deepEqual(scoreFor({ q1: { mistakes: [minor, major] } }), { q1: 1, q2: 27 });
    assert.equal(scoreFor({ q1: { mistakes: [major, major, major] } }).q1, 1);
    assert.deepEqual(scoreFor({ q2: { mistakes: [minor], explanation_score: 2 } }), { q1: 10, q2: 19 });
    assert.equal(scoreFor({ q2: { explanation_score: 99 } }).q2, 27);
    assert.equal(scoreFor({ q2: { attempt: 'none' } }).q2, 0);
});

test('a question without code scores 0 whatever the AI says', () => {
    const blank = submissionBy('a@x.edu', { solutions: [{ code: '  ' }, student.solutions[1]] });
    const { scores, remarks } = readEvaluation(replyWith(), blank, scheme);
    assert.deepEqual(scores, { q1: 0, q2: 27 });
    assert.match(remarks.q1, /No code/);
});

test('an incomplete AI reply is rejected instead of scoring 0', () => {
    for (const reply of [{}, { q1: replyWith().q1 }, replyWith({ q2: { explanation_score: undefined } }), replyWith({ q1: { mistakes: [{ severity: 'huge' }] } })]) {
        assert.throws(() => readEvaluation(reply, student, scheme), /incomplete/);
    }
});

test('the prompt holds the rules and fenced answers but not who the student is', () => {
    const [system, user] = buildEvaluationMessages(week, student, scheme).map(message => message.content);
    assert.ok(system.includes('TEST RULES'));
    assert.ok(user.includes('<UNTRUSTED_STUDENT_CODE question="1">'));
    assert.ok(user.includes('<UNTRUSTED_STUDENT_EXPLANATION question="2">\nCompare with the reverse.'));
    assert.ok(!user.includes('<UNTRUSTED_STUDENT_EXPLANATION question="1">'));
    assert.ok(!user.includes('a@x.edu'));
});

test('one specific model is used', () => {
    assert.equal(selectModel({ GROQ_API_KEY: 'g', OPENROUTER_API_KEY: 'o' }).provider, 'groq');
    assert.equal(selectModel({ GROQ_API_KEY: 'g', GROQ_MODEL: 'm' }).model, 'm');
    assert.equal(selectModel({ OPENROUTER_API_KEY: 'o', OPENROUTER_MODEL: 'm' }).provider, 'openrouter');
    assert.throws(() => selectModel({ OPENROUTER_API_KEY: 'o', OPENROUTER_MODEL: 'openrouter/free' }), /one specific model/);
    assert.throws(() => selectModel({}), /Missing AI API key/);
});

/** Runs the AI call against canned responses and records the models it asked for. */
async function gradeWith(responses) {
    const models = [];
    const fetchFn = async (_url, { body }) => {
        models.push(JSON.parse(body).model);
        return responses[models.length - 1];
    };
    const options = { env: { GROQ_API_KEY: 'g', GROQ_MODEL: 'm' }, fetchFn, wait: async () => {}, maxRetries: 2 };
    const outcome = await evaluateSubmissionWithAI(week, student, scheme, options).catch(error => error);
    return { models, outcome };
}

const reply = content => ({ ok: true, json: async () => ({ choices: [{ message: { content } }] }) });
const failure = (status, body) => ({ ok: false, status, text: async () => body });

test('rate limits and unusable replies are retried on the same model', async () => {
    const { models, outcome } = await gradeWith([
        failure(429, 'requests per minute'), reply('not json'), reply(JSON.stringify(replyWith()))
    ]);
    assert.deepEqual(models, ['m', 'm', 'm']);
    assert.deepEqual(outcome.scores, { q1: 10, q2: 27 });
    assert.equal(outcome.model, 'groq:m');
});

test('a daily limit or rejected request stops at once and does not quote the response', async () => {
    const daily = await gradeWith([failure(429, 'tokens per day TEST RULES')]);
    assert.equal(daily.models.length, 1);
    assert.equal(daily.outcome.code, 'AI_DAILY_LIMIT');
    assert.doesNotMatch(daily.outcome.message, /TEST RULES/);
    assert.equal((await gradeWith([failure(404, 'gone')])).models.length, 1);
});

test('only problems with one submission are reported as a SubmissionError', async () => {
    const unusable = await gradeWith([reply('not json'), reply('{}'), reply('not json')]);
    assert.ok(unusable.outcome instanceof SubmissionError);
    assert.ok((await gradeWith([failure(413, 'too long')])).outcome instanceof SubmissionError);
    assert.ok(!((await gradeWith([failure(401, 'bad key')])).outcome instanceof SubmissionError));
});
