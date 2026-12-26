// automation/solutions.mjs
// Official solutions live outside the public week document until they are released.

const SOLUTIONS_COLLECTION = 'solutions';

/** The week with its official solutions added to the questions, for the AI to compare against. */
export async function loadWeekWithSolutions(db, weekSnap) {
    const week = weekSnap.data();
    const saved = await db.collection(SOLUTIONS_COLLECTION).doc(weekSnap.id).get();
    const solutions = saved.exists ? saved.data().questions : {};
    return {
        ...week,
        questions: week.questions?.map(question => ({ ...question, ...solutions[question.id] }))
    };
}
