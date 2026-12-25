// src/services/authService.jsx
import { auth, googleProvider, db } from "../firebase/config";
import { signInWithPopup, signOut } from "firebase/auth";
import { doc, getDoc, setDoc, serverTimestamp } from "firebase/firestore";

// DBIT emails start with a branch digit. Other addresses say nothing about branch.
export const deriveBranchFromEmail = (email) => {
    if (!email.endsWith('@dbit.in')) return 'Other';
    const firstChar = email.charAt(0);
    switch(firstChar) {
        case '1': return 'EXTC';
        case '2': return 'COMPS';
        case '3': return 'IT';
        case '4': return 'MECH';
        default: return 'Other';
    }
};

// 1. Handle the Google Popup
export const loginWithGoogle = async () => {
    try {
        const result = await signInWithPopup(auth, googleProvider);
        return result.user;
    } catch (error) {
        console.error("Auth Service Error:", error);
        throw error;
    }
};

// 2. Save the new user's full profile
export const registerNewUser = async (user, { year, college }) => {
    const detectedBranch = deriveBranchFromEmail(user.email);

    const userRef = doc(db, "users", user.email);

    await setDoc(userRef, {
        uid: user.uid,          // <--- ADDED: Crucial for Security Rules
        name: user.displayName,
        email: user.email,
        role: "student",          // ⚠️ NOTE: You might want to change this to "student" for production!
        college,
        collegeYear: year,
        branch: detectedBranch,
        score: 0,
        createdAt: serverTimestamp(),
    });

    return { ...user, branch: detectedBranch, college, collegeYear: year };
};

// 3. Sign Out
export const logoutUser = () => {
    return signOut(auth);
};

// 4. Fetch User Profile. Returns null only when the profile does not exist.
// Errors must propagate: treating them as "new user" would overwrite the profile.
export const getUserProfile = async (email) => {
    const userSnap = await getDoc(doc(db, "users", email));
    return userSnap.exists() ? userSnap.data() : null;
};
