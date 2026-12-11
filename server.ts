import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { CONFIG } from './server/config.ts';
import { createApiRouter } from './server/routes/api.ts';

export async function createApp(httpServer?: http.Server) {
  const app = express();
  app.set('trust proxy', 1);

  // Strict security headers (compatible with AI Studio preview iframe)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  // Explicit CORS policy (restrict origins in authenticated mode)
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && CONFIG.ALLOWED_ORIGINS.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: CONFIG.LIMITS.MAX_JSON_BODY_BYTES }));

  // Handle oversized JSON payloads gracefully
  app.use(
    (
      err: Error & { status?: number; type?: string },
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      if (err && (err.type === 'entity.too.large' || err.status === 413)) {
        res.status(413).json({ error: 'Request payload exceeds maximum allowed size.' });
        return;
      }
      if (err && err instanceof SyntaxError && 'body' in err) {
        res.status(400).json({ error: 'Malformed JSON request body.' });
        return;
      }
      next(err);
    },
  );

  app.use('/api', createApiRouter());

  if (CONFIG.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const configuredHosts = CONFIG.ALLOWED_ORIGINS.map((origin) => {
      try {
        return new URL(origin).hostname;
      } catch {
        return '';
      }
    }).filter(Boolean);

    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ...(httpServer ? { ws: { server: httpServer } } : {}),
        allowedHosts: ['.run.app', 'localhost', '127.0.0.1', ...configuredHosts],
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  return app;
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);

if (isMainModule) {
  const httpServer = http.createServer();
  createApp(httpServer)
    .then((app) => {
      httpServer.on('request', app);
      httpServer.listen(CONFIG.PORT, '0.0.0.0', () => {
        console.log(`Server listening on http://0.0.0.0:${CONFIG.PORT}`);
      });
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}
