import React from 'react';

/** The signed-in student's own answer, read-only. */
const StudentAnswer = ({ code, lang, explanation }) => (
    <section className="answer-column">
        <h4 className="question-title">Your Answer</h4>
        {code?.trim() ? (
            <div className="editor-wrapper">
                <div className="editor-toolbar">
                    <label>Language: {lang.charAt(0).toUpperCase() + lang.slice(1)}</label>
                </div>
                <textarea className="code-editor" aria-label="Your submitted code" value={code} readOnly spellCheck="false" />
            </div>
        ) : (
            <p className="question-prompt">You did not submit code for this question.</p>
        )}
        {explanation && (
            <>
                <h4 className="question-title">Your Explanation</h4>
                <p className="question-prompt">{explanation}</p>
            </>
        )}
    </section>
);

export default StudentAnswer;
