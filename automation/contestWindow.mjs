// automation/contestWindow.mjs
// When a contest accepts answers (matches quizService.jsx).

import { toMillisSafe } from './scoring.mjs';

const SUBMISSION_WINDOW_MS = 2 * 60 * 60 * 1000;
// Answers sent in the last second are saved slightly later, and clocks differ a little.
const LATE_GRACE_MS = 60 * 1000;

/** Start + 2 hours + any admin extension in epoch ms, or null without a valid start date. */
function getDeadlineMs(week) {
    const startMs = new Date(week?.startDate || NaN).getTime();
    if (Number.isNaN(startMs)) return null;
    const extension = Number(week.extensionMinutes);
    const extensionMs = Number.isFinite(extension) && extension > 0 ? Math.floor(extension) * 60 * 1000 : 0;
    return startMs + SUBMISSION_WINDOW_MS + extensionMs;
}

export function isWeekClosed(week, now = new Date()) {
    const deadlineMs = getDeadlineMs(week);
    return Boolean(week?.isVisible) && deadlineMs !== null && now.getTime() > deadlineMs;
}

/** The website also checks the deadline, but only in the student's browser. */
export function isLate(submission, week) {
    const deadlineMs = getDeadlineMs(week);
    const submittedAtMs = toMillisSafe(submission.submittedAt);
    return deadlineMs !== null && submittedAtMs !== null && submittedAtMs > deadlineMs + LATE_GRACE_MS;
}
