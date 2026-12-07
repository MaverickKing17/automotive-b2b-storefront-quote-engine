import 'dotenv/config';
import express from 'express';
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  clearTestCapturedEmails,
  getEmailRoutingConfig,
  getTestCapturedEmails,
  isRfqTestModeEnabled,
  redactRuntimeSecrets,
} from './api/_rfqEmail.js';
import { processRfqSubmission } from './api/_rfqCore.js';
import { checkRfqRateLimit } from './api/_rfqRateLimit.js';
import {
  findRfqByQuoteId,
  getStorageBackendInfo,
  readAllRfqEntries,
} from './api/_rfqStore.js';
import {
  SUPPLIER_CONFIGS,
  checkSupplierConfigurationCompleteness,
  type SupplierStorefrontId,
} from './src/data/supplierConfig.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function isAuthorizedAdminRequest(req: express.Request): { ok: boolean; status: number; error?: string } {
  const expected = process.env.RFQ_ADMIN_TOKEN?.trim() || '';
  if (!expected) {
    return {
      ok: false,
      status: 503,
      error: 'RFQ read endpoints require RFQ_ADMIN_TOKEN to be configured on the server.',
    };
  }
  const authHeader = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  const supplied = match ? match[1].trim() : '';
  const expectedBuf = Buffer.from(expected, 'utf8');
  const suppliedBuf = Buffer.from(supplied, 'utf8');
  if (
    suppliedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(suppliedBuf, expectedBuf)
  ) {
    return { ok: false, status: 401, error: 'Unauthorized.' };
  }
  return { ok: true, status: 200 };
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
    const rawStorefront =
      typeof req.query.storefront === 'string' ? req.query.storefront.trim().toLowerCase() : '';
    if (rawStorefront && !(rawStorefront in SUPPLIER_CONFIGS)) {
      res.status(400).json({
        ok: false,
        code: 'VALIDATION_ERROR',
        error: 'Unsupported storefront query parameter.',
      });
      return;
    }

    const entries = await readAllRfqEntries().catch(() => []);
    const storageInfo = getStorageBackendInfo();
    const requestedStorefrontId: SupplierStorefrontId =
      rawStorefront && rawStorefront in SUPPLIER_CONFIGS
        ? (rawStorefront as SupplierStorefrontId)
        : 'astrateq';

    const storefrontsStatus = Object.fromEntries(
      (Object.keys(SUPPLIER_CONFIGS) as SupplierStorefrontId[]).map((id) => {
        const readiness = checkSupplierConfigurationCompleteness(SUPPLIER_CONFIGS[id]);
        const routing = getEmailRoutingConfig(id);
        return [
          id,
          {
            supplierConfigurationStatus: readiness.effectiveStatus,
            supplierPilotReady: readiness.isPilotReady,
            routingConfigured: routing.configured,
            configuredFieldCount: readiness.configuredFieldCount,
            requiredFieldCount: readiness.requiredFieldCount,
            missingFieldKeys: readiness.missingFields.map((f) => f.key),
          },
        ];
      })
    );

    const activeStatus = storefrontsStatus[requestedStorefrontId];
    res.json({
      status: 'ok',
      storefrontId: requestedStorefrontId,
      persistedRfqCount: entries.length,
      supplierConfigurationStatus: activeStatus.supplierConfigurationStatus,
      supplierPilotReady: activeStatus.supplierPilotReady,
      routingConfigured: activeStatus.routingConfigured,
      configuredFieldCount: activeStatus.configuredFieldCount,
      requiredFieldCount: activeStatus.requiredFieldCount,
      missingFieldKeys: activeStatus.missingFieldKeys,
      storageDurable: storageInfo.durable,
      storefronts: storefrontsStatus,
    });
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
    if (!isRfqTestModeEnabled()) {
      res.status(404).json({ error: 'Not found.' });
      return;
    }
    const auth = isAuthorizedAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const idempotencyFilter =
      typeof req.query.idempotencyKey === 'string' ? req.query.idempotencyKey.trim() : '';
    const entries = await readAllRfqEntries();
    const matchingEntries = idempotencyFilter
      ? entries.filter((e) => e.idempotencyKey === idempotencyFilter)
      : entries;
    const captured = getTestCapturedEmails();
    const matchingQuoteIds = new Set(matchingEntries.map((e) => e.quoteId));
    const matchingCaptured = idempotencyFilter
      ? captured.filter((c) => matchingQuoteIds.has(c.quoteId))
      : captured;

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      testMode: true,
      storage: getStorageBackendInfo(),
      storedRecordCount: matchingEntries.length,
      providerSendCount: matchingCaptured.length,
      records: matchingEntries.map((e) => ({
        quoteId: e.quoteId,
        idempotencyKey: e.idempotencyKey,
        payloadHash: e.payloadHash,
        storefrontCode: e.storefrontCode,
        status: e.status,
        createdAt: e.createdAt || e.persistedAt,
        provider: e.emailDelivery?.provider,
        providerMessageId: e.emailDelivery?.messageId,
        recipientMasked: e.emailDelivery?.recipientMasked,
        delivered: Boolean(e.emailDelivery?.delivered),
      })),
      capturedSends: matchingCaptured,
    });
  });

  app.post('/api/rfq/test-evidence/reset', (req, res) => {
    if (!isRfqTestModeEnabled()) {
      res.status(404).json({ error: 'Not found.' });
      return;
    }
    const auth = isAuthorizedAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    clearTestCapturedEmails();
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, clearedTestCaptures: true });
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
