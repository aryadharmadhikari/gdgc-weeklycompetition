// automation/redact.mjs
// GitHub Actions logs of a public repo are public, so they must not identify students.

const EMAIL_PATTERN = /[^\s@/"'<>()]+@[^\s@/"'<>()]+\.[a-z]{2,}/gi;

/** Error text can hold Firestore paths, and those contain student emails. */
export function redactEmails(value) {
    const text = value instanceof Error ? value.stack || value.message : String(value);
    return text.replace(EMAIL_PATTERN, '[email]');
}
