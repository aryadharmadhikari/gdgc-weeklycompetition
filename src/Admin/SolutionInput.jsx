import React, { useState } from 'react';

const SolutionInput = ({ solutions, onChange }) => {
    const languages = [
        { id: 'javascript', label: 'JS' },
        { id: 'python', label: 'Python' },
        { id: 'java', label: 'Java' },
        { id: 'c', label: 'C' },
        { id: 'cpp', label: 'C++' }
    ];
    const [activeLang, setActiveLang] = useState(
        () => languages.find(({ id }) => solutions?.[id])?.id ?? 'javascript'
    );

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
                            flex: 'auto',
                            padding: '8px 4px',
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

export default SolutionInput;
