import React, { useState } from 'react';
import { useAuth } from '../../contexts/useAuth';
import { gdgTheme } from '../../theme/gdgctheme';

const DBIT = 'Don Bosco Institute of Technology (DBIT)';
const OTHER = 'other';

const fieldStyle = { marginBottom: gdgTheme.spacing.lg, textAlign: 'left' };
const labelStyle = {
    display: 'block',
    marginBottom: gdgTheme.spacing.sm,
    fontWeight: gdgTheme.typography.primary.weights.bold,
    color: gdgTheme.colors.text.primary
};
const inputStyle = {
    width: '100%',
    boxSizing: 'border-box',
    padding: '12px',
    borderRadius: gdgTheme.borderRadius.medium,
    border: '1px solid #ccc',
    fontSize: '1rem',
    backgroundColor: gdgTheme.colors.background.secondary,
    fontFamily: gdgTheme.typography.primary.family,
    color: gdgTheme.colors.text.primary
};

const SignupModal = () => {
    const { showSignupModal, completeSignup, signOut } = useAuth();
    const [year, setYear] = useState('FE');
    const [isOtherCollege, setIsOtherCollege] = useState(false);
    const [otherCollege, setOtherCollege] = useState('');
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [error, setError] = useState('');

    if (!showSignupModal) return null;

    const handleSave = async (e) => {
        e.preventDefault();
        const college = isOtherCollege ? otherCollege.trim() : DBIT;
        if (!college) {
            setError('Please enter your college name.');
            return;
        }
        setIsSubmitting(true);
        setError('');
        try {
            await completeSignup({ year, college });
        } catch {
            setError('Could not save your profile. Please try again.');
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <div style={{
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
            backgroundColor: 'rgba(0,0,0,0.8)',
            display: 'flex', justifyContent: 'center', alignItems: 'center',
            zIndex: 9999
        }}>
            <form onSubmit={handleSave} style={{
                backgroundColor: gdgTheme.colors.background.primary,
                padding: gdgTheme.spacing.xl,
                borderRadius: gdgTheme.borderRadius.xl,
                width: '90%', maxWidth: '464px', boxSizing: 'border-box',
                textAlign: 'center',
                boxShadow: gdgTheme.shadows.large,
                fontFamily: gdgTheme.typography.primary.family
            }}>
                <h2 style={{
                    color: gdgTheme.colors.text.primary,
                    marginBottom: gdgTheme.spacing.md,
                    marginTop: 0,
                    // ✅ FIXED: Added .primary
                    fontWeight: gdgTheme.typography.primary.weights.bold
                }}>
                    Welcome to the Bootcamp! 🚀
                </h2>
                <p style={{
                    color: gdgTheme.colors.text.secondary,
                    marginBottom: gdgTheme.spacing.lg,
                    lineHeight: '1.5'
                }}>
                    We noticed this is your first time here.<br/>
                    <strong>Tell us where you study.</strong>
                </p>

                <div style={fieldStyle}>
                    <label htmlFor="signup-college" style={labelStyle}>College</label>
                    <select
                        id="signup-college"
                        value={isOtherCollege ? OTHER : DBIT}
                        onChange={(e) => setIsOtherCollege(e.target.value === OTHER)}
                        style={inputStyle}
                    >
                        <option value={DBIT}>{DBIT}</option>
                        <option value={OTHER}>Other college</option>
                    </select>
                    {isOtherCollege && (
                        <input
                            aria-label="College name"
                            autoFocus
                            required
                            maxLength={100}
                            placeholder="Enter your college name"
                            value={otherCollege}
                            onChange={(e) => setOtherCollege(e.target.value)}
                            style={{ ...inputStyle, marginTop: gdgTheme.spacing.sm }}
                        />
                    )}
                </div>

                <div style={fieldStyle}>
                    <label htmlFor="signup-year" style={labelStyle}>Year of study</label>
                    <select
                        id="signup-year"
                        value={year}
                        onChange={(e) => setYear(e.target.value)}
                        style={inputStyle}
                    >
                        <option value="FE">First year</option>
                        <option value="SE">Second year</option>
                        <option value="TE">Third year</option>
                        <option value="BE">Fourth year</option>
                    </select>
                </div>

                {error && (
                    <p role="alert" style={{ color: gdgTheme.colors.accent.red }}>{error}</p>
                )}

                <button
                    type="submit"
                    disabled={isSubmitting}
                    style={{
                        backgroundColor: gdgTheme.colors.primary.blue,
                        color: gdgTheme.colors.neutral.white,
                        border: 'none',
                        padding: '14px 24px',
                        borderRadius: gdgTheme.borderRadius.medium,
                        fontSize: '1rem',
                        fontWeight: '500',
                        cursor: isSubmitting ? 'not-allowed' : 'pointer',
                        width: '100%',
                        transition: 'background 0.2s',
                        boxShadow: gdgTheme.shadows.button
                    }}
                >
                    {isSubmitting ? 'Saving Profile...' : 'Complete Registration'}
                </button>
                <button
                    type="button"
                    onClick={signOut}
                    disabled={isSubmitting}
                    style={{
                        marginTop: gdgTheme.spacing.md,
                        background: 'none',
                        border: 'none',
                        color: gdgTheme.colors.text.secondary,
                        cursor: 'pointer'
                    }}
                >
                    Sign out
                </button>
            </form>
        </div>
    );
};

export default SignupModal;