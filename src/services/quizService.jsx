import { db } from "../firebase/config";
import {
    collection,
    doc,
    setDoc,
    getDoc,
    getDocs,
    onSnapshot,
    query,
    where,
    limit,
    serverTimestamp,
    updateDoc,
    increment,
    arrayUnion,
    writeBatch
} from "firebase/firestore";

// COLLECTION CONSTANTS
const WEEKS_COLLECTION = "weeks";
const SUBMISSIONS_COLLECTION = "submissions";
const USERS_COLLECTION = "users";
const LEADERBOARD_COLLECTION = "leaderboard";
const SOLUTIONS_COLLECTION = "solutions";

const SUBMISSION_WINDOW_HOURS = 2;
const SUBMISSION_WINDOW_MS = SUBMISSION_WINDOW_HOURS * 60 * 60 * 1000;

// setTimeout fires at once when given a longer delay than this.
const MAX_TIMER_MS = 2 ** 31 - 1;

export class WeekClosedError extends Error {}

export const getExtensionMinutes = (weekData) => {
    const minutes = Number(weekData?.extensionMinutes);
    return Number.isFinite(minutes) && minutes > 0 ? Math.floor(minutes) : 0;
};

/** Submission deadline as a Date (startDate + 2 hours + any admin extension), or null if the week has no valid start date. */
export const getWeekDeadline = (weekData) => {
    if (!weekData?.startDate) return null;
    const start = new Date(weekData.startDate);
    if (Number.isNaN(start.getTime())) return null;
    const extraMs = getExtensionMinutes(weekData) * 60 * 1000;
    return new Date(start.getTime() + SUBMISSION_WINDOW_MS + extraMs);
};

export const isWeekExpired = (weekData) => {
    const deadline = getWeekDeadline(weekData);
    return deadline !== null && new Date() > deadline;
};

/**
 * 🕒 HELPER: Check if a week is currently live based on Start Date and 2-hour window
 * Returns true only when Start Time <= Current Time <= Start Time + 2 hours
 */
export const isWeekLive = (weekData) => {
    // Legacy support: If no start date but published, show it.
    if (!weekData.startDate && weekData.isVisible) return true;

    const now = new Date();
    const start = new Date(weekData.startDate);
    const deadline = getWeekDeadline(weekData);

    return now >= start && (deadline === null || now <= deadline);
};

/**
 * 🔍 Fetch Quiz Questions
 */
export const getQuizWeeks = async () => {
    try {
        const weeksRef = collection(db, WEEKS_COLLECTION);
        const q = query(weeksRef, where("isVisible", "==", true));
        const snapshot = await getDocs(q);

        const weeksData = {};
        snapshot.forEach(doc => {
            const data = doc.data();

            // 🛡️ TIME FILTER: Check if the start time has actually arrived
            if (isWeekLive(data)) {
                weeksData[data.id] = data;
            }
        });
        return weeksData;
    } catch (error) {
        console.error("Error fetching quiz weeks:", error);
        throw error;
    }
};

/**
 * 🔴 Subscribe to Live Quiz Weeks in real time (reflects admin extensions immediately on open tabs)
 * Also updates when a published week reaches its start time.
 */
export const subscribeToQuizWeeks = (onUpdate, onError) => {
    const weeksRef = collection(db, WEEKS_COLLECTION);
    const q = query(weeksRef, where("isVisible", "==", true));
    let startTimerId;

    const publishLiveWeeks = (weeks) => {
        onUpdate(Object.fromEntries(weeks.filter(isWeekLive).map((week) => [week.id, week])));

        clearTimeout(startTimerId);
        const msToNextStart = getMsToNextStart(weeks);
        if (msToNextStart !== null) {
            startTimerId = setTimeout(() => publishLiveWeeks(weeks), Math.min(msToNextStart, MAX_TIMER_MS));
        }
    };

    const unsubscribe = onSnapshot(
        q,
        (snapshot) => publishLiveWeeks(snapshot.docs.map((docSnap) => docSnap.data())),
        (error) => {
            console.error("Error subscribing to quiz weeks:", error);
            if (onError) onError(error);
        }
    );

    return () => {
        clearTimeout(startTimerId);
        unsubscribe();
    };
};

/** Time until the next published week starts, or null if none is waiting. */
const getMsToNextStart = (weeks) => {
    const now = Date.now();
    const waits = weeks
        .map((week) => new Date(week.startDate).getTime() - now)
        .filter((ms) => ms > 0);
    return waits.length > 0 ? Math.min(...waits) : null;
};

/**
 * 📝 Submit Quiz Answers
 * UPDATED: Stores document as 'week_{id}_{email}' containing full user details.
 */
export const submitQuizWeek = async (userData, weekId, formattedSolutions) => {
    try {
        const { email, name, uid } = userData;

        // 1. SECURITY CHECK: Fetch the Week Data first
        const weekDocId = `week${weekId}`;
        const weekRef = doc(db, WEEKS_COLLECTION, weekDocId);
        const weekSnap = await getDoc(weekRef);

        if (weekSnap.exists() && isWeekExpired(weekSnap.data())) {
            throw new WeekClosedError("⛔ Submission Failed: This week is closed.");
        }

        // 2. Reference the Composite Submission Document
        // Format: submissions/week_1_student@dbit.in
        const submissionDocId = `week_${weekId}_${email}`;
        const submissionRef = doc(db, SUBMISSIONS_COLLECTION, submissionDocId);

        // Reference to User Profile for Stats
        const userRef = doc(db, USERS_COLLECTION, email);

        // 3. Prepare the Flattened Payload (Optimized for DSA Download)
        const payload = {
            // Context
            weekId: weekId.toString(),
            submittedAt: serverTimestamp(),

            // User Identity (Denormalized)
            student_name: name,
            student_email: email,
            student_uid: uid,

            // Content
            solutions: formattedSolutions,
            status: 'submitted'
        };

        // 4. Check if this is a NEW submission (for scoring logic)
        const docSnap = await getDoc(submissionRef);
        const isResubmission = docSnap.exists();

        // 5. Save to Firestore (Overwrite/Update specific week submission)
        await setDoc(submissionRef, payload);

        // 6. Increment Score on User Profile (Only if it's their first time submitting this week)
        if (!isResubmission) {
            // The answers are already saved, so a stats failure must not look like a failed submission.
            try {
                await updateDoc(userRef, {
                    questionsCompleted: increment(formattedSolutions.length),
                    completedWeeks: arrayUnion(weekId)
                });
            } catch (statsError) {
                console.error("Submission saved, but profile stats were not updated:", statsError);
            }
        }

        return { success: true };
    } catch (error) {
        console.error("Error submitting quiz:", error);
        throw error;
    }
};

/**
 * Edit and Add new Quiz weeks
 */
export const getAllQuizWeeksForAdmin = async () => {
    try {
        const weeksRef = collection(db, WEEKS_COLLECTION);
        const snapshot = await getDocs(weeksRef);

        const weeks = [];
        snapshot.forEach(doc => {
            weeks.push({ ...doc.data(), docId: doc.id });
        });

        return weeks.sort((a, b) => Number(a.id) - Number(b.id));
    } catch (error) {
        // Do not return []: callers would treat it as "no weeks" and overwrite Week 1.
        console.error("Error fetching admin weeks:", error);
        throw error;
    }
};

export const getNextWeekNumber = async () => {
    const weeks = await getAllQuizWeeksForAdmin();
    let weekNumber = weeks.length === 0 ? 1 : Number(weeks[weeks.length - 1].id) + 1;
    while (await hasWeekHistory(weekNumber)) weekNumber++;
    return weekNumber;
};

/**
 * Deleting a week keeps its submissions and scores. Reusing its number would attach
 * them to the new week, and the evaluator would skip it as already scored.
 */
const hasWeekHistory = async (weekNumber) => {
    const submissions = query(
        collection(db, SUBMISSIONS_COLLECTION),
        where("weekId", "==", weekNumber.toString()),
        limit(1)
    );
    const [scores, firstSubmission] = await Promise.all([
        getDoc(doc(db, LEADERBOARD_COLLECTION, `week_${weekNumber}`)),
        getDocs(submissions).catch((error) => {
            // Security rules may not let admins list submissions. The score check still applies.
            if (error.code !== "permission-denied") throw error;
            return { empty: true };
        })
    ]);
    return scores.exists() || !firstSubmission.empty;
};

export const addQuizWeek = async (weekId, weekTitle, questions, isVisible, startDate, extensionMinutes = 0) => {
    try {
        const weekDocId = `week${weekId}`;
        const weekRef = doc(db, WEEKS_COLLECTION, weekDocId);
        const sanitizedExtension = getExtensionMinutes({ extensionMinutes });

        await setDoc(weekRef, {
            id: weekId.toString(),
            title: weekTitle,
            isVisible: isVisible,
            startDate: startDate || null,
            extensionMinutes: sanitizedExtension,
            questions: questions,
            // Reopening a contest must not leave its solutions visible.
            ...(!isWeekExpired({ startDate, extensionMinutes }) && { solutionsReleased: false }),
            lastUpdated: serverTimestamp()
        }, { merge: true });

        return { success: true };
    } catch (error) {
        console.error("Error adding week:", error);
        throw error;
    }
};

/**
 * 🗑️ Delete a Quiz Week
 */
export const deleteQuizWeek = async (weekId, docId = null) => {
    try {
        const weekDocId = docId || `week${weekId}`;

        // The solutions would attach to a new week with the same number.
        const batch = writeBatch(db);
        batch.delete(doc(db, SOLUTIONS_COLLECTION, weekDocId));
        batch.delete(doc(db, WEEKS_COLLECTION, weekDocId));
        await batch.commit();
        return { success: true };
    } catch (error) {
        console.error("Error deleting week:", error);
        throw error;
    }
};

/**
 * UPDATED: Fetches submission using the new Composite ID
 */
export const getUserSubmission = async (userEmail, weekId) => {
    try {
        // Construct the composite ID: week_1_student@dbit.in
        const submissionDocId = `week_${weekId}_${userEmail}`;
        const docRef = doc(db, SUBMISSIONS_COLLECTION, submissionDocId);
        const docSnap = await getDoc(docRef);

        if (docSnap.exists()) {
            return docSnap.data(); // Returns the whole object including 'solutions'
        } else {
            return null;
        }
    } catch (error) {
        console.error("Error checking submission:", error);
        throw error;
    }
};

/**
 * 🔐 Fetch Weeks for EXPLANATIONS Page
 * Returns ONLY weeks that are Published AND Expired (> 2 hours)
 */
export const getSolutionWeeks = async () => {
    try {
        const weeksRef = collection(db, WEEKS_COLLECTION);
        // 1. Get everything that is "Published"
        const q = query(weeksRef, where("isVisible", "==", true));
        const snapshot = await getDocs(q);

        const weeksData = {};
        snapshot.forEach(doc => {
            const data = doc.data();
            
            // 2. 🛡️ CRITICAL FILTER: Only include if the week is EXPIRED
            if (isWeekExpired(data)) {
                weeksData[data.id] = data;
            }
        });
        
        return weeksData;
    } catch (error) {
        console.error("Error fetching solution weeks:", error);
        throw error;
    }
};