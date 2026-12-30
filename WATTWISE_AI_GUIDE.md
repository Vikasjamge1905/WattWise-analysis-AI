# WattWise AI — Deployment & Role-Based User Guide

Welcome to **WattWise AI**, an intelligent electricity bill processing, energy forecasting, anomaly detection, and budget management platform built for multi-branch enterprises.

This document covers:
1. **Deployment Guide** (Render & Local Development)
2. **Environment Variables & Troubleshooting**
3. **User Roles & Permissions Matrix**
4. **Demo Login Accounts**
5. **How to Use Every Feature of the Website (by Role)**

---

## 1. Tech Stack Summary

| Layer | Technology |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite, Tailwind CSS v4, Recharts, TanStack Query, Zustand, Axios |
| **Backend** | Node.js 22+, Express 4, Zod, Multer, `tsx` |
| **Database** | Built-in `node:sqlite` (`DatabaseSync`, stored at `./wattwise.db` with auto-seeding) |
| **Document AI & Copilot** | `@google/genai` (server-side Gemini API using structured extraction & tool calling) |
| **Reports** | CSV, Excel (`.xlsx`), and PDF exports (`xlsx`, `pdfkit`) |

> **Important Requirement:** Because this project uses Node's built-in `node:sqlite` module, **Node.js 22.5 or newer** is required everywhere you run or deploy it.

---

## 2. Deployment Guide

### A. Deploying to Render (Web Service)

1. Push your project code to a **GitHub** repository (default branch `main`).
2. Log in to **Render** → click **New +** → **Web Service** → connect your GitHub repository.
3. Configure the service settings:

| Field | Value |
| :--- | :--- |
| **Name** | `wattwise-ai-project` *(lowercase with hyphens recommended)* |
| **Language** | `Node` |
| **Branch** | `main` *(or your default branch)* |
| **Region** | `Singapore` *(best for India/Asia)* or `Oregon (US West)` |
| **Root Directory** | *(leave blank)* |
| **Build Command** | `npm install --include=dev && npm run build` |
| **Start Command** | `npm start` |

> **Why `--include=dev`?** The `start` script runs `tsx server.ts`, and `tsx` is listed under `devDependencies`. Using `npm install --include=dev` ensures Render installs `tsx` and Vite build tools even when `NODE_ENV=production` is set.

4. Add the following **Environment Variables** in Render (**Environment** tab):

| Key | Value | Required |
| :--- | :--- | :--- |
| `NODE_VERSION` | `22` | **Yes** |
| `NODE_ENV` | `production` | **Yes** |
| `GEMINI_API_KEY` | Your Google Gemini API key | **Yes** (for OCR & AI Copilot) |
| `DEMO_MODE` | `true` | Optional (enables one-click Demo Login buttons) |
| `APP_ENV` | `production` | Optional |
| `CORS_ORIGINS` | Leave blank *(or set to your exact Render URL, e.g. `https://wattwise-ai-project.onrender.com`)* | Optional |
| `VITE_API_BASE_URL` | **Leave blank** *(or set to `/api/v1`)* | Optional |

> **Warning:** Do **not** set `VITE_API_BASE_URL` to `http://localhost:8000/api/v1` in production—that causes a `Network Error` in the browser because the API is served on the same origin at `/api/v1`.

5. Click **Create Web Service** / **Deploy**.
6. Wait for the build to finish and verify the health endpoint:
   `https://<your-render-url>.onrender.com/api/v1/health`
   It should return JSON containing `"status": "ok"`.

#### Note on Free-Tier Storage
Render's free tier uses an **ephemeral filesystem**. Local files (`wattwise.db` and uploaded bill files under `storage/`) reset whenever the service restarts or redeploys. When that happens, WattWise AI automatically re-seeds the demo database on startup. For permanent file/database storage in production, attach a **Render Persistent Disk** or migrate to an external PostgreSQL database.

---

### B. Running Locally

1. Install dependencies (Node.js 22+ required):
   ```bash
   npm install
   ```
2. Create a `.env` file in the project root (copy from `.env.example`):
   ```env
   GEMINI_API_KEY="your_gemini_api_key"
   DEMO_MODE=true
   ```
3. Start the full-stack server (Express API + Vite frontend on port `3000`):
   ```bash
   npm run dev
   ```
4. Open `http://localhost:3000` in your browser.
5. To build and run in production mode locally:
   ```bash
   npm run build
   NODE_ENV=production npm start
   ```

---

## 3. Environment Variables & Common Error Fixes

| Variable | Purpose |
| :--- | :--- |
| `GEMINI_API_KEY` | Enables Gemini Document AI bill extraction and the WattWise AI Copilot. Never expose this to frontend code. |
| `GEMINI_MODEL` | Optional model override (defaults to `gemini-helium`). Never paste an API key into this field. |
| `PORT` | Server port (defaults to `3000`; Render sets this automatically). |
| `DEMO_MODE` | Set to `true` to enable one-click Demo Admin / Manager / Viewer buttons on the login page. |
| `CORS_ORIGINS` | Comma-separated list of allowed origins. Leave empty to allow same-origin and standard hosts. |
| `VITE_API_BASE_URL` | Optional frontend API path. Leave unset or use `/api/v1`. |

### Troubleshooting

- **`Network Error` on Sign In:** Usually caused by `VITE_API_BASE_URL` pointing to `http://localhost:8000/api/v1` while viewing the hosted HTTPS site. Remove it or set it to `/api/v1` and rebuild/refresh.
- **`404 Model not found` on Bill Upload:** Check **Settings > Secrets** and make sure `GEMINI_MODEL` does not contain an API key/token. Remove `GEMINI_MODEL` or set it to `gemini-helium`.
- **`tsx: command not found` on Render:** Change the Build Command to `npm install --include=dev && npm run build`.
- **SQLite import error (`Cannot find module 'node:sqlite'`):** Set `NODE_VERSION=22` on Render (or upgrade local Node.js to 22.5+).

---

## 4. User Roles & Permissions Matrix

WattWise AI enforces Role-Based Access Control (RBAC) on the server for every API endpoint.

| Feature / Action | Admin | Energy Manager | Viewer |
| :--- | :---: | :---: | :---: |
| Sign in, register, reset password, view profile | Yes | Yes | Yes |
| View Dashboard, Analytics, Forecast, Budgets, Anomalies, Evaluation | Yes | Yes | Yes |
| Export Reports (CSV, Excel `.xlsx`, PDF) | Yes | Yes | Yes |
| Use WattWise AI Assistant (chat, authorized read tools) | Yes | Yes | Yes |
| Run What-If Budget Simulator & Tariff Calculator | Yes | Yes | Yes |
| Create a new business workspace | Yes | Yes | Yes |
| Update business profile/settings (`PATCH /businesses/:id`) | **Yes** | No | No |
| Add or edit branches & meters | Yes | Yes | No |
| Archive/delete a branch (`DELETE /branches/:id`) | **Yes** | No | No |
| Add or edit electricity tariffs (flat & slab) | Yes | Yes | No |
| Upload bills (single, bulk up to 10, CSV import) | Yes | Yes | No |
| Edit, approve, reject, retry, or archive bills | Yes | Yes | No |
| Re-validate bills & resolve Quality Check issues | Yes | Yes | No |
| Train ML forecasting models & generate new forecasts | Yes | Yes | No |
| Create, edit, or delete monthly budgets | Yes | Yes | No |
| Run anomaly detection & update anomaly status | Yes | Yes | No |
| Run evaluation suites | Yes | Yes | No |

---

## 5. Demo Accounts (Synthetic Local Workspace)

When `DEMO_MODE=true` is active, you can click **Demo Admin**, **Demo Manager**, or **Demo Viewer** directly on the login screen—or sign in manually with:

| Role | Name | Email | Password |
| :--- | :--- | :--- | :--- |
| **Admin** | Aarav Mehta | `admin@wattwise.demo` | `WattWise@Demo2026` |
| **Energy Manager** | Priya Nair | `manager@wattwise.demo` | `WattWise@Demo2026` |
| **Viewer** | Rohan Kulkarni | `viewer@wattwise.demo` | `WattWise@Demo2026` |

---

## 6. How to Use the Website (Feature-by-Feature)

### Getting Started (All Roles)
1. Open the app URL and sign in (using Email/Password, Create Account, or one of the Demo Login buttons).
2. Use the **Active Workspace** switcher in the dark navy left sidebar to choose a business.
3. Use the top bar filters to slice the app by **Branch** (`All Branches` or a specific location) and **Date Range** (`Last 6M`, `12M`, `24M`, `36M`).
4. Toggle **Light / Dark mode** with the sun/moon icon, check alerts with the **Bell** icon, or click **Ask AI** to open the Copilot from any page.

---

### 1. Dashboard (`Energy Overview`) — *All Roles*
- **Top 4 KPI Cards:** View Total Electricity Spend (navy), Total Consumption (emerald), Monthly Budget Status (amber/emerald), and Predicted Next Month Bill (navy). Click any card to jump to its detailed page.
- **Interactive Monthly Trend Chart:**
  - Switch between **Cost (₹)** and **Usage (kWh)**.
  - Switch between **Bars** (regular months in midnight navy, peak/elevated months in warm amber, dashed emerald average line) and **Forecast** (historical line + upcoming ML forecast).
  - **Click any bar** to inspect that month in detail inside the **Variance Breakdown** panel directly underneath (click **Reset** to return to the full period summary).
- **Actual vs ML Forecast:** Shows historical usage alongside the predicted curve and 90% confidence band.
- **Budget Utilisation Gauge:** Shows percentage spent against the monthly cap, plus quick links to **Open anomalies** and **Awaiting review**.
- **Branch Consumption Ranking:** **Click any branch bar** to filter the entire dashboard by that branch (click again or **Show all** to clear).
- **Electricity Cost Breakdown:** Donut chart + percentage ledger of energy charges, duty, FAC, fixed charges, demand charges, and taxes.
- **Recent Electricity Bills:** Filter by **All**, **Approved**, or **Review** and click any row to open its full Bill Review screen.
- **Insights & Due Dates:** Switch tabs to review AI-generated energy actions or upcoming unpaid bill deadlines.
- **Export PDF:** Download a formatted PDF report for the current business/branch scope.

---

### 2. Upload Bills — *Admin & Energy Manager*
*(Viewers can view bills in Bill History, but cannot upload or modify them.)*
1. Select the target **Branch** (or auto-detect where supported).
2. Drag & drop a single bill (`PDF`, `JPG`, `JPEG`, `PNG`), upload up to **10 files in bulk**, or use **CSV Import** for historical records.
3. The backend runs an automated pipeline:
   - SHA-256 duplicate detection
   - Gemini Document AI structured field extraction (consumer number, billing period, meter readings, units, charge breakdown, due date)
   - Deterministic Quality Validation math checks
4. Track progress in the live queue. If a job fails, click **Retry** after resolving the issue.

---

### 3. Bill History & Bill Review — *All Roles (Edit/Approve: Admin & Energy Manager)*
- **All Roles:** Search bills by ID, meter, or branch; filter by status/validation; click any row to inspect the original uploaded document side-by-side with extracted fields and charge breakdowns.
- **Admin & Energy Manager:** Edit any misread field, re-run validation, **Approve** (moves verified data into official analytics/forecasting), **Reject** with a reason, **Retry** failed extractions, or **Archive** duplicates.

---

### 4. Quality Check — *All Roles (Resolve/Re-validate: Admin & Energy Manager)*
- Automatically flags **duplicate uploads**, **meter reading unit mismatches** (`closing - opening != units`), **charge component sum mismatches**, and **missing required fields**.
- **All Roles:** Review issue counts by severity (`critical`, `high`, `medium`).
- **Admin & Energy Manager:** Mark issues resolved/dismissed or click re-validate after correcting a bill.

---

### 5. Energy Analytics — *All Roles*
- Compare electricity cost, consumption, and effective rate (`₹/kWh`) across branches and months.
- Identify top energy-consuming sites and seasonal demand shifts.

---

### 6. Consumption Forecast — *All Roles (Train/Generate: Admin & Energy Manager)*
- Uses **5 forecasting models** evaluated with strict chronological walk-forward validation (no data leakage):
  - Last-Value Baseline
  - Seasonal Naive
  - Ridge Linear Regression
  - Random Forest
  - Gradient Boosted Trees
- **Admin & Energy Manager:** Click to train/evaluate models and generate fresh multi-month forecasts with 90% residual confidence intervals.
- **All Roles:** Compare model metrics (MAE, RMSE, MAPE), feature importance, and projected monthly costs.

---

### 7. Budget Planner & What-If Simulator — *All Roles (Save Budgets: Admin & Energy Manager)*
- **All Roles:** Explore monthly spend vs budget caps, and run **What-If Tariff & Consumption Simulations** (e.g., "+10% tariff hike" or "-8% cooling reduction") to preview annual savings.
- **Admin & Energy Manager:** Create, update, or delete monthly branch budgets and cap alerts.

---

### 8. Anomaly Detection — *All Roles (Run/Update Status: Admin & Energy Manager)*
- Combines multivariate **Isolation Forest** scoring with deterministic threshold rules to catch sudden spikes, abnormal cost-per-kWh jumps, and irregular usage.
- **Admin & Energy Manager:** Trigger fresh anomaly scans and move alerts through `open` → `investigating` → `confirmed` → `resolved`.

---

### 9. AI Assistant (WattWise Copilot) — *All Roles*
- Ask natural-language questions about your electricity spend, branch comparisons, anomalies, budgets, due dates, or forecasts (for example: *"Which branch had the highest spend last quarter?"* or *"Explain our active anomalies"*).
- The Copilot queries your **authorized business scope only** through verified backend tools—no cross-tenant leakage.
- Review past chat sessions, provide helpfulness feedback, or delete your own chat sessions.

---

### 10. Model Evaluation — *All Roles (Run Suites: Admin & Energy Manager)*
- Review benchmark accuracy across three modules:
  1. **OCR / Document Extraction** accuracy
  2. **Forecasting Model** error comparisons
  3. **LLM / Copilot** evaluation checks
- **Admin & Energy Manager:** Re-run evaluation suites on demand.

---

### 11. Branch Management & Tariffs — *Role-Scoped*
- **Viewer:** View active branches, meter details, and tariff schedules.
- **Energy Manager:** Create and edit branches, manage meter info, and create/update **flat or slab electricity tariffs** (including fixed charges, demand charges per kVA, FAC, electricity duty, and taxes). Use the built-in **Tariff Calculator** to test bills.
- **Admin:** All Energy Manager actions, **plus** archive/delete branches and update company/business settings.

---

### 12. Notifications, Settings & Reports — *All Roles*
- **Notifications:** View alerts for anomalies, budget warnings, and bill reviews; mark notifications as read.
- **Settings:** View account profile, theme preference, workspace details, and (for **Admin**) update business information.
- **Reports:** Export data anytime as **CSV**, **Excel (`.xlsx`)**, or **PDF** for sharing with finance or leadership.
- **Help & Documentation (`/docs`):** View the WattWise AI System Architecture diagram and Database ER diagram inside the app.
