# WattWise AI

WattWise AI is an energy intelligence platform for businesses that manage multiple locations. It brings electricity bills, consumption data, forecasts, and budgets together so teams can understand energy costs and identify opportunities to reduce them.

## Key Features

- **Energy dashboard** — View electricity spend, consumption, budgets, forecasts, branches, and recent bills in one place.
- **Bill processing** — Upload electricity bills as PDFs or images, or import historical data from CSV.
- **Bill quality checks** — Detect duplicate uploads and validation issues, then review bills before they are approved.
- **Analytics** — Explore consumption and cost trends, branch comparisons, seasonal patterns, and bill charge breakdowns.
- **Forecasting** — Compare forecasting models and view predicted consumption and costs.
- **Anomaly detection** — Find unusual consumption patterns and track investigations.
- **Budget planning** — Compare branch budgets with actual costs and simulate savings using tariff and usage assumptions.
- **Reports** — Export energy reports as CSV, Excel, or PDF.
- **AI assistant** — Ask questions about energy data using the Gemini-powered assistant.
- **Role-based access** — Demo roles include Admin, Manager, and Viewer.

## Main Technologies

- **Frontend:** React, TypeScript, Vite, Tailwind CSS, React Router
- **Charts and UI:** Recharts, Lucide React, Motion
- **Data and state:** TanStack Query, Zustand
- **Backend:** Node.js 22, Express, TypeScript
- **Database:** SQLite
- **Validation and files:** Zod, Multer, PDFKit, XLSX
- **AI:** Google Gemini API, configured through the `GEMINI_API_KEY` environment variable

## Running Locally

```bash
npm install --legacy-peer-deps
npm run dev
