import React, { useState, useEffect } from 'react';
import './AdminPanel.css';
import { addQuizWeek, deleteQuizWeek, getNextWeekNumber, getAllQuizWeeksForAdmin, getWeekDeadline, getExtensionMinutes, isWeekLive } from '../services/quizService';
import { useAuth } from '../contexts/useAuth';

const DEFAULT_QUESTION_COUNT = 4;

// --- SUB-COMPONENT: Multi-Language Solution Input ---
const SolutionInput = ({ solutions, onChange }) => {
    // Local state to toggle views only
    const [activeLang, setActiveLang] = useState('javascript');

    const languages = [
        { id: 'javascript', label: 'JS' },
        { id: 'python', label: 'Python' },
        { id: 'java', label: 'Java' },
        { id: 'c', label: 'C' },
        { id: 'cpp', label: 'C++' }
    ];

    const currentCode = solutions?.[activeLang] || '';

    const handleCodeChange = (e) => {
        // Create a copy of the solutions object and update the specific language
        const updatedSolutions = {
            ...solutions,
            [activeLang]: e.target.value
        };
        onChange(updatedSolutions);
    };

    return (
        <div style={{ marginTop: '10px', border: '1px solid #d0d5dd', borderRadius: '8px', overflow: 'hidden' }}>
            {/* Language Tabs */}
            <div style={{ display: 'flex', background: '#f8f9fa', borderBottom: '1px solid #d0d5dd' }}>
                {languages.map(lang => (
                    <button
                        key={lang.id}
                        type="button"
                        onClick={() => setActiveLang(lang.id)}
                        style={{
                            flex: 1,
                            padding: '8px',
                            border: 'none',
                            background: activeLang === lang.id ? '#fff' : 'transparent',
                            color: activeLang === lang.id ? '#1a73e8' : '#666',
                            fontWeight: activeLang === lang.id ? 'bold' : 'normal',
                            borderBottom: activeLang === lang.id ? '2px solid #1a73e8' : 'none',
                            cursor: 'pointer',
                            fontSize: '0.85rem'
                        }}
                    >
                        {lang.label}
                    </button>
                ))}
            </div>

            {/* Code Textarea */}
            <textarea
                className="code-input"
                style={{ border: 'none', borderRadius: 0, borderTop: 'none' }}
                rows={6}
                placeholder={`Enter ${activeLang} solution here...`}
                value={currentCode}
                onChange={handleCodeChange}
            />
        </div>
    );
};

// --- MAIN ADMIN COMPONENT ---
const AdminPanel = ({ pageType, onClose, onWeeksUpdated }) => {
    const { user } = useAuth();
    const isAdmin = user?.role === 'admin';

    const [viewMode, setViewMode] = useState('dashboard');
    const [isLoading, setIsLoading] = useState(false);
    const [loadError, setLoadError] = useState('');

    // DATA STATES
    const [allWeeks, setAllWeeks] = useState([]);
    const [editingWeekNum, setEditingWeekNum] = useState(null);
    const [editingWeekDocId, setEditingWeekDocId] = useState(null);
    const [isEditingExisting, setIsEditingExisting] = useState(false);

    const [questions, setQuestions] = useState([]);
    const [startDate, setStartDate] = useState('');
    const [extensionMinutes, setExtensionMinutes] = useState(0);

    // --- INITIALIZATION ---
    useEffect(() => {
        if (isAdmin) {
            loadDashboard();
        }
    }, [isAdmin]);

    const loadDashboard = async () => {
        setIsLoading(true);
        setLoadError('');
        try {
            setAllWeeks(await getAllQuizWeeksForAdmin());
        } catch {
            setLoadError('Could not load weeks. Please close this panel and try again.');
        } finally {
            setIsLoading(false);
        }
    };

    const handleCreateNew = async () => {
        setIsLoading(true);
        let nextNum;
        try {
            nextNum = await getNextWeekNumber();
        } catch (error) {
            console.error("Failed to find the next week number:", error);
            alert("Could not work out the next week number. Please try again.");
            setIsLoading(false);
            return;
        }
        setEditingWeekNum(nextNum);
        setEditingWeekDocId(null);
        setIsEditingExisting(false);

        // 🚀 DEFAULT TEMPLATE
        setQuestions(Array.from({ length: DEFAULT_QUESTION_COUNT }, (_, i) => ({
            id: i + 1,
            title: `Question ${i + 1}`,
            prompt: '',
            testCases: '',
            isMaster: i === DEFAULT_QUESTION_COUNT - 1,
            isOpen: i === 0,
            solutionCode: {}
        })));

        setIsLoading(false);
        // Default to current time, formatted for datetime-local (YYYY-MM-DDTHH:MM)
        const now = new Date();
        now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
        setStartDate(now.toISOString().slice(0, 16));
        setExtensionMinutes(0);

        setViewMode('editor');
    };

    const handleEditWeek = (weekData) => {
        setEditingWeekNum(weekData.id);
        setEditingWeekDocId(weekData.docId || `week${weekData.id}`);
        setIsEditingExisting(true);

        if (weekData.startDate) {
            setStartDate(weekData.startDate.slice(0, 16));
        } else {
            setStartDate('');
        }
        setExtensionMinutes(getExtensionMinutes(weekData));

        // Parse database questions back to state
        const parsedQuestions = (weekData.questions || []).map((q, idx) => {
            // Handle legacy data where solutionCode might be a string
            let safeSolutions = {};
            if (typeof q.solutionCode === 'string') {
                safeSolutions = { javascript: q.solutionCode }; // Default old strings to JS
            } else {
                safeSolutions = q.solutionCode || {};
            }

            return {
                ...q,
                testCases: Array.isArray(q.testCases) ? q.testCases.join('\n') : (q.testCases || ''),
                prompt: q.prompt || q.description || '',
                explanation: q.explanation || '',
                solutionCode: safeSolutions, // Ensure object structure
                isOpen: idx === 0
            };
        });

        setQuestions(parsedQuestions);
        setViewMode('editor');
    };

    const updateQuestion = (index, field, value) => {
        setQuestions(prev => prev.map((q, i) => i === index ? { ...q, [field]: value } : q));
    };

    const toggleAccordion = (index) => {
        setQuestions(prev => prev.map((q, i) => i === index ? { ...q, isOpen: !q.isOpen } : { ...q, isOpen: false }));
    };

    const addQuestion = () => {
        const newQ = {
            id: Date.now(),
            title: `Question ${questions.length + 1}`,
            prompt: '',
            testCases: '',
            isMaster: false,
            isOpen: true,
            solutionCode: {} // Initialize empty object for solutions
        };
        setQuestions(prev => [...prev.map(q => ({ ...q, isOpen: false })), newQ]);
    };

    const removeQuestion = (index) => {
        if (questions.length <= 1) return alert("Keep at least one question.");
        setQuestions(prev => prev.filter((_, i) => i !== index));
    };

    const handleDeleteWeek = async (weekId, weekTitle, docId = null) => {
        if (!isAdmin) {
            alert("Access denied: Only admins can delete weeks.");
            return;
        }

        const label = weekTitle || `Week ${weekId}`;
        const confirmed = window.confirm(
            `Are you sure you want to permanently delete "${label}"?\n\nThis will remove it from both Live Competition and Explanations. Student submissions and leaderboard scores are kept.`
        );
        if (!confirmed) return;

        setIsLoading(true);
        try {
            await deleteQuizWeek(weekId, docId);
            alert(`${label} has been deleted.`);
            await loadDashboard();
            if (onWeeksUpdated) {
                await onWeeksUpdated();
            }
            setViewMode('dashboard');
            setIsEditingExisting(false);
            setEditingWeekDocId(null);
        } catch (error) {
            console.error("Failed to delete week:", error);
            if (error?.code === 'permission-denied') {
                alert("Delete failed: Permission denied by Firestore Security Rules. Please ensure admins have delete access on the 'weeks' collection.");
            } else {
                alert("Failed to delete week. Please try again.");
            }
        } finally {
            setIsLoading(false);
        }
    };

    /** Checks the saved week, not the form, because that is what students see now. */
    const confirmHidingLiveContest = () => {
        const savedWeek = allWeeks.find(week => String(week.id) === String(editingWeekNum));
        if (!savedWeek?.isVisible || !isWeekLive(savedWeek)) return true;
        return window.confirm(
            `Week ${editingWeekNum} is live now.\n\nSaving it as a draft hides it from all students, and they cannot submit until you publish it again. To add time, use Publish Live instead.\n\nHide it anyway?`
        );
    };

    const handleSave = async (isLive) => {
        // VALIDATION
        if (isLive) {
            const hasMaster = questions.some(q => q.isMaster);
            if (!hasMaster) {
                alert("⚠️ Cannot Publish:\nYou must mark at least one question as mandatory.");
                return;
            }
            // Without a start date the week would never close or be evaluated.
            if (!startDate) {
                alert("⚠️ Cannot Publish:\nSet a competition start date.");
                return;
            }
            const blankIndex = questions.findIndex(q => !q.prompt.trim());
            if (blankIndex !== -1) {
                alert(`⚠️ Cannot Publish:\nQuestion ${blankIndex + 1} has no prompt.`);
                return;
            }
        }

        if (!isLive && !confirmHidingLiveContest()) return;

        setIsLoading(true);
        try {
            const formattedQuestions = questions.map((q, i) => ({
                id: `w${editingWeekNum}q${i + 1}`,
                title: q.title || `Question ${i + 1}`,
                prompt: q.prompt,
                testCases: q.testCases.split('\n').filter(t => t.trim()),
                isMaster: q.isMaster,
                // Preserve existing solutions/explanations when editing from Quiz page
                solutionCode: q.solutionCode || {},
                explanation: q.explanation || ''
            }));

            await addQuizWeek(editingWeekNum, `Week ${editingWeekNum}`, formattedQuestions, isLive, startDate, extensionMinutes);

            alert(isLive ? `Week ${editingWeekNum} is now LIVE!` : `Week ${editingWeekNum} saved to Drafts.`);

            await loadDashboard();
            if (onWeeksUpdated) {
                await onWeeksUpdated();
            }
            setViewMode('dashboard');

        } catch (error) {
            console.error(error);
            alert("Save failed.");
        } finally {
            setIsLoading(false);
        }
    };

    const renderDashboard = () => (
        <div className="admin-modal-body">
            <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'20px'}}>
                <h3 style={{margin:0}}>Manage Content ({pageType})</h3>
            </div>

            {loadError && <p role="alert" style={{ color: '#c5221f' }}>{loadError}</p>}

            <div className="dashboard-grid">
                <button className="create-new-btn" onClick={handleCreateNew} disabled={isLoading}>
                    <span style={{ fontSize: '1.5rem' }}>+</span> Create New Week
                </button>

                {allWeeks.map((week) => (
                    <div key={week.docId || week.id} className="week-card" onClick={() => handleEditWeek(week)}>
                        <span className={`status-badge ${week.isVisible ? 'status-live' : 'status-draft'}`}>
                            {week.isVisible ? '● Live' : '● Draft'}
                        </span>
                        <div className="wc-title">{week.title || `Week ${week.id}`}</div>
                        <div className="wc-subtitle">
                            {week.questions?.length || 0} Questions
                            {getExtensionMinutes(week) > 0 && ` • +${getExtensionMinutes(week)}m ext`}
                            {week.evaluationStatus === 'completed' && ' • Results published'}
                            {week.evaluationStatus === 'graded' && ' • Graded, not published'}
                            {week.evaluationStatus === 'in_progress' && ' • Grading not finished'}
                        </div>
                        {isAdmin && (
                            <div className="week-card-actions">
                                <button
                                    type="button"
                                    className="btn-delete-week"
                                    disabled={isLoading}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        handleDeleteWeek(week.id, week.title, week.docId);
                                    }}
                                >
                                    Delete Week
                                </button>
                            </div>
                        )}
                    </div>
                ))}
            </div>
        </div>
    );

    const renderEditor = () => (
        <>
            <div className="admin-modal-body">
                <div className="editor-toolbar">
                    <div>
                        <span style={{ color: '#666', fontSize: '0.8rem', textTransform: 'uppercase', fontWeight: 'bold' }}>Editing</span>
                        <div style={{ fontSize: '1.5rem', fontWeight: 'bold', color: '#1a73e8' }}>Week {editingWeekNum}</div>
                    </div>
                    <div style={{display: 'flex', gap: '10px'}}>
                        {isAdmin && isEditingExisting && (
                            <button
                                type="button"
                                className="btn btn-danger"
                                disabled={isLoading}
                                onClick={() => handleDeleteWeek(editingWeekNum, `Week ${editingWeekNum}`, editingWeekDocId)}
                            >
                                Delete Week
                            </button>
                        )}
                        <button className="btn" style={{ border: '1px solid #ddd' }} onClick={() => setViewMode('dashboard')}>
                            Cancel
                        </button>
                    </div>
                </div>

                <div style={{ background: '#f1f3f4', padding: '15px', borderRadius: '8px', marginBottom: '20px' }}>
                    <label style={{ fontWeight: 'bold', display: 'block', marginBottom: '5px' }}>Competition Start Date & Time (Live for 2 Hours from this time)</label>
                    <input
                        type="datetime-local"
                        value={startDate}
                        onChange={(e) => setStartDate(e.target.value)}
                        style={{ padding: '8px', borderRadius: '4px', border: '1px solid #ccc', width: '100%' }}
                    />

                    <div style={{ marginTop: '12px' }}>
                        <label style={{ fontWeight: 'bold', display: 'block', marginBottom: '5px', fontSize: '0.9rem' }}>
                            Time Extension (Extra Minutes)
                        </label>
                        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                            <input
                                type="number"
                                min="0"
                                step="5"
                                value={extensionMinutes}
                                onChange={(e) => {
                                    const val = parseInt(e.target.value, 10);
                                    setExtensionMinutes(Number.isFinite(val) && val > 0 ? val : 0);
                                }}
                                style={{ padding: '8px', borderRadius: '4px', border: '1px solid #ccc', width: '110px' }}
                            />
                            {[15, 30, 60].map((mins) => (
                                <button
                                    key={mins}
                                    type="button"
                                    className="btn"
                                    style={{ border: '1px solid #ccc', background: '#fff', padding: '6px 10px', fontSize: '0.85rem' }}
                                    onClick={() => setExtensionMinutes(prev => prev + mins)}
                                >
                                    +{mins} min
                                </button>
                            ))}
                            {extensionMinutes > 0 && (
                                <button
                                    type="button"
                                    className="btn"
                                    style={{ border: '1px solid #ccc', background: '#fff', padding: '6px 10px', fontSize: '0.85rem', color: '#c5221f' }}
                                    onClick={() => setExtensionMinutes(0)}
                                >
                                    Reset
                                </button>
                            )}
                        </div>
                        {(() => {
                            const effectiveDeadline = getWeekDeadline({ startDate, extensionMinutes });
                            if (!effectiveDeadline) return null;
                            return (
                                <div style={{ marginTop: '8px', fontSize: '0.85rem', color: '#3c4043' }}>
                                    Closes at: <strong>{effectiveDeadline.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</strong>
                                    {extensionMinutes > 0 && ` (2h default + ${extensionMinutes}m extension)`}
                                </div>
                            );
                        })()}
                    </div>
                </div>

                {questions.map((q, index) => (
                    <div key={q.id} className={`question-block ${q.isOpen ? 'active' : ''} ${q.isMaster ? 'master' : ''}`}>
                        <div className="qb-header" onClick={() => toggleAccordion(index)}>
                            <span>
                                {q.isMaster && "⭐ "}
                                {q.title || `Question ${index + 1}`}
                            </span>
                            <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                                {q.isMaster && <span style={{ fontSize: '0.7rem', color: '#fbbc04', fontWeight: 'bold' }}>MANDATORY</span>}
                                {q.isOpen ? '▼' : '▶'}
                            </div>
                        </div>

                        {q.isOpen && (
                            <div className="qb-body">
                                <label style={{marginBottom:'15px', padding:'10px', background:'#fff8e1', borderRadius:'6px', display:'flex', alignItems:'center', gap:'10px', color:'#b36b00', cursor:'pointer'}}>
                                    <input
                                        type="checkbox"
                                        checked={q.isMaster}
                                        onChange={(e) => updateQuestion(index, 'isMaster', e.target.checked)}
                                        style={{ width: 'auto' }}
                                    />
                                    Mark as mandatory
                                </label>

                                <div className="input-group">
                                    <label>Title</label>
                                    <input value={q.title} onChange={e => updateQuestion(index, 'title', e.target.value)} />
                                </div>
                                <div className="input-group">
                                    <label>Prompt</label>
                                    <textarea rows={3} value={q.prompt} onChange={e => updateQuestion(index, 'prompt', e.target.value)} />
                                </div>
                                <div className="input-group">
                                    <label>Test Cases (One per line)</label>
                                    <textarea className="code-input" rows={3} value={q.testCases} onChange={e => updateQuestion(index, 'testCases', e.target.value)} />
                                </div>

                                {/* 💡 CONDITIONAL FIELDS: Only show for Explanations Page */}
                                {pageType === 'Explanation' && (
                                    <div style={{ marginTop: '15px', paddingTop: '15px', borderTop: '1px dashed #ccc' }}>
                                        <div className="input-group">
                                            <label style={{color:'#1a73e8'}}>Solution Code (Multi-Language)</label>

                                            {/* ✨ NEW: Multi-Language Input Component */}
                                            <SolutionInput
                                                solutions={q.solutionCode}
                                                onChange={(newSolutions) => updateQuestion(index, 'solutionCode', newSolutions)}
                                            />

                                        </div>
                                        <div className="input-group" style={{marginTop:'15px'}}>
                                            <label style={{color:'#1a73e8'}}>Detailed Explanation Text</label>
                                            <textarea
                                                rows={4}
                                                placeholder="Explain the logic here..."
                                                value={q.explanation}
                                                onChange={e => updateQuestion(index, 'explanation', e.target.value)}
                                            />
                                        </div>
                                    </div>
                                )}

                                <button className="btn" style={{color:'red', fontSize:'0.8rem', padding:0, marginTop:'10px'}} onClick={() => removeQuestion(index)}>Delete Question</button>
                            </div>
                        )}
                    </div>
                ))}

                <button className="btn btn-add" onClick={addQuestion}>+ Add Another Question</button>
            </div>

            <div className="footer-actions">
                <button className="btn btn-save" onClick={() => handleSave(false)} disabled={isLoading}>
                    {isLoading ? 'Saving...' : 'Save as Draft'}
                </button>
                <div style={{ display: 'flex', gap: '10px' }}>
                    {/* BUTTON REMOVED: Refresh Ranks (Dynamic Leaderboard doesn't need this) */}
                    <button className="btn btn-publish" onClick={() => handleSave(true)} disabled={isLoading}>
                        {isLoading ? 'Publishing...' : 'Publish Live'}
                    </button>
                </div>
            </div>
        </>
    );

    if (!isAdmin) return null;

    return (
        <div className="admin-modal-backdrop">
            <div className="admin-modal-content">
                <div className="admin-modal-header">
                    <h2>Admin Console</h2>
                    <button onClick={onClose} style={{ border: 'none', background: 'none', fontSize: '1.5rem', cursor: 'pointer' }}>&times;</button>
                </div>
                {viewMode === 'dashboard' ? renderDashboard() : renderEditor()}
            </div>
        </div>
    );
};

export default AdminPanel;