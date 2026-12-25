# 🚀 GDGC DBIT - DSA Bootcamp Portal

Welcome to the official frontend repository for the **GDGC DBIT December DSA Bootcamp**.

This web portal serves as the central platform for DBIT students to participate in the bootcamp. It provides access to weekly code explanations, live coding competitions, and a real-time leaderboard to track progress.

> **⚠️ Access Restriction:** This platform is exclusively for **DBIT Students**. The application utilizes Google OAuth 2.0 to verify that users are signing in with a valid `@dbit.in` email address.

---

## 🌟 Key Features

* **🔐 Institutional Login:** Secure authentication ensuring only verified DBIT students can access the dashboard.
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
