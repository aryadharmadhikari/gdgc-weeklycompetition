import React, { lazy, Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { gdgTheme } from './theme/gdgctheme';
import Home from './pages/Landing.jsx';

// IMPORT THE NEW MODAL
import YearSelectionModal from './components/auth/YearSelectionModal';

const LiveQuiz = lazy(() => import('./pages/LiveQuiz'));
const Leaderboard = lazy(() => import('./pages/Leaderboard'));
const Explanations = lazy(() => import('./pages/Explanations.jsx'));

function App() {
    return (
            <Router>
                <div style={{
                    fontFamily: gdgTheme.typography.primary.family,
                    color: gdgTheme.colors.text.primary
                }}>

                    {/* PLACE THE MODAL HERE */}
                    {/* It will be invisible unless a new user is signing up */}
                    <YearSelectionModal />

                    <main style={{ flex: 1 }}>
                        <Suspense fallback={<div style={{ padding: '2rem', textAlign: 'center' }}>Loading...</div>}>
                        <Routes>
                            <Route path="/" element={<Home />} />
                            <Route path="/live-quiz" element={<LiveQuiz />} />
                            <Route path="/leaderboard" element={<Leaderboard />} />
                            <Route path="/explanations" element={<Explanations />} />
                            <Route path="*" element={<Navigate to="/" replace />} />
                        </Routes>
                        </Suspense>
                    </main>

                </div>
            </Router>
    );
}

export default App;