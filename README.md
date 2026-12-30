# WattWise AI

WattWise AI is an energy intelligence platform for businesses managing multiple locations. It brings electricity bills, consumption data, forecasts, and budgets together to help teams understand energy costs and identify opportunities to reduce them.

## Project Diagrams

### Architecture Overview

![WattWise AI conceptual architecture](./public/assets/aistudio/image_f2133e6e.png)

> This is a conceptual blueprint from an earlier design. The current app uses a React and TypeScript frontend, a Node.js and Express backend, and SQLite. Gemini-powered features are optional.

### Database Entity-Relationship Diagram

![WattWise AI database entity-relationship diagram](./public/assets/aistudio/image_570cae74.png)

## Features

- **Energy dashboard:** Review electricity spend, consumption, budgets, forecasts, branches, and recent bills.
- **Bill processing:** Upload PDF or image bills, or import historical consumption data from CSV.
- **Bill quality checks:** Detect duplicate uploads and validation issues, then review bills before approval.
- **Analytics:** Explore consumption and cost trends, branch comparisons, seasonality, and bill charge breakdowns.
- **Forecasting:** Compare forecasting models and view predicted consumption and costs.
- **Anomaly detection:** Identify unusual consumption patterns and track investigations.
- **Budget planning:** Compare budgets with actual costs and simulate savings using tariff and usage assumptions.
- **Reports:** Export reports as CSV, Excel, or PDF.
- **AI assistant:** Ask questions about energy data using the optional Gemini-powered assistant.
- **Role-based access:** Explore the app with Admin, Manager, and Viewer demo roles.

## Technology Stack

- **Frontend:** React, TypeScript, Vite, Tailwind CSS, React Router
- **Charts and UI:** Recharts, Lucide React, Motion
- **Data and state:** TanStack Query, Zustand
- **Backend:** Node.js 22, Express, TypeScript
- **Database:** SQLite
- **Validation and file handling:** Zod, Multer, PDFKit, XLSX
- **AI:** Google Gemini API

## Run Locally

**Prerequisite:** Node.js 22 or later.

1. Install dependencies:

   ```bash
   npm install --legacy-peer-deps
   ```

2. To enable Gemini-powered features, create a `.env` file in the project root and set:

   ```env
   GEMINI_API_KEY=your-key-here
   ```

   Keep the real key out of Git. The app can also run in demo mode without it.

3. Start the development server:

   ```bash
   npm run dev
   ```

4. Open [http://localhost:3000](http://localhost:3000) and choose **Demo Admin** to explore the dashboard.

## Deployment

The app is deployed on Render: [wattwise-analysis-ai.onrender.com](https://wattwise-analysis-ai.onrender.com).

The Render configuration is in [`render.yaml`](./render.yaml). Gemini features require setting `GEMINI_API_KEY` as a secret environment variable in Render.
