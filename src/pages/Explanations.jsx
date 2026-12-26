import React, { useState, useEffect, useCallback, lazy, Suspense } from 'react';
import { Link } from 'react-router-dom';
import './LiveQuiz.css';
import { useAuth } from '../contexts/useAuth';
import Header from '../components/layout/Header';
import Footer from '../components/layout/Footer';
import StudentAnswer from '../components/quiz/StudentAnswer';
import { getSolutionWeeks, getUserSubmission } from '../services/quizService';
import { getOfficialSolutions } from '../services/solutionService';
import { parseSubmission } from '../services/submissionFormat';

const AdminPanel = lazy(() => import('../Admin/AdminPanel'));

// --- COMPONENT: Read-Only Code Editor ---
const LANGUAGES = [
    { id: 'c', label: 'C' },
    { id: 'python', label: 'Python' },
    { id: 'java', label: 'Java' },
    { id: 'cpp', label: 'C++' },
    { id: 'javascript', label: 'JavaScript' }
];

const ReadOnlyCodeEditor = ({ solutions, preferredLang }) => {
    const [viewLang, setViewLang] = useState(() => {
        // The answer form saves C++ as "c++", but solutions use "cpp".
        const preferredId = preferredLang === 'c++' ? 'cpp' : preferredLang;
        if (solutions?.[preferredId]) return preferredId;
        return LANGUAGES.find(l => solutions?.[l.id])?.id || preferredId || 'c';
    });

    let displayCode = "// Solution not available.";

    if (typeof solutions === 'string') {
        displayCode = solutions;
    } else if (solutions && typeof solutions === 'object') {
        displayCode = solutions[viewLang] || "// No code provided for this language.";
    }

    return (
        <div className="editor-wrapper">
            <div className="editor-toolbar">
                <label>View Solution In:</label>
                <select
                    value={viewLang}
                    onChange={(e) => setViewLang(e.target.value)}
                    className="lang-select"
                    style={{cursor: 'pointer'}}
                >
                    {LANGUAGES.map((l) => (
                        <option key={l.id} value={l.id}>{l.label}</option>
                    ))}
                </select>
            </div>
            {/* 🔴 FIX: Changed 'code' to 'displayCode' */}
            <textarea
                className="code-editor"
                value={displayCode || ''}
                readOnly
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

// --- COMPONENT: Explanation Text ---
const ExplanationViewer = ({ text }) => (
    <div className="explanation-wrapper" style={{ marginTop: '2rem', padding: '1.5rem', background: '#e6f4ea', borderRadius: '12px', border: '1px solid #ceead6' }}>
        <h4 style={{ margin: '0 0 0.5rem 0', color: '#137333', fontSize: '1.1rem', fontWeight: 'bold' }}>
            Detailed Explanation
        </h4>
        <p style={{ margin: 0, lineHeight: '1.6', color: '#3c4043', whiteSpace: 'pre-wrap' }}>
            {text || "No explanation provided for this question."}
        </p>
    </div>
);

// --- COMPONENT: Accordion Item ---
const ExplanationAccordion = ({ question, answer, isReleased, solution, isOpen, onClick }) => {
    return (
        <div className={`question-card ${question.isMaster ? 'master-question' : ''}`}>
            <div className="question-header" onClick={onClick}>
                <div style={{display:'flex', alignItems:'center', gap:'12px'}}>
                    <h3 style={{margin:0}}>{question.title}</h3>
                    {question.isMaster && <span className="master-tag">(Mandatory)</span>}
                </div>
                <span className="accordion-icon" style={{fontSize:'1.2rem', fontWeight:'bold'}}>
                    {isOpen ? '−' : '+'}
                </span>
            </div>

            {isOpen && (
                <div className="question-body">
                    <div className="prompt-container">
                        <p className="question-prompt">{question.description || question.prompt || "No details provided."}</p>
                    </div>

                    <TestCaseViewer testCases={question.testCases} />

                    <div className={answer ? 'answer-comparison' : undefined}>
                        {answer && <StudentAnswer {...answer} />}
                        <section className="answer-column">
                            <h4 className="question-title">Official Solution</h4>
                            {isReleased ? (
                                <ReadOnlyCodeEditor
                                    key={`${answer?.lang} ${Boolean(solution)}`} // Selects the language again once both have loaded
                                    solutions={solution?.solutionCode}
                                    preferredLang={answer?.lang}
                                />
                            ) : (
                                <p className="solution-pending">The official solution will be released with the results.</p>
                            )}
                        </section>
                    </div>

                    {isReleased && <ExplanationViewer text={solution?.explanation} />}
                </div>
            )}
        </div>
    );
};

// --- MAIN PAGE COMPONENT ---
const Explanations = () => {
    const { user } = useAuth();
    const userEmail = user?.email;
    const [showAdminPanel, setShowAdminPanel] = useState(false);
    const [allData, setAllData] = useState({});
    const [selectedWeek, setSelectedWeek] = useState(null);
    const [openQuestionId, setOpenQuestionId] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [submission, setSubmission] = useState(null);
    const [submissionError, setSubmissionError] = useState('');
    const [solutions, setSolutions] = useState(null);
    const [solutionError, setSolutionError] = useState('');

    const fetchData = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const data = await getSolutionWeeks();
            setAllData(data);

            const weekKeys = Object.keys(data);
            // Update selected week if none is selected or if the selected week was deleted
            if (weekKeys.length > 0) {
                setSelectedWeek(prevWeek => {
                    if (!prevWeek || !data[prevWeek]) {
                        const sortedWeeks = weekKeys.sort((a, b) => Number(b) - Number(a));
                        return sortedWeeks[0];
                    }
                    return prevWeek;
                });
            } else {
                setSelectedWeek(null);
            }
        } catch (error) {
            console.error("Failed to load explanations:", error);
            setError("Failed to load solutions. Please refresh.");
        } finally {
            setLoading(false);
        }
    }, []); // Empty dependency array means this function never changes

    // 3. Add fetchData to useEffect dependencies
    useEffect(() => {
        fetchData();
    }, [fetchData]); // Safe to add now because of useCallback

    useEffect(() => {
        setSubmission(null);
        setSubmissionError('');
        if (!selectedWeek || !userEmail) return;

        // Ignore a slow response if the student has moved to another week.
        let isStale = false;
        getUserSubmission(userEmail, selectedWeek)
            .then(saved => {
                if (!isStale && saved?.solutions) setSubmission(parseSubmission(saved));
            })
            .catch(() => {
                if (!isStale) setSubmissionError('Could not load your answers. Please refresh.');
            });
        return () => { isStale = true; };
    }, [selectedWeek, userEmail]);

    const currentWeek = allData[selectedWeek];
    useEffect(() => {
        setSolutions(null);
        setSolutionError('');
        if (!currentWeek?.solutionsReleased) return;

        let isStale = false;
        getOfficialSolutions(currentWeek)
            .then(released => { if (!isStale) setSolutions(released); })
            .catch(() => {
                if (!isStale) setSolutionError('Could not load the official solutions. Please refresh.');
            });
        return () => { isStale = true; };
    }, [currentWeek]);

    const currentQuestions = currentWeek?.questions || [];
    const answerFor = (questionId) => submission && {
        ...submission.solutions[questionId],
        explanation: submission.explanations[questionId]
    };

    const handleToggle = (questionId) => {
        setOpenQuestionId(prev => (prev === questionId ? null : questionId));
    };

    return (
        <>
            <Header />
            <div className="quiz-page-container">
                <div className="quiz-content quiz-content-wide">
                    {showAdminPanel && (
                        <Suspense fallback={null}>
                            <AdminPanel
                                pageType="Explanation"
                                onClose={() => setShowAdminPanel(false)}
                                onWeeksUpdated={fetchData}
                            />
                        </Suspense>
                    )}

                    <div className="quiz-header-controls">
                        <Link to="/" className="back-link">
                            <span>← Back</span>
                        </Link>

                        {user && user.role === 'admin' && (
                            <button
                                className="admin-add-week-btn"
                                onClick={() => setShowAdminPanel(true)}
                                style={{backgroundColor: '#34a853'}}
                            >
                                + Manage Solutions
                            </button>
                        )}
                    </div>

                    <h1 className="quiz-title">Solution Archive</h1>

                    <nav className="week-nav">
                        {Object.keys(allData)
                            .sort((a, b) => Number(a) - Number(b))
                            .map(week => (
                                <button
                                    key={week}
                                    className={`week-nav-button ${selectedWeek === week ? 'active' : ''}`}
                                    onClick={() => {
                                        setSelectedWeek(week);
                                        setOpenQuestionId(null);
                                    }}
                                >
                                    Week {week}
                                </button>
                            ))}
                    </nav>

                    <p className="quiz-subtitle">
                        Compare your answers with the official solutions and explanations.
                    </p>

                    {error && <div className="quiz-error-message">{error}</div>}
                    {submissionError && <div className="quiz-error-message">{submissionError}</div>}
                    {solutionError && <div className="quiz-error-message">{solutionError}</div>}

                    <div className="questions-container">
                        {loading ? (
                            <div style={{textAlign:'center', padding:'3rem'}}>Loading...</div>
                        ) : currentQuestions.length > 0 ? (
                            currentQuestions.map(question => (
                                <ExplanationAccordion
                                    key={question.id}
                                    question={question}
                                    answer={answerFor(question.id)}
                                    isReleased={Boolean(currentWeek.solutionsReleased)}
                                    solution={solutions?.[question.id]}
                                    isOpen={openQuestionId === question.id}
                                    onClick={() => handleToggle(question.id)}
                                />
                            ))
                        ) : (
                            <div style={{textAlign:'center', padding:'3rem', color:'#666'}}>
                                {selectedWeek
                                    ? `No solutions found for Week ${selectedWeek}.`
                                    : 'Each contest appears here after it closes.'}
                            </div>
                        )}
                    </div>
                </div>
            </div>
            <Footer />
        </>
    );
};

export default Explanations;