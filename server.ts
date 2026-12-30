import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { seedDatabaseIfEmpty } from './server/seed.ts';
import { authAndOrgRouter } from './server/routes/authAndOrg.ts';
import { billsAndQualityRouter } from './server/routes/billsAndQuality.ts';
import { intelligenceRouter } from './server/routes/intelligence.ts';

const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

async function startServer() {
  await seedDatabaseIfEmpty();

  const app = express();
  app.set('trust proxy', 1);

  const allowedOrigins = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.length === 0 || allowedOrigins.includes(origin) || origin.includes('run.app') || origin.includes('localhost')) {
          callback(null, true);
        } else {
          callback(new Error('Not allowed by CORS'));
        }
      },
      credentials: false,
    })
  );

  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true }));

  // System health endpoint
  app.get('/api/v1/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'WattWise AI API',
      gemini_configured: Boolean(process.env.GEMINI_API_KEY),
      database: 'sqlite',
      demo_mode: process.env.DEMO_MODE !== 'false',
      timestamp: new Date().toISOString(),
    });
  });

  // Mount v1 API routers
  app.use('/api/v1', authAndOrgRouter);
  app.use('/api/v1', billsAndQualityRouter);
  app.use('/api/v1', intelligenceRouter);

  // Unknown API route handler
  app.use('/api/v1', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  // Error handler
  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('Server error:', err?.message || err);
    const status = err?.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    res.status(status).json({ error: err?.message || 'Unexpected server error' });
  });

  if (isProd) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);

    app.use('*', async (req, res, next) => {
      try {
        const indexPath = path.resolve(process.cwd(), 'index.html');
        let html = fs.readFileSync(indexPath, 'utf-8');
        html = await vite.transformIndexHtml(req.originalUrl, html);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (e) {
        next(e);
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`WattWise AI running at http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start WattWise AI server:', err);
  process.exit(1);
});
