import { db } from "../firebase/config";
import { doc, getDoc, serverTimestamp, writeBatch } from "firebase/firestore";
import { isWeekExpired } from "./quizService";

// Week documents are public, so solutions stay in this collection. The Firestore rules
// let students read it once the week has solutionsReleased.
const SOLUTIONS_COLLECTION = "solutions";
const WEEKS_COLLECTION = "weeks";

export class WeekStillOpenError extends Error {}

const weekDocIdOf = (week) => week.docId || `week${week.id}`;

/** Official solutions keyed by question ID, each with solutionCode and explanation. */
export const getOfficialSolutions = async (week) => {
    const saved = await getDoc(doc(db, SOLUTIONS_COLLECTION, weekDocIdOf(week)));
    const solutions = saved.exists() ? saved.data().questions : {};
    return Object.fromEntries((week.questions || []).map((question) => [
        question.id,
        solutions[question.id] ?? solutionInsideWeek(question)
    ]));
};

export const saveOfficialSolutions = async (week, solutions) => {
    const batch = writeBatch(db);
    addSolutions(batch, week, solutions);
    await batch.commit();
};

/** Saves the solutions and shows them to students. */
export const releaseSolutions = async (week, solutions) => {
    // The deadline may have been extended since the admin opened the editor.
    const weekRef = doc(db, WEEKS_COLLECTION, weekDocIdOf(week));
    const latestWeek = await getDoc(weekRef);
    if (!latestWeek.exists() || !isWeekExpired(latestWeek.data())) {
        throw new WeekStillOpenError("The contest has not closed yet.");
    }
    const batch = writeBatch(db);
    addSolutions(batch, week, solutions);
    batch.update(weekRef, { solutionsReleased: true });
    await batch.commit();
};

export const hideSolutions = async (week) => {
    const batch = writeBatch(db);
    batch.update(doc(db, WEEKS_COLLECTION, weekDocIdOf(week)), { solutionsReleased: false });
    await batch.commit();
};

const addSolutions = (batch, week, solutions) => {
    const weekDocId = weekDocIdOf(week);
    batch.set(doc(db, SOLUTIONS_COLLECTION, weekDocId), { questions: solutions, lastUpdated: serverTimestamp() });

    if (week.questions.some(hasSolutionInside)) {
        const questions = week.questions.map((question) => ({ ...question, solutionCode: {}, explanation: "" }));
        batch.update(doc(db, WEEKS_COLLECTION, weekDocId), { questions });
    }
};

// Older weeks hold their solutions in the public document until someone saves them again.
const solutionInsideWeek = ({ solutionCode, explanation }) => ({
    solutionCode: typeof solutionCode === "string" ? { javascript: solutionCode } : solutionCode || {},
    explanation: explanation || ""
});

const hasSolutionInside = (question) => {
    const { solutionCode, explanation } = solutionInsideWeek(question);
    return Boolean(explanation) || Object.values(solutionCode).some(Boolean);
};
