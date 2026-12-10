import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { redactRuntimeSecrets } from './api/_rfqEmail.js';
import { processRfqSubmission } from './api/_rfqCore.js';
import { processHealthRequest } from './api/_rfqHealth.js';
import { checkRfqRateLimit } from './api/_rfqRateLimit.js';
import {
  findRfqByQuoteId,
  readAllRfqEntries,
} from './api/_rfqStore.js';
import {
  isAuthorizedTestAdminHeader,
  processProtectedReplayCheck,
  processTestEvidenceGet,
  processTestEvidenceReset,
} from './api/_rfqTestEvidence.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function isAuthorizedAdminRequest(req: express.Request): { ok: boolean; status: number; error?: string } {
  return isAuthorizedTestAdminHeader(req.headers.authorization);
}

export function createApiApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.parse.failed') {
      res.status(400).json({ ok: false, code: 'VALIDATION_ERROR', error: 'Malformed JSON request body.' });
      return;
    }
    if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.too.large') {
      res.status(413).json({ ok: false, code: 'VALIDATION_ERROR', error: 'Request body exceeds 1 MB limit.' });
      return;
    }
    next(err);
  });

  app.get('/api/health', async (req, res) => {
    const result = await processHealthRequest({
      storefront: req.query.storefront,
      mode: req.query.mode,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.status(result.httpStatus).json(result.body);
  });

  app.get('/api/rfq', async (req, res) => {
    const auth = isAuthorizedAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const storefrontFilter =
      typeof req.query.storefront === 'string' ? req.query.storefront.trim().toLowerCase() : '';
    const entries = await readAllRfqEntries();
    const filtered = storefrontFilter
      ? entries.filter((e) => e.storefrontId.toLowerCase() === storefrontFilter)
      : entries;
    res.json({ count: filtered.length, submissions: filtered });
  });

  app.get('/api/rfq/test-evidence', async (req, res) => {
    const result = await processTestEvidenceGet({
      authorizationHeader: req.headers.authorization,
      idempotencyKeyFilter: req.query.idempotencyKey,
    });
    if (result.noStore) {
      res.setHeader('Cache-Control', 'no-store');
    }
    res.status(result.httpStatus).json(result.body);
  });

  app.post('/api/rfq/test-evidence/replay-check', async (req, res) => {
    const result = await processProtectedReplayCheck({
      authorizationHeader: req.headers.authorization,
      rawBody: req.body,
    });
    if (result.noStore) {
      res.setHeader('Cache-Control', 'no-store');
    }
    res.status(result.httpStatus).json(result.body);
  });

  app.post('/api/rfq/test-evidence/reset', (req, res) => {
    const result = processTestEvidenceReset({
      authorizationHeader: req.headers.authorization,
    });
    if (result.noStore) {
      res.setHeader('Cache-Control', 'no-store');
    }
    res.status(result.httpStatus).json(result.body);
  });

  app.get('/api/rfq/:quoteId', async (req, res) => {
    const auth = isAuthorizedAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const match = await findRfqByQuoteId(req.params.quoteId);
    if (!match) {
      res.status(404).json({ error: 'RFQ submission not found.' });
      return;
    }
    res.json({ submission: match });
  });

  app.post('/api/rfq', async (req, res) => {
    if (!req.is('application/json') && !req.is('application/*+json')) {
      res.status(415).json({
        ok: false,
        code: 'UNSUPPORTED_MEDIA_TYPE',
        error: 'Unsupported Content-Type. Use application/json.',
      });
      return;
    }

    const rateLimit = await checkRfqRateLimit(req);
    if (!rateLimit.allowed) {
      res.setHeader('Retry-After', String(rateLimit.retryAfterSeconds));
      res.setHeader('Cache-Control', 'no-store');
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        error:
          'Too many quotation requests from this connection. Please wait a few minutes and try again; your entered quote data has been preserved.',
      });
      return;
    }

    try {
      const result = await processRfqSubmission(req.body);
      res.setHeader('Cache-Control', 'no-store');
      res.status(result.httpStatus).json(result.body);
    } catch (err) {
      const safeMsg = err instanceof Error ? redactRuntimeSecrets(err.message) : 'Unexpected server error.';
      console.error('[server /api/rfq] unhandled error:', safeMsg);
      res.status(500).json({
        ok: false,
        code: 'INTERNAL_ERROR',
        error: 'Failed to process RFQ submission due to an unexpected server error.',
      });
    }
  });

  app.all('/api/rfq', (_req, res) => {
    res.setHeader('Allow', 'POST');
    res.status(405).json({
      ok: false,
      code: 'METHOD_NOT_ALLOWED',
      error: 'Method not allowed. Send a POST request with application/json.',
    });
  });

  return app;
}

async function startServer() {
  const app = createApiApp();
  const isProd = process.env.NODE_ENV === 'production';

  if (isProd) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Fleet storefront & RFQ server listening on http://0.0.0.0:${port}`);
  });
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectExecution) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
