import React, { useState, useEffect } from "react";
import { auth } from "../firebase/config";
import { onAuthStateChanged } from "firebase/auth";
import {
    loginWithGoogle,
    registerNewUser,
    logoutUser,
    getUserProfile
} from "../services/authService";
import { AuthContext } from "./useAuth";

export const AuthProvider = ({ children }) => {
    const [user, setUser] = useState(null);
    const [loading, setLoading] = useState(true);
    const [pendingUser, setPendingUser] = useState(null);
    const showYearModal = pendingUser !== null;

    // The auth listener below loads the profile or starts registration.
    const signIn = () => loginWithGoogle();

    const completeSignup = async (selectedYear) => {
        if (!pendingUser) return;
        try {
            const fullUser = await registerNewUser(pendingUser, selectedYear);
            setUser(fullUser);
            setPendingUser(null);
        } catch (error) {
            console.error("Registration Error:", error);
            throw error;
        }
    };

    const signOut = () => logoutUser();

    useEffect(() => {
        const loadUser = async (currentUser) => {
            setPendingUser(null);
            if (!currentUser) {
                setUser(null);
                return;
            }
            if (!currentUser.email?.endsWith('@dbit.in')) {
                await logoutUser();
                setUser(null);
                return;
            }
            const dbProfile = await getUserProfile(currentUser.email);
            if (dbProfile) {
                setUser({ ...currentUser, ...dbProfile });
            } else {
                setUser(null);
                setPendingUser(currentUser);
            }
        };

        return onAuthStateChanged(auth, async (currentUser) => {
            try {
                await loadUser(currentUser);
            } catch (error) {
                console.error("Failed to load user profile:", error);
                setUser(currentUser);
            } finally {
                setLoading(false);
            }
        });
    }, []);

    const value = {
        user,
        isAuthenticated: !!user,
        signIn,
        signOut,
        showYearModal,
        completeSignup
    };

    return (
        <AuthContext.Provider value={value}>
            {!loading && children}
        </AuthContext.Provider>
    );
};