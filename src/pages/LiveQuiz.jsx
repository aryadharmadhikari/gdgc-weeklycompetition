import React, { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import './LiveQuiz.css';
import { useAuth } from '../contexts/useAuth';
import Header from '../components/layout/Header';
import Footer from '../components/layout/Footer';

import { getQuizWeeks, subscribeToQuizWeeks, submitQuizWeek, getUserSubmission, getWeekDeadline, isWeekExpired, WeekClosedError } from '../services/quizService';
import { clearDraft, loadDraft, saveDraft } from '../services/answerDrafts';
import { joinExplanation, parseSubmission } from '../services/submissionFormat';

const AdminPanel = lazy(() => import('../Admin/AdminPanel'));

const CodeEditor = ({ code, setCode, lang, setLang }) => {
    const languages = ['c', 'python', 'java', 'c++', 'javascript'];

    // Function to handle the Tab key press
    const handleKeyDown = (e) => {
        if (e.key === 'Tab') {
            e.preventDefault(); // Stops the focus from moving to the next box

            const start = e.target.selectionStart;
            const end = e.target.selectionEnd;
            const spaces = "    "; // 4 spaces for a tab

            // Insert spaces at the cursor position
            const newCode = code.substring(0, start) + spaces + code.substring(end);
            
            setCode(newCode);

            // Move the cursor forward by 4 spaces
            setTimeout(() => {
                e.target.selectionStart = e.target.selectionEnd = start + 4;
            }, 0);
        }
    };

    return (
        <div className="editor-wrapper">
            <div className="editor-toolbar">
                <label>Language:</label>
                <select value={lang} onChange={(e) => setLang(e.target.value)} className="lang-select">
                    {languages.map((l) => <option key={l} value={l}>{l.charAt(0).toUpperCase() + l.slice(1)}</option>)}
                </select>
            </div>
            <textarea
                className="code-editor"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                onKeyDown={handleKeyDown} 
                placeholder="Write your code here..."
                spellCheck="false"
            />
        </div>
    );
};
const TestCaseViewer = ({ testCases }) => (
    <div className="test-cases-wrapper">
        <div className="test-cases-header">
            <h4 className="test-cases-title">Test Cases</h4>
            {/* Optional: Badge showing count */}
            <span className="test-cases-count">{(testCases || []).length} Total</span>
        </div>
        
        <div className="test-cases-content">
            {(testCases || []).map((testCase, index) => (
                <div key={index} className="test-case-card">
                    <span className="test-case-label">Case {index + 1}</span>
                    <pre className="test-case-code">{testCase}</pre>
                </div>
            ))}
        </div>
    </div>
);
const QnaBox = ({ qna, setQna }) => (
    <div className="qna-wrapper">
        <h4 className="qna-title">Q&A / Notes</h4>
        <textarea className="qna-textarea" value={qna} onChange={(e) => setQna(e.target.value)} placeholder="Type questions or notes..." />
    </div>
);

// --- NEW COMPONENT: Explanation Box ---
const ExplanationBox = ({ explanation, setExplanation }) => (
    <div className="explanation-wrapper">
        <h4 className="explanation-title">Logic Explanation <span className="required-star">*</span></h4>
        <textarea
            className="explanation-textarea"
            value={explanation}
            onChange={(e) => setExplanation(e.target.value)}
            placeholder="Please explain the logic behind your solution..."
        />
    </div>
);

const QuestionAccordion = ({ question, solution, onSolutionChange, qna, onQnaChange, explanation, onExplanationChange, isOpen, onClick, needsExplanation }) => (
    <div className={`question-card ${question.isMaster ? 'master-question' : ''}`}>
        <div className="question-header" onClick={onClick}>
            <h3>{question.title} {question.isMaster && <span className="master-tag">(Mandatory)</span>}</h3>
            <span className="accordion-icon">{isOpen ? '−' : '+'}</span>
        </div>
        {isOpen && (
            <div className="question-body">
                <h4 className="question-title">Problem Statement:</h4>
                <p className="question-prompt">{question.description || question.prompt || "No details provided."}</p>
                <TestCaseViewer testCases={question.testCases} />
                <CodeEditor
                    code={solution.code} setCode={(c) => onSolutionChange(question.id, { ...solution, code: c })}
                    lang={solution.lang} setLang={(l) => onSolutionChange(question.id, { ...solution, lang: l })}
                />

                {needsExplanation && (
                    <ExplanationBox
                        explanation={explanation}
                        setExplanation={(val) => onExplanationChange(question.id, val)}
                    />
                )}

                <QnaBox qna={qna} setQna={(q) => onQnaChange(question.id, q)} />
            </div>
        )}
    </div>
);

// --- MAIN COMPONENT ---
const LiveQuiz = () => {
    const { user } = useAuth();
    const userEmail = user?.email;
    const navigate = useNavigate();

    const [showAdminPanel, setShowAdminPanel] = useState(false);
    const [loading, setLoading] = useState(true);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [error, setError] = useState('');
    const [submitError, setSubmitError] = useState('');
    const submitErrorRef = useRef(null);
    const [successMessage, setSuccessMessage] = useState('');

    const [allQuestions, setAllQuestions] = useState({});
    const [selectedWeek, setSelectedWeek] = useState(null);
    const [loadingSubmission, setLoadingSubmission] = useState(false);
    const [submissionCheckFailed, setSubmissionCheckFailed] = useState(false);
    const [alreadySubmitted, setAlreadySubmitted] = useState(false);

    const [openQuestionId, setOpenQuestionId] = useState(null);
    const [solutions, setSolutions] = useState({});
    const [qnaMessages, setQnaMessages] = useState({});
    const [explanations, setExplanations] = useState({}); // New state for explanations
    const [unsentWeek, setUnsentWeek] = useState(null); // The week with answers not submitted yet
    const [isDraftRestored, setIsDraftRestored] = useState(false);

    // 1. AUTH CHECK
    useEffect(() => {
        if (!user && !loading) {
            navigate('/');
        }
    }, [user, loading, navigate]);

    // 2. DATA FETCHING & REAL-TIME SYNC
    const applyWeeksData = useCallback((data) => {
        setAllQuestions(data);

        const weekKeys = Object.keys(data);
        if (weekKeys.length > 0) {
            const sortedWeeks = weekKeys.sort((a, b) => Number(b) - Number(a));
            setSelectedWeek(prev => (prev && data[prev] ? prev : sortedWeeks[0]));
        } else {
            setSelectedWeek(null);
        }
        setLoading(false);
    }, []);

    const fetchWeeks = useCallback(async () => {
        try {
            const data = await getQuizWeeks();
            applyWeeksData(data);
        } catch (err) {
            console.error("Failed to load quiz data", err);
            setError("Failed to load questions. Please refresh.");
            setLoading(false);
        }
    }, [applyWeeksData]);

    useEffect(() => {
        if (!userEmail) {
            setLoading(false);
            return;
        }

        const unsubscribe = subscribeToQuizWeeks(
            applyWeeksData,
            () => {
                setError("Failed to load questions. Please refresh.");
                setLoading(false);
            }
        );

        return () => unsubscribe();
    }, [userEmail, applyWeeksData]);

    const currentWeekData = allQuestions[selectedWeek];
    const hasCurrentWeek = Boolean(currentWeekData);
    const currentQuestions = currentWeekData?.questions || [];

    // Auto-hide the contest once its window (including any extension) ends even if the tab stays open
    useEffect(() => {
        const deadline = getWeekDeadline(currentWeekData);
        if (!deadline) return;

        const msRemaining = deadline.getTime() - Date.now();
        if (msRemaining <= 0) {
            fetchWeeks();
            return;
        }

        const timerId = setTimeout(() => {
            fetchWeeks();
        }, msRemaining + 1000);

        return () => clearTimeout(timerId);
    }, [currentWeekData, fetchWeeks]);

    // 3. LOAD THIS STUDENT'S PREVIOUS ANSWERS
    useEffect(() => {
        if (!hasCurrentWeek || !userEmail) return;

        // Ignore a slow response if the student has moved to another week.
        let isStale = false;

        const loadPreviousSubmission = async () => {
            setOpenQuestionId(null);
            setError('');
            setSubmitError('');
            setSuccessMessage('');
            setAlreadySubmitted(false);
            setSubmissionCheckFailed(false);
            setSolutions({});
            setQnaMessages({});
            setExplanations({});
            setUnsentWeek(null);
            setIsDraftRestored(false);
            setLoadingSubmission(true);

            let submission = null;

            try {
                submission = await getUserSubmission(userEmail, selectedWeek);
                if (isStale) return;
                setAlreadySubmitted(Boolean(submission?.solutions));
            } catch {
                if (isStale) return;
                setSubmissionCheckFailed(true);
                setError("Could not check for a previous submission. Refresh before you submit.");
            }

            const draft = loadDraft(userEmail, selectedWeek, submission);
            const answers = draft ?? (submission?.solutions && parseSubmission(submission));
            if (answers) {
                setSolutions(answers.solutions);
                setQnaMessages(answers.qna);
                setExplanations(answers.explanations);
            }
            setUnsentWeek(draft ? selectedWeek : null);
            setIsDraftRestored(Boolean(draft));
            setLoadingSubmission(false);
        };

        loadPreviousSubmission();
        return () => { isStale = true; };
    }, [selectedWeek, hasCurrentWeek, userEmail]);

    useEffect(() => {
        // Just after switching weeks, the answers still belong to the previous one.
        if (unsentWeek && unsentWeek === selectedWeek) {
            saveDraft(userEmail, selectedWeek, { solutions, qna: qnaMessages, explanations });
        }
    }, [unsentWeek, userEmail, selectedWeek, solutions, qnaMessages, explanations]);

    // An error can also open a question, which pushes the button and its message off screen.
    useEffect(() => {
        if (submitError) submitErrorRef.current?.scrollIntoView({ block: 'center' });
    }, [submitError]);

    const markEdited = () => {
        setUnsentWeek(selectedWeek);
        setSubmitError('');
        setSuccessMessage('');
    };

    const handleSolutionChange = (questionId, newSolution) => {
        markEdited();
        setSolutions(prev => ({ ...prev, [questionId]: newSolution }));
    };

    const handleQnaChange = (questionId, newQna) => {
        markEdited();
        setQnaMessages(prev => ({ ...prev, [questionId]: newQna }));
    };

    const handleExplanationChange = (questionId, newExpl) => {
        markEdited();
        setExplanations(prev => ({ ...prev, [questionId]: newExpl }));
    };

    const handleToggle = (questionId) => {
        setOpenQuestionId(prev => (prev === questionId ? null : questionId));
    };

    // --- EXPIRATION CHECK ---
    const isExpired = isWeekExpired(currentWeekData);
    const deadlineText = getWeekDeadline(currentWeekData)
        ?.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

    const handleSubmit = async () => {
        if (!user) return;

        // 1. Strict Expiration Check
        if (isExpired) {
            setSubmitError('⛔ Competition Closed. You cannot submit anymore.');
            return;
        }

        const masterQuestion = currentQuestions.find(q => q.isMaster);
        const masterSolution = solutions[masterQuestion?.id]?.code || '';

        if (!masterQuestion || masterSolution.trim() === '') {
            setSubmitError('Error: The mandatory question for this week must be answered.');
            setOpenQuestionId(masterQuestion?.id);
            return;
        }

        // 2. Validate the explanation on the final question
        const finalQuestion = currentQuestions[currentQuestions.length - 1];
        if (!explanations[finalQuestion.id]?.trim()) {
            setSubmitError(`Error: Please provide an explanation for Question ${currentQuestions.length} (${finalQuestion.title}).`);
            setOpenQuestionId(finalQuestion.id);
            return;
        }

        if (submissionCheckFailed) {
            if (!window.confirm("We could not check for a previous submission. If you already submitted, this will overwrite it. Continue?")) {
                return;
            }
        }

        if (alreadySubmitted) {
            if (!window.confirm("You have already submitted this week. Do you want to overwrite your previous answers?")) {
                return;
            }
        }

        setIsSubmitting(true);
        setSubmitError('');
        setSuccessMessage('');

        try {
            const formattedSolutions = currentQuestions.map((q, index) => {
                let finalQna = qnaMessages[q.id] || '';

                if (index === currentQuestions.length - 1) {
                    finalQna = joinExplanation(explanations[q.id] || '', finalQna);
                }

                return {
                    questionId: q.id,
                    title: q.title,
                    language: solutions[q.id]?.lang || 'c',
                    code: solutions[q.id]?.code || '',
                    qna: finalQna
                };
            });

            // UPDATED: Pass the full user object to include name/uid/email
            await submitQuizWeek(
                {
                    email: user.email,
                    name: user.displayName,
                    uid: user.uid
                },
                selectedWeek,
                formattedSolutions
            );

            const actionType = alreadySubmitted ? "updated" : "submitted";
            clearDraft(user.email, selectedWeek);
            setUnsentWeek(null);
            setIsDraftRestored(false);
            setAlreadySubmitted(true);
            setSuccessMessage(`Week ${selectedWeek} answers ${actionType}. You can edit them until the contest ends, then review them on the Explanations page.`);

        } catch (err) {
            console.error(err);
            setSubmitError(err instanceof WeekClosedError ? err.message : "Failed to submit. Please check connection.");
        } finally {
            setIsSubmitting(false);
        }
    };

    if (loading) return <div style={{padding:'2rem', textAlign:'center'}}>Loading Quiz...</div>;
    if (!user) return null;

    return (
        <>
            <Header />
            <div className="quiz-page-container">
                <div className="quiz-content">

                    {showAdminPanel && (
                        <Suspense fallback={null}>
                            <AdminPanel
                                pageType="Quiz"
                                onClose={() => setShowAdminPanel(false)}
                                onWeeksUpdated={fetchWeeks}
                            />
                        </Suspense>
                    )}

                    <div className="quiz-header-controls">
                        <Link to="/" className="back-link">
                            <span>← Back</span>
                        </Link>
                        {user.role === 'admin' && (
                            <button className="admin-add-week-btn" onClick={() => setShowAdminPanel(true)}>
                                + Manage Weeks
                            </button>
                        )}
                    </div>

                    <h1 className="quiz-title">Live Coding Competition</h1>

                    <nav className="week-nav">
                        {Object.keys(allQuestions)
                            .sort((a, b) => Number(a) - Number(b))
                            .map(week => (
                                <button
                                    key={week}
                                    className={`week-nav-button ${selectedWeek === week ? 'active' : ''}`}
                                    onClick={() => setSelectedWeek(week)}
                                >
                                    Week {week}
                                </button>
                            ))}
                    </nav>

                    {hasCurrentWeek && (
                        <p className="quiz-subtitle">
                            Select a week to view questions. The final question needs a short explanation of your logic.
                        </p>
                    )}

                    {error && <div className="quiz-error-message">{error}</div>}

                    {isDraftRestored && currentQuestions.length > 0 && (
                        <p role="status" className="draft-notice">
                            <strong>Your unsent answers were restored.</strong> Submit them before the contest ends.
                        </p>
                    )}

                    <div className="questions-container">
                        {loadingSubmission ? (
                            <div style={{textAlign:'center', padding:'2rem', color:'#666'}}>Loading questions...</div>
                        ) : currentQuestions.length > 0 ? (
                            currentQuestions.map((question, index) => {
                                const solution = solutions[question.id] || { code: '', lang: 'c' };
                                const qna = qnaMessages[question.id] || '';
                                const explanation = explanations[question.id] || '';
                                return (
                                    <QuestionAccordion
                                        key={question.id}
                                        needsExplanation={index === currentQuestions.length - 1}
                                        question={question}
                                        solution={solution}
                                        onSolutionChange={handleSolutionChange}
                                        qna={qna}
                                        onQnaChange={handleQnaChange}
                                        explanation={explanation}
                                        onExplanationChange={handleExplanationChange}
                                        isOpen={openQuestionId === question.id}
                                        onClick={() => handleToggle(question.id)}
                                    />
                                );
                            })
                        ) : (
                            <div style={{textAlign:'center', padding:'2rem', color:'#666'}}>
                                {selectedWeek
                                    ? `No questions found for Week ${selectedWeek}.`
                                    : (
                                        <>
                                            No contest is open right now. To review a finished contest and your answers, go to{' '}
                                            <Link to="/explanations">Explanations</Link>.
                                        </>
                                    )}
                            </div>
                        )}
                    </div>

                    {currentQuestions.length > 0 && (
                        <div style={{ textAlign: 'center', marginTop: '2rem' }}>
                            {/* --- DATE DISPLAY --- */}
                            {currentWeekData?.startDate && (
                                <div style={{textAlign: 'center', marginBottom: '1rem', color: isExpired ? 'red' : 'green', fontWeight: 'bold'}}>
                                    {isExpired
                                        ? `Competition Closed (Ended ${deadlineText})`
                                        : `Ends on ${deadlineText}`
                                    }
                                </div>
                            )}

                            {/* --- SUBMIT BUTTON --- */}
                            <button
                                className="submit-quiz-button"
                                onClick={handleSubmit}
                                disabled={isSubmitting || loadingSubmission || isExpired} // STRICTLY DISABLED IF EXPIRED
                                style={{
                                    opacity: (isSubmitting || isExpired) ? 0.7 : 1,
                                    cursor: (isSubmitting || isExpired) ? 'not-allowed' : 'pointer',
                                    marginTop: 0
                                }}
                            >
                                {isSubmitting
                                    ? 'Processing...'
                                    : isExpired
                                        ? '⛔ Competition Closed'
                                        : alreadySubmitted
                                            ? `Update / Resubmit Week ${selectedWeek}`
                                            : `Submit Week ${selectedWeek} Answers`
                                }
                            </button>

                            {submitError && (
                                <p ref={submitErrorRef} role="alert" className="quiz-error-message submit-error-message">{submitError}</p>
                            )}
                            {successMessage && <p role="status" className="quiz-success-message">{successMessage}</p>}

                            {alreadySubmitted && !isExpired && (
                                <p style={{
                                    fontSize: '0.85rem',
                                    color: '#5f6368',
                                    marginTop: '0.8rem',
                                    fontStyle: 'italic'
                                }}>
                                    Note: Your latest submission will overwrite any previous answers and will be used for the final score.
                                </p>
                            )}
                        </div>
                    )}
                </div>
            </div>
            <Footer />
        </>
    );
};

export default LiveQuiz;