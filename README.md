# 🚀 GDGC DBIT - DSA Bootcamp Portal

Welcome to the official frontend repository for the **GDGC DBIT December DSA Bootcamp**.

This web portal serves as the central platform for students to participate in the bootcamp. It provides access to weekly code explanations, live coding competitions, and a real-time leaderboard to track progress.

> **Open to all colleges:** Anyone can sign in with a Google account. New participants choose their college when they register (DBIT is the default).

---

## 🌟 Key Features

* **🔐 Google Sign-In:** Students from any college can join with a Google account.
* **🏆 Live Leaderboard:** A dynamic ranking system that displays contestants sorted by the points scored through their code submissions.
* **⚔️ Live Coding Competition:** A real-time interface displaying active problem statements for the ongoing competition.
* **📚 Explanation Hub:** A dedicated section where code breakdowns and logic for weekly DSA topics are displayed.
* **🔗 GDGC Integration:** Quick access to the main GDGC website and upcoming events.
* **⚡ High Performance:** Built using **React + Vite** for a fast, responsive, and modern user experience.

---

## 🛠️ Tech Stack

* **Frontend Library:** [React.js](https://reactjs.org/)
* **Build Tool:** [Vite](https://vitejs.dev/)
* **Authentication:** Firebase Auth (Google OAuth 2.0)
* **Styling:** CSS

---

## ⚙️ How to Replicate (Installation Steps)

If you want to contribute or run this project locally, follow these steps:

### 1. Prerequisites
Ensure you have the following installed:
* **Node.js** (v16+ recommended)
* **npm** (comes with Node) or **yarn**

### 2. Clone the Repository
Open your terminal and clone the project:

```bash
git clone https://github.com/your-username/gdgc-weeklycompetition.git
cd gdgc-weeklycompetition
```
### 3. Install Dependencies
Install the required packages:
```bash
npm install
```

### 4. Configure Environment Variables
This project uses Firebase and requires environment variables to run.

1. Create a file named `.env` in the root directory of the project.
2. Add the following keys to the file. You will need to create your own Firebase project or ask the project admin for these values:

```env
VITE_FIREBASE_API_KEY=your_api_key_here
VITE_FIREBASE_AUTH_DOMAIN=your_project_id.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=your_project_id
VITE_FIREBASE_STORAGE_BUCKET=your_project_id.firebasestorage.app
VITE_FIREBASE_MESSAGING_SENDER_ID=your_sender_id
VITE_FIREBASE_APP_ID=your_app_id
```

### 5. Run the Application
Start the development server:
```bash
npm run dev
```

---

## 📝 Grading a Contest

Grading and publishing are separate steps, so the marks can be reviewed first. Both run from **Actions → Grade & Publish Contest → Run workflow**.

Add the official solutions under **Explanations → Manage Solutions** before you grade, because the AI compares answers with them. They stay in the private `solutions` collection until you publish. To show them earlier, use **Release Solutions** there after the contest closes.

1. **Grade** (after the contest closes): the AI marks each submission. Marks and remarks are saved in the private `evaluations` collection in Firestore. Submissions sent after the deadline, including any extension, are ignored. If the run stops at the AI's daily limit, run it again to continue. A submission the AI cannot grade is skipped and its marks stay `null`. Run Grade again, or replace every `null` with a number.
2. **Review:** correct any marks in the Firebase console, under `evaluations` → `scores`. Do not grade again with **force** after this, because it overwrites the corrections.
3. **Publish** (with the week number): puts the totals on the leaderboard and releases the official solutions. It refuses to run while any submission is ungraded.

### Settings
Add these in **Settings → Secrets and variables → Actions**:

| Secret | Purpose |
| --- | --- |
| `GRADING_SCHEME_JSON` | Marks and grading rules. They are confidential, so never commit them. |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Firestore access |
| `GROQ_API_KEY` | AI grading |

`GRADING_SCHEME_JSON` has this shape, on one line. The numbers here are only examples:

```json
{"questions": [{"code": 10}, {"code": 10, "explanation": 10}], "deductions": {"minor": 1, "major": 2}, "rules": "What counts as a minor or major mistake, and how to score an explanation."}
```

It needs one entry in `questions` for each question in the contest.
