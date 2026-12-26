// automation/automation.test.mjs
// Unit tests for reply parsing, closed-week detection, submission timing, and email redaction.

import test from 'node:test';
import assert from 'node:assert/strict';

import { parseExplanationAndQna, computeSubmissionTiming } from './scoring.mjs';
import { extractJsonObject } from './llm.mjs';
import { isLate, isWeekClosed } from './contestWindow.mjs';
import { redactEmails } from './redact.mjs';

test('parseExplanationAndQna extracts the explanation and QnA cleanly', () => {
    const parsed = parseExplanationAndQna('Two-pointer linear scan O(n)|||EXPL|||Any edge case?');
    assert.equal(parsed.explanation, 'Two-pointer linear scan O(n)');
    assert.equal(parsed.qna, 'Any edge case?');

    const noExpl = parseExplanationAndQna('Just a note');
    assert.equal(noExpl.explanation, '');
    assert.equal(noExpl.qna, 'Just a note');
});

test('extractJsonObject strips <think> blocks and markdown code fences', () => {
    const raw = `<think>Reasoning about scores...</think>\n\`\`\`json\n{"q1_score":1,"q2_score":1,"q3_score":7}\n\`\`\``;
    const obj = extractJsonObject(raw);
    assert.deepEqual(obj, { q1_score: 1, q2_score: 1, q3_score: 7 });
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

test('isLate counts the extension and allows a minute for clocks', () => {
    const week = { startDate: '2026-12-23T10:00:00Z' };
    const sentAt = time => ({ submittedAt: `2026-12-23T${time}Z` });
    assert.equal(isLate(sentAt('12:00:30'), week), false);
    assert.equal(isLate(sentAt('12:02:00'), week), true);
    assert.equal(isLate(sentAt('12:14:00'), { ...week, extensionMinutes: 15 }), false);
    assert.equal(isLate(sentAt('12:17:00'), { ...week, extensionMinutes: 15 }), true);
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
