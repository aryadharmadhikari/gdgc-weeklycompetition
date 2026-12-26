import React, { useEffect, useState } from 'react';
import SolutionInput from './SolutionInput';
import { isWeekExpired } from '../services/quizService';
import {
    WeekStillOpenError, getOfficialSolutions, hideSolutions, releaseSolutions, saveOfficialSolutions
} from '../services/solutionService';

/** Edits only the solutions, so saving here cannot change a running contest. */
const SolutionEditor = ({ week, onCancel, onSaved }) => {
    const [solutions, setSolutions] = useState(null);
    const [openQuestionId, setOpenQuestionId] = useState(week.questions?.[0]?.id);
    const [isSaving, setIsSaving] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        let isStale = false;
        getOfficialSolutions(week)
            .then(saved => { if (!isStale) setSolutions(saved); })
            .catch(loadError => {
                console.error('Failed to load solutions:', loadError);
                if (!isStale) setError('Could not load the solutions. Close this and try again.');
            });
        return () => { isStale = true; };
    }, [week]);

    const updateSolution = (questionId, changes) => {
        setSolutions(prev => ({ ...prev, [questionId]: { ...prev[questionId], ...changes } }));
    };

    const save = async (action, successMessage) => {
        setIsSaving(true);
        setError('');
        try {
            await action(week, solutions);
            alert(successMessage);
            await onSaved();
        } catch (saveError) {
            console.error('Failed to save solutions:', saveError);
            setError(saveError instanceof WeekStillOpenError
                ? 'The contest is still open, so the solutions were not released.'
                : 'Nothing was saved. Please try again.');
            setIsSaving(false);
        }
    };

    const handleRelease = () => {
        const isPublished = week.evaluationStatus === 'completed';
        const warning = isPublished ? '' : 'The results are not published yet. ';
        if (window.confirm(`${warning}Students will see the official solutions for Week ${week.id} right away. Release them?`)) {
            save(releaseSolutions, `Week ${week.id} solutions are released.`);
        }
    };

    const canEdit = solutions !== null && !isSaving;

    return (
        <>
            <div className="admin-modal-body">
                <div className="editor-toolbar">
                    <div>
                        <span className="solution-editor-label">Solutions</span>
                        <div className="solution-editor-week">Week {week.id}</div>
                    </div>
                    <button className="btn" style={{ border: '1px solid #ddd' }} onClick={onCancel}>Cancel</button>
                </div>

                <p className="solution-status">{describeStatus(week)}</p>
                {solutions === null && !error && <p>Loading solutions...</p>}

                {solutions !== null && week.questions.map((question, index) => (
                    <QuestionSolution
                        key={question.id}
                        question={question}
                        title={question.title || `Question ${index + 1}`}
                        solution={solutions[question.id]}
                        isOpen={openQuestionId === question.id}
                        onToggle={() => setOpenQuestionId(prev => (prev === question.id ? null : question.id))}
                        onChange={changes => updateSolution(question.id, changes)}
                    />
                ))}
            </div>

            {error && <p role="alert" className="solution-error">{error}</p>}
            <div className="footer-actions">
                <button
                    className="btn btn-save"
                    disabled={!canEdit}
                    onClick={() => save(saveOfficialSolutions, `Week ${week.id} solutions saved.`)}
                >
                    {isSaving ? 'Saving...' : 'Save Solutions'}
                </button>
                {week.solutionsReleased ? (
                    <button
                        className="btn btn-save"
                        disabled={!canEdit}
                        onClick={() => save(hideSolutions, `Week ${week.id} solutions are hidden.`)}
                    >
                        Hide from Students
                    </button>
                ) : (
                    <button className="btn btn-publish" disabled={!canEdit || !isWeekExpired(week)} onClick={handleRelease}>
                        Release Solutions
                    </button>
                )}
            </div>
        </>
    );
};

const QuestionSolution = ({ question, title, solution, isOpen, onToggle, onChange }) => (
    <div className={`question-block ${isOpen ? 'active' : ''}`}>
        <div className="qb-header" onClick={onToggle}>
            <span>{title}</span>
            <span>{isOpen ? '▼' : '▶'}</span>
        </div>
        {isOpen && (
            <div className="qb-body">
                <p className="solution-prompt">{question.prompt || question.description}</p>
                <div className="input-group">
                    <label>Solution Code (Multi-Language)</label>
                    <SolutionInput solutions={solution.solutionCode} onChange={solutionCode => onChange({ solutionCode })} />
                </div>
                <div className="input-group">
                    <label htmlFor={`explanation-${question.id}`}>Detailed Explanation Text</label>
                    <textarea
                        id={`explanation-${question.id}`}
                        rows={4}
                        placeholder="Explain the logic here..."
                        value={solution.explanation}
                        onChange={event => onChange({ explanation: event.target.value })}
                    />
                </div>
            </div>
        )}
    </div>
);

const describeStatus = (week) => {
    if (week.solutionsReleased) return 'Released. Students can see these solutions, including any changes you save.';
    if (!isWeekExpired(week)) return 'Private. You can release them after the contest closes.';
    return 'Private. They are released when the results are published, or now with Release Solutions.';
};

export default SolutionEditor;
