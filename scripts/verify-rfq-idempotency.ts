import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';

function createSamplePayload(idempotencyKey: string, quantity = 50, notes = 'Idempotency verification test') {
  return {
    idempotencyKey,
    createdAt: new Date().toISOString(),
    currency: 'CAD',
    storefrontId: 'astrateq',
    storefrontCode: 'AST',
    brand: 'Astrateq Gadgets',
    hardwareLines: [
      {
        sku: 'AST-208',
        name: 'Fleet Dual Dashcam Pro',
        category: 'Dashcams & ADAS',
        quantity,
        unitLabel: 'unit',
        activeTier: '50+ Units',
        unitPriceCad: null,
        lineTotalCad: null,
        pricingNote: 'Subject to formal fleet quote',
      },
    ],
    installationCoordinationRequested: false,
    vehicleGroups: [
      {
        id: 'vg-test-1',
        year: '2024',
        make: 'Ford',
        model: 'Transit',
        vehicleClass: 'Commercial Van',
        vehicleCount: 50,
        powerSource: 'OBD-II',
        fitmentStatus: 'verified',
        fitmentLabel: 'Verified Fitment',
      },
    ],
    deployment: {
      installationPreference: 'Self-Install Fleet Kits',
      fleetSize: '25-99 Vehicles',
      rolloutTimeline: '30-60 Days',
    },
    contact: {
      fullName: 'Test Procurement Lead',
      companyName: 'Verification Fleet Ltd.',
      workEmail: 'buyer@verification-fleet.invalid',
      phone: '416-555-0299',
      provinceOrRegion: 'Ontario',
      projectNotes: notes,
    },
  };
}

function startMockRedisRestServer() {
  const kv = new Map<string, string>();
  const lists = new Map<string, string[]>();
  const commands: string[][] = [];

  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const cmd = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Array<string | number>;
    const op = String(cmd[0] ?? '').toUpperCase();
    commands.push(cmd.map(String));

    let result: unknown = null;
    if (op === 'GET') {
      const key = String(cmd[1]);
      result = kv.has(key) ? kv.get(key)! : null;
    } else if (op === 'SET') {
      const key = String(cmd[1]);
      const val = String(cmd[2]);
      const hasNx = cmd.slice(3).some((x) => String(x).toUpperCase() === 'NX');
      if (hasNx && kv.has(key)) {
        result = null;
      } else {
        kv.set(key, val);
        result = 'OK';
      }
    } else if (op === 'DEL') {
      const key = String(cmd[1]);
      result = kv.delete(key) ? 1 : 0;
    } else if (op === 'LPUSH') {
      const key = String(cmd[1]);
      const val = String(cmd[2]);
      const arr = lists.get(key) ?? [];
      arr.unshift(val);
      lists.set(key, arr);
      result = arr.length;
    } else if (op === 'LREM') {
      const key = String(cmd[1]);
      const val = String(cmd[3]);
      const arr = lists.get(key) ?? [];
      const filtered = arr.filter((x) => x !== val);
      lists.set(key, filtered);
      result = arr.length - filtered.length;
    } else if (op === 'LTRIM') {
      const key = String(cmd[1]);
      const start = Number(cmd[2]);
      const stop = Number(cmd[3]);
      const arr = lists.get(key) ?? [];
      lists.set(key, arr.slice(start, stop + 1));
      result = 'OK';
    } else if (op === 'LRANGE') {
      const key = String(cmd[1]);
      const start = Number(cmd[2]);
      const stop = Number(cmd[3]);
      const arr = lists.get(key) ?? [];
      result = arr.slice(start, stop + 1);
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ result }));
  });

  return {
    server,
    kv,
    commands,
    async listen(): Promise<string> {
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error('Failed to bind mock Redis server');
      return `http://127.0.0.1:${addr.port}`;
    },
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

async function invokeVercelHandler(
  handler: (req: http.IncomingMessage & { body?: unknown }, res: http.ServerResponse) => Promise<void>,
  body: unknown
): Promise<{ status: number; json: Record<string, unknown> }> {
  const reqStream = new PassThrough() as unknown as http.IncomingMessage & { body?: unknown };
  reqStream.method = 'POST';
  reqStream.headers = { 'content-type': 'application/json' };
  reqStream.body = body;

  let statusCode = 200;
  const headers: Record<string, string> = {};
  const chunks: Buffer[] = [];

  const resMock = {
    get statusCode() {
      return statusCode;
    },
    set statusCode(code: number) {
      statusCode = code;
    },
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    end(chunk?: string | Buffer) {
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
    },
  } as unknown as http.ServerResponse;

  await handler(reqStream, resMock);
  const text = Buffer.concat(chunks).toString('utf8');
  return {
    status: statusCode,
    json: JSON.parse(text) as Record<string, unknown>,
  };
}

async function main() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rfq-idemp-test-'));
  const tmpStoreFile = path.join(tmpDir, 'rfq-submissions.json');
  const testRecipient = 'rfq-recipient-secret@internal-test.invalid';
  const testFrom = 'rfq-sender-secret@internal-test.invalid';
  const testAdminToken = `test-admin-${crypto.randomUUID()}`;
  const testRedisToken = `test-redis-${crypto.randomUUID()}`;

  const envSnapshot = { ...process.env };
  const mockRedis = startMockRedisRestServer();
  let expressServer: http.Server | null = null;

  try {
    // Set isolated test environment
    process.env.NODE_ENV = 'test';
    process.env.RFQ_TEST_MODE = 'true';
    process.env.VERCEL = '0';
    process.env.VERCEL_ENV = 'development';
    process.env.EMAIL_DELIVERY_MODE = 'test-capture';
    process.env.RFQ_RECIPIENT_ASTRATEQ = testRecipient;
    process.env.RFQ_FROM_EMAIL = testFrom;
    process.env.RFQ_ADMIN_TOKEN = testAdminToken;
    process.env.RFQ_TEST_LOCAL_STORE_PATH = tmpStoreFile;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    delete process.env.KV_REST_API_URL;
    delete process.env.KV_REST_API_TOKEN;
    delete process.env.RFQ_REQUIRE_DURABLE_STORAGE;

    const {
      clearTestCapturedEmails,
      EmailDeliveryTimeoutError,
      getEmailRoutingConfig,
      getTestCapturedEmails,
      sendRfqEmail,
    } = await import('../api/_rfqEmail.js');
    const { processRfqSubmission } = await import('../api/_rfqCore.js');
    const { findRfqByIdempotencyKey, readAllRfqEntries } = await import('../api/_rfqStore.js');
    const { createApiApp } = await import('../server.js');
    const vercelHandlerModule = await import('../api/rfq.js');
    const vercelHandler = vercelHandlerModule.default;

    clearTestCapturedEmails();

    // 1. Production guard verification
    process.env.VERCEL_ENV = 'production';
    const prodGuardCfg = getEmailRoutingConfig('astrateq');
    assert.equal(prodGuardCfg.configured, false, 'test-capture must be rejected in production');
    assert.equal(prodGuardCfg.mode, 'unconfigured');
    process.env.VERCEL_ENV = 'development';

    // 2. Express POST /api/rfq + atomic local-json durable store verification
    const app = createApiApp();
    expressServer = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => expressServer!.once('listening', resolve));
    const addr = expressServer.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind Express test server');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const keyA = `rfq-draft-astrateq-${crypto.randomUUID()}`;
    const payloadA1 = createSamplePayload(keyA, 50, 'Initial test submission');
    const payloadA2 = { ...payloadA1, createdAt: new Date(Date.now() + 5000).toISOString() };
    const payloadConflict = createSamplePayload(keyA, 51, 'Modified quantity with reused key');

    // 2a. Initial submission
    const res1 = await fetch(`${baseUrl}/api/rfq`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payloadA1),
    });
    const body1 = (await res1.json()) as Record<string, unknown>;
    assert.equal(res1.status, 201);
    assert.equal(body1.ok, true);
    assert.equal(body1.code, 'RFQ_SUBMITTED');
    assert.equal(body1.deduplicated, false);
    assert.match(String(body1.quoteId), /^RFQ-AST-\d{6}$/);
    assert.ok(typeof body1.createdAt === 'string' && body1.createdAt.length > 0);
    const delivery1 = body1.emailDelivery as Record<string, unknown>;
    assert.equal(delivery1.delivered, true);
    assert.equal(delivery1.provider, undefined);
    assert.equal(delivery1.recipientMasked, undefined);
    assert.equal(delivery1.messageId, undefined);
    assert.equal(body1.storageBackend, undefined);
    assert.equal(body1.routingMode, 'demo');

    // 2b. Exact duplicate replay (same key + semantic payload, different client timestamp)
    const res2 = await fetch(`${baseUrl}/api/rfq`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payloadA2),
    });
    const body2 = (await res2.json()) as Record<string, unknown>;
    assert.equal(res2.status, 200);
    assert.equal(body2.ok, true);
    assert.equal(body2.code, 'DUPLICATE_REPLAY');
    assert.equal(body2.deduplicated, true);
    assert.equal(body2.quoteId, body1.quoteId);
    assert.equal(body2.createdAt, body1.createdAt);
    const delivery2 = body2.emailDelivery as Record<string, unknown>;
    assert.equal(delivery2.delivered, true);
    assert.equal(delivery2.messageId, undefined);
    assert.equal(delivery2.sentAt, delivery1.sentAt);

    // 2c. Conflict check (same key, changed quantity 50 -> 51)
    const resConflict = await fetch(`${baseUrl}/api/rfq`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payloadConflict),
    });
    const bodyConflict = (await resConflict.json()) as Record<string, unknown>;
    assert.equal(resConflict.status, 409);
    assert.equal(bodyConflict.ok, false);
    assert.equal(bodyConflict.code, 'IDEMPOTENCY_CONFLICT');

    // 2d. Inspect test-evidence endpoint
    const evidenceRes = await fetch(
      `${baseUrl}/api/rfq/test-evidence?idempotencyKey=${encodeURIComponent(keyA)}`,
      { headers: { Authorization: `Bearer ${testAdminToken}` } }
    );
    assert.equal(evidenceRes.status, 200);
    const evidenceJson = (await evidenceRes.json()) as {
      storedRecordCount: number;
      providerSendCount: number;
      records: Array<Record<string, unknown>>;
      storage: { backend: string; durable: boolean };
    };
    assert.equal(evidenceJson.storedRecordCount, 1);
    assert.equal(evidenceJson.providerSendCount, 1);
    assert.equal(evidenceJson.records[0].quoteId, body1.quoteId);
    assert.equal(evidenceJson.records[0].provider, 'test-capture');
    assert.ok(
      typeof evidenceJson.records[0].providerMessageId === 'string' &&
        String(evidenceJson.records[0].providerMessageId).length > 0
    );

    // 2e. Concurrent double-POST race for a fresh key
    const keyRace = `rfq-draft-astrateq-${crypto.randomUUID()}`;
    const racePayload = createSamplePayload(keyRace, 25, 'Concurrent race test');
    const [raceA, raceB] = await Promise.all([
      fetch(`${baseUrl}/api/rfq`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(racePayload),
      }),
      fetch(`${baseUrl}/api/rfq`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(racePayload),
      }),
    ]);
    const raceBodyA = (await raceA.json()) as Record<string, unknown>;
    const raceBodyB = (await raceB.json()) as Record<string, unknown>;
    const raceStatuses = [raceA.status, raceB.status].sort();
    assert.deepEqual(raceStatuses, [200, 201]);
    assert.equal(raceBodyA.quoteId, raceBodyB.quoteId);

    const raceEvidenceRes = await fetch(
      `${baseUrl}/api/rfq/test-evidence?idempotencyKey=${encodeURIComponent(keyRace)}`,
      { headers: { Authorization: `Bearer ${testAdminToken}` } }
    );
    const raceEvidence = (await raceEvidenceRes.json()) as {
      storedRecordCount: number;
      providerSendCount: number;
    };
    assert.equal(raceEvidence.storedRecordCount, 1);
    assert.equal(raceEvidence.providerSendCount, 1);

    // 2f. Safe test-mode-only duplicate replay check endpoint (bypasses production mailers)
    const unauthReplayCheck = await fetch(`${baseUrl}/api/rfq/test-evidence/replay-check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storefrontId: 'astrateq' }),
    });
    assert.equal(unauthReplayCheck.status, 401);

    const replayCheckRes = await fetch(`${baseUrl}/api/rfq/test-evidence/replay-check`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${testAdminToken}`,
      },
      body: JSON.stringify({ storefrontId: 'astrateq' }),
    });
    assert.equal(replayCheckRes.status, 200);
    const replayCheckJson = (await replayCheckRes.json()) as {
      ok: boolean;
      testMode: boolean;
      secretsRedacted: boolean;
      productionEmailBypassed: boolean;
      storedRecordCount: number;
      providerSendCount: number;
      initialHttpStatus: number;
      replayHttpStatus: number;
      replayCode: string;
      replayReturnedOriginalReference: boolean;
      conflictHttpStatus: number;
      conflictCode: string;
      payloadHash: string;
      providerMessageId: string;
      quoteId: string;
      createdAt: string;
    };
    assert.equal(replayCheckJson.ok, true);
    assert.equal(replayCheckJson.testMode, true);
    assert.equal(replayCheckJson.secretsRedacted, true);
    assert.equal(replayCheckJson.productionEmailBypassed, true);
    assert.equal(replayCheckJson.storedRecordCount, 1);
    assert.equal(replayCheckJson.providerSendCount, 1);
    assert.equal(replayCheckJson.initialHttpStatus, 201);
    assert.equal(replayCheckJson.replayHttpStatus, 200);
    assert.equal(replayCheckJson.replayCode, 'DUPLICATE_REPLAY');
    assert.equal(replayCheckJson.replayReturnedOriginalReference, true);
    assert.equal(replayCheckJson.conflictHttpStatus, 409);
    assert.equal(replayCheckJson.conflictCode, 'IDEMPOTENCY_CONFLICT');
    assert.ok(replayCheckJson.payloadHash.length > 0);
    assert.ok(replayCheckJson.providerMessageId.length > 0);
    assert.match(replayCheckJson.quoteId, /^RFQ-AST-\d{6}$/);
    assert.ok(replayCheckJson.createdAt.length > 0);

    // 2g. Verify test-evidence endpoints return 404 when test mode is turned off
    process.env.RFQ_TEST_MODE = 'false';
    process.env.NODE_ENV = 'production';
    const disabledEvidenceRes = await fetch(`${baseUrl}/api/rfq/test-evidence`, {
      headers: { Authorization: `Bearer ${testAdminToken}` },
    });
    assert.equal(disabledEvidenceRes.status, 404);
    const disabledReplayCheckRes = await fetch(`${baseUrl}/api/rfq/test-evidence/replay-check`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${testAdminToken}`,
      },
      body: JSON.stringify({ storefrontId: 'astrateq' }),
    });
    assert.equal(disabledReplayCheckRes.status, 404);
    process.env.NODE_ENV = 'test';
    process.env.RFQ_TEST_MODE = 'true';

    // 3. Vercel handler + Upstash Redis REST durable storage & distributed lock verification
    clearTestCapturedEmails();
    const redisUrl = await mockRedis.listen();
    process.env.VERCEL = '1';
    process.env.VERCEL_ENV = 'preview';
    process.env.RFQ_REQUIRE_DURABLE_STORAGE = 'true';
    process.env.UPSTASH_REDIS_REST_URL = redisUrl;
    process.env.UPSTASH_REDIS_REST_TOKEN = testRedisToken;

    const redisKey = `rfq-draft-astrateq-${crypto.randomUUID()}`;
    const redisPayload = createSamplePayload(redisKey, 40, 'Redis durable lock & replay check');
    const [vRes1, vRes2] = await Promise.all([
      invokeVercelHandler(vercelHandler, redisPayload),
      invokeVercelHandler(vercelHandler, { ...redisPayload, createdAt: new Date(Date.now() + 2000).toISOString() }),
    ]);
    const vStatuses = [vRes1.status, vRes2.status].sort();
    assert.deepEqual(vStatuses, [200, 201]);
    assert.equal(vRes1.json.quoteId, vRes2.json.quoteId);
    assert.equal(vRes1.json.storageBackend, undefined);
    assert.equal(vRes1.json.routingMode, 'demo');
    assert.equal((vRes1.json.emailDelivery as Record<string, unknown>).recipientMasked, undefined);
    assert.equal((vRes1.json.emailDelivery as Record<string, unknown>).provider, undefined);

    const vReplay = await invokeVercelHandler(vercelHandler, redisPayload);
    assert.equal(vReplay.status, 200);
    assert.equal(vReplay.json.code, 'DUPLICATE_REPLAY');
    assert.equal(vReplay.json.quoteId, vRes1.json.quoteId);

    const vConflict = await invokeVercelHandler(
      vercelHandler,
      createSamplePayload(redisKey, 41, 'Conflicting payload over Redis')
    );
    assert.equal(vConflict.status, 409);
    assert.equal(vConflict.json.code, 'IDEMPOTENCY_CONFLICT');
    const redisProviderSendCount = getTestCapturedEmails().length;
    assert.equal(redisProviderSendCount, 1, 'Expected exactly 1 captured email for Redis key');

    const idempKeysInRedis = Array.from(mockRedis.kv.keys()).filter((k) => k.startsWith('rfq:idemp:'));
    assert.equal(idempKeysInRedis.length, 1);
    const redisRecentEntries = await readAllRfqEntries();
    assert.equal(redisRecentEntries.length, 1, 'Redis recent_ids must remain deduplicated to 1 record');

    // 3b. Vercel serverless replay-check & health handlers (protected, upstash-redis durable, disabled in production)
    const vercelReplayModule = await import('../api/rfq/test-evidence/replay-check.js');
    const vercelHealthModule = await import('../api/health.js');
    const invokeGetOrPost = async (
      fn: (req: http.IncomingMessage & { body?: unknown }, res: http.ServerResponse) => Promise<void>,
      method: string,
      urlPath: string,
      authHeader?: string,
      body?: unknown
    ): Promise<{ status: number; json: Record<string, unknown> }> => {
      const reqStream = new PassThrough() as unknown as http.IncomingMessage & { body?: unknown };
      reqStream.method = method;
      reqStream.url = urlPath;
      reqStream.headers = {
        'content-type': 'application/json',
        ...(authHeader ? { authorization: authHeader } : {}),
      };
      if (body !== undefined) reqStream.body = body;
      let statusCode = 200;
      const chunks: Buffer[] = [];
      const resMock = {
        get statusCode() {
          return statusCode;
        },
        set statusCode(code: number) {
          statusCode = code;
        },
        setHeader() {},
        end(chunk?: string | Buffer) {
          if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        },
      } as unknown as http.ServerResponse;
      await fn(reqStream, resMock);
      return {
        status: statusCode,
        json: JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>,
      };
    };

    const hDemo = await invokeGetOrPost(vercelHealthModule.default, 'GET', '/api/health?storefront=astrateq');
    assert.equal(hDemo.status, 200);
    assert.equal(hDemo.json.replayCheckAvailable, false);

    const hCtrl = await invokeGetOrPost(
      vercelHealthModule.default,
      'GET',
      '/api/health?storefront=astrateq&mode=controlled-test'
    );
    assert.equal(hCtrl.status, 200);
    assert.equal(hCtrl.json.replayCheckAvailable, true);

    const vReplayUnauth = await invokeGetOrPost(
      vercelReplayModule.default,
      'POST',
      '/api/rfq/test-evidence/replay-check',
      undefined,
      { storefrontId: 'astrateq', rfqMode: 'controlled-test' }
    );
    assert.equal(vReplayUnauth.status, 401);

    const vReplayOk = await invokeGetOrPost(
      vercelReplayModule.default,
      'POST',
      '/api/rfq/test-evidence/replay-check',
      `Bearer ${testAdminToken}`,
      { storefrontId: 'astrateq', rfqMode: 'controlled-test' }
    );
    assert.equal(vReplayOk.status, 200);
    assert.equal(vReplayOk.json.ok, true);
    assert.equal(vReplayOk.json.rfqMode, 'controlled-test');
    assert.equal(vReplayOk.json.productionEmailBypassed, true);
    assert.equal((vReplayOk.json.storage as Record<string, unknown>).backend, 'upstash-redis');
    assert.equal((vReplayOk.json.storage as Record<string, unknown>).missingConfig, undefined);
    assert.equal(vReplayOk.json.storedRecordCount, 1);
    assert.equal(vReplayOk.json.providerSendCount, 1);
    assert.equal(vReplayOk.json.replayCode, 'DUPLICATE_REPLAY');
    assert.equal(vReplayOk.json.conflictCode, 'IDEMPOTENCY_CONFLICT');
    assert.equal(getTestCapturedEmails().length, 1, 'Vercel replay-check must send 0 production/capture emails');

    process.env.VERCEL_ENV = 'production';
    // Public demo mode replay check must remain blocked (404) in production
    const vDemoProdBlocked = await invokeGetOrPost(
      vercelReplayModule.default,
      'POST',
      '/api/rfq/test-evidence/replay-check',
      `Bearer ${testAdminToken}`,
      { storefrontId: 'astrateq' }
    );
    assert.equal(vDemoProdBlocked.status, 404);
    const hProdDemo = await invokeGetOrPost(
      vercelHealthModule.default,
      'GET',
      '/api/health?storefront=astrateq'
    );
    assert.equal(hProdDemo.json.replayCheckAvailable, false);

    // Controlled test mode replay check works safely in production ONLY with valid Bearer token (sends 0 real emails)
    const hProdCtrl = await invokeGetOrPost(
      vercelHealthModule.default,
      'GET',
      '/api/health?storefront=astrateq&mode=controlled-test'
    );
    assert.equal(hProdCtrl.json.replayCheckAvailable, true);
    const vCtrlProdUnauth = await invokeGetOrPost(
      vercelReplayModule.default,
      'POST',
      '/api/rfq/test-evidence/replay-check',
      undefined,
      { storefrontId: 'astrateq', rfqMode: 'controlled-test' }
    );
    assert.equal(vCtrlProdUnauth.status, 401);
    const vCtrlProdOk = await invokeGetOrPost(
      vercelReplayModule.default,
      'POST',
      '/api/rfq/test-evidence/replay-check',
      `Bearer ${testAdminToken}`,
      { storefrontId: 'astrateq', rfqMode: 'controlled-test' }
    );
    assert.equal(vCtrlProdOk.status, 200);
    assert.equal(vCtrlProdOk.json.ok, true);
    assert.equal(vCtrlProdOk.json.productionEmailBypassed, true);
    assert.equal(vCtrlProdOk.json.storedRecordCount, 1);
    assert.equal(vCtrlProdOk.json.providerSendCount, 1);

    // Without RFQ_ADMIN_TOKEN configured, controlled-test replay check returns 404 and replayCheckAvailable=false
    delete process.env.RFQ_ADMIN_TOKEN;
    const hProdCtrlNoToken = await invokeGetOrPost(
      vercelHealthModule.default,
      'GET',
      '/api/health?storefront=astrateq&mode=controlled-test'
    );
    assert.equal(hProdCtrlNoToken.json.replayCheckAvailable, false);
    const vCtrlProdNoToken = await invokeGetOrPost(
      vercelReplayModule.default,
      'POST',
      '/api/rfq/test-evidence/replay-check',
      `Bearer ${testAdminToken}`,
      { storefrontId: 'astrateq', rfqMode: 'controlled-test' }
    );
    assert.equal(vCtrlProdNoToken.status, 404);
    process.env.RFQ_ADMIN_TOKEN = testAdminToken;
    process.env.VERCEL_ENV = 'preview';

    // 4. Server-side validation & payload limit checks
    const validationCases: Array<{ name: string; body: Record<string, unknown>; expectedStatus: number }> = [
      {
        name: 'unknownStorefront',
        body: { ...createSamplePayload(`rfq-val-${crypto.randomUUID()}`), storefrontId: 'unknown', storefrontCode: 'ZZZ' },
        expectedStatus: 400,
      },
      {
        name: 'missingRequiredContact',
        body: {
          ...createSamplePayload(`rfq-val-${crypto.randomUUID()}`),
          contact: { fullName: '', companyName: '', workEmail: 'buyer@fleet.invalid', phone: '416-555-0299' },
        },
        expectedStatus: 400,
      },
      {
        name: 'invalidQuantity',
        body: {
          ...createSamplePayload(`rfq-val-${crypto.randomUUID()}`, 0),
        },
        expectedStatus: 400,
      },
      {
        name: 'invalidVehicleGroup',
        body: {
          ...createSamplePayload(`rfq-val-${crypto.randomUUID()}`),
          vehicleGroups: [
            {
              year: 'bad-year',
              make: 'Ford',
              model: 'Transit',
              vehicleClass: 'Commercial Van',
              vehicleCount: 0,
              powerSource: 'Nuclear',
            },
          ],
        },
        expectedStatus: 400,
      },
      {
        name: 'invalidContactEmailAndPhone',
        body: {
          ...createSamplePayload(`rfq-val-${crypto.randomUUID()}`),
          contact: {
            fullName: 'Test Buyer',
            companyName: 'Fleet Co',
            workEmail: 'bad..email@domain..invalid',
            phone: '12345abc',
          },
        },
        expectedStatus: 400,
      },
      {
        name: 'payloadExceeds1Mb',
        body: createSamplePayload(`rfq-val-${crypto.randomUUID()}`, 10, 'X'.repeat(1024 * 1024 + 100)),
        expectedStatus: 413,
      },
    ];

    for (const tc of validationCases) {
      const valRes = await processRfqSubmission(tc.body);
      assert.equal(valRes.httpStatus, tc.expectedStatus, `Validation case failed: ${tc.name}`);
      assert.equal(valRes.body.ok, false, `Expected ok:false for ${tc.name}`);
      assert.equal(valRes.body.code, 'VALIDATION_ERROR', `Expected VALIDATION_ERROR for ${tc.name}`);
    }

    // 5. Provider failure preservation & recovery retry (same key + same payload)
    const providerFailKey = `rfq-provfail-${crypto.randomUUID()}`;
    const providerFailPayload = createSamplePayload(providerFailKey, 15, 'Provider failure test');

    const failRes = await processRfqSubmission(providerFailPayload, {
      sendEmail: async () => {
        throw new Error(`SMTP auth failed for ${testFrom} -> ${testRecipient}`);
      },
    });
    assert.equal(failRes.httpStatus, 502);
    assert.equal(failRes.body.ok, false);
    assert.equal(failRes.body.code, 'PROVIDER_ERROR');
    assert.equal(failRes.body.recordPreserved, true);
    assert.match(String(failRes.body.quoteId), /^RFQ-AST-\d{6}$/);
    const failProof = failRes.body.deliveryProof as {
      frontendConfirmation: { issuedByServer: boolean; allowedAfterServerConfirmation: boolean };
      durableRecording: { confirmed: boolean };
      providerAcceptance: { confirmed: boolean; attempted: boolean };
      mailboxReceipt: { confirmed: boolean; verifiableByServer: boolean };
    };
    assert.equal(failProof.frontendConfirmation.issuedByServer, false);
    assert.equal(failProof.frontendConfirmation.allowedAfterServerConfirmation, false);
    assert.equal(failProof.durableRecording.confirmed, true);
    assert.equal(failProof.providerAcceptance.attempted, true);
    assert.equal(failProof.providerAcceptance.confirmed, false);
    assert.equal(failProof.mailboxReceipt.confirmed, false);

    const failedRecord = await findRfqByIdempotencyKey(providerFailKey);
    assert.ok(failedRecord, 'Failed delivery must preserve durable RFQ record');
    assert.equal(failedRecord!.status, 'delivery_failed');
    assert.equal(failedRecord!.quoteId, failRes.body.quoteId);

    const timeoutKey = `rfq-timeout-${crypto.randomUUID()}`;
    const timeoutRes = await processRfqSubmission(createSamplePayload(timeoutKey, 12), {
      sendEmail: async () => {
        throw new EmailDeliveryTimeoutError('Provider timed out');
      },
    });
    assert.equal(timeoutRes.httpStatus, 504);
    assert.equal(timeoutRes.body.ok, false);
    assert.equal(timeoutRes.body.code, 'PROVIDER_TIMEOUT');
    assert.equal(timeoutRes.body.recordPreserved, true);

    // Retry same failed key + same payload after provider recovers
    clearTestCapturedEmails();
    const recoverRes = await processRfqSubmission(providerFailPayload, { sendEmail: sendRfqEmail });
    assert.equal(recoverRes.httpStatus, 201);
    assert.equal(recoverRes.body.ok, true);
    assert.equal(recoverRes.body.code, 'RFQ_SUBMITTED');
    assert.equal(recoverRes.body.quoteId, failRes.body.quoteId, 'Recovery retry must preserve original quoteId');
    assert.equal(getTestCapturedEmails().length, 1);
    const successProof = recoverRes.body.deliveryProof as {
      frontendConfirmation: { issuedByServer: boolean; allowedAfterServerConfirmation: boolean };
      durableRecording: { confirmed: boolean };
      providerAcceptance: { confirmed: boolean; attempted: boolean };
      mailboxReceipt: { confirmed: boolean; verifiableByServer: boolean };
    };
    assert.equal(successProof.frontendConfirmation.issuedByServer, false);
    assert.equal(successProof.frontendConfirmation.allowedAfterServerConfirmation, true);
    assert.equal(successProof.durableRecording.confirmed, true);
    assert.equal(successProof.providerAcceptance.attempted, true);
    assert.equal(successProof.providerAcceptance.confirmed, true);
    assert.equal(successProof.mailboxReceipt.confirmed, false);
    assert.equal(successProof.mailboxReceipt.verifiableByServer, false);

    const recoveredRecord = await findRfqByIdempotencyKey(providerFailKey);
    assert.equal(recoveredRecord?.status, 'delivered');
    assert.ok(recoveredRecord?.emailDelivery?.messageId);

    // 5b. Unreachable Redis REST in Vercel mode must return truthful 503 STORAGE_ERROR (never 500) and send 0 emails
    clearTestCapturedEmails();
    const savedRedisUrl = process.env.UPSTASH_REDIS_REST_URL;
    process.env.UPSTASH_REDIS_REST_URL = 'http://127.0.0.1:1';
    const storageFailRes = await invokeVercelHandler(
      vercelHandler,
      createSamplePayload(`rfq-storfail-${crypto.randomUUID()}`, 8)
    );
    process.env.UPSTASH_REDIS_REST_URL = savedRedisUrl;
    assert.equal(storageFailRes.status, 503);
    assert.equal(storageFailRes.json.ok, false);
    assert.equal(storageFailRes.json.code, 'STORAGE_ERROR');
    const storageFailProof = storageFailRes.json.deliveryProof as {
      frontendConfirmation: { issuedByServer: boolean; allowedAfterServerConfirmation: boolean };
      durableRecording: { confirmed: boolean };
      providerAcceptance: { confirmed: boolean; attempted: boolean };
      mailboxReceipt: { confirmed: boolean; verifiableByServer: boolean };
    };
    assert.equal(storageFailProof.frontendConfirmation.issuedByServer, false);
    assert.equal(storageFailProof.frontendConfirmation.allowedAfterServerConfirmation, false);
    assert.equal(storageFailProof.durableRecording.confirmed, false);
    assert.equal(storageFailProof.providerAcceptance.attempted, false);
    assert.equal(storageFailProof.providerAcceptance.confirmed, false);
    assert.equal(storageFailProof.mailboxReceipt.confirmed, false);
    assert.equal(storageFailProof.mailboxReceipt.verifiableByServer, false);
    assert.equal(getTestCapturedEmails().length, 0, 'Storage unavailability must not send email');

    // 5c. Spam & abuse protections: honeypot, URL stuffing, and burst rate limit
    clearTestCapturedEmails();
    const honeypotRes = await processRfqSubmission({
      ...createSamplePayload(`rfq-spam-hp-${crypto.randomUUID()}`, 5),
      honeypot: 'https://bot-promo.invalid',
    });
    assert.equal(honeypotRes.httpStatus, 400);
    assert.equal(honeypotRes.body.code, 'SPAM_REJECTED');

    const linkSpamPayload = createSamplePayload(`rfq-spam-links-${crypto.randomUUID()}`, 5);
    linkSpamPayload.contact = {
      ...linkSpamPayload.contact,
      projectNotes:
        'https://a.invalid https://b.invalid https://c.invalid https://d.invalid https://e.invalid https://f.invalid',
    };
    const linkSpamRes = await processRfqSubmission(linkSpamPayload);
    assert.equal(linkSpamRes.httpStatus, 400);
    assert.equal(linkSpamRes.body.code, 'VALIDATION_ERROR');
    assert.equal(getTestCapturedEmails().length, 0, 'Spam rejections must send 0 emails');

    const { checkRfqRateLimit, resetMemoryRateLimits } = await import('../api/_rfqRateLimit.js');
    resetMemoryRateLimits();
    const rl1 = await checkRfqRateLimit('203.0.113.42', { limit: 2, windowSeconds: 60, bypassTestMode: true });
    const rl2 = await checkRfqRateLimit('203.0.113.42', { limit: 2, windowSeconds: 60, bypassTestMode: true });
    const rl3 = await checkRfqRateLimit('203.0.113.42', { limit: 2, windowSeconds: 60, bypassTestMode: true });
    assert.equal(rl1.allowed, true);
    assert.equal(rl2.allowed, true);
    assert.equal(rl3.allowed, false);
    assert.ok(rl3.retryAfterSeconds >= 1);
    resetMemoryRateLimits();

    // 6. Secret redaction verification across all responses and persisted store
    const localJsonRaw = await fs.readFile(tmpStoreFile, 'utf8');
    const allSerialized = JSON.stringify({
      body1,
      body2,
      bodyConflict,
      evidenceJson,
      replayCheckJson,
      raceBodyA,
      raceBodyB,
      vRes1,
      vRes2,
      vReplay,
      vConflict,
      failRes,
      timeoutRes,
      recoverRes,
      storageFailRes,
      localJsonRaw,
      redisDump: Array.from(mockRedis.kv.entries()),
    });
    for (const secret of [testRecipient, testFrom, testAdminToken, testRedisToken]) {
      assert.equal(
        allSerialized.includes(secret),
        false,
        `Secret leaked into serialized output/storage`
      );
    }

    console.log(
      JSON.stringify(
        {
          ok: true,
          productionGuardVerified: true,
          expressLocalJson: {
            storageBackend: evidenceJson.storage.backend,
            initialStatus: res1.status,
            initialCode: body1.code,
            replayStatus: res2.status,
            replayCode: body2.code,
            sameQuoteId: body1.quoteId === body2.quoteId,
            sameSentAt: delivery1.sentAt === delivery2.sentAt,
            conflictStatus: resConflict.status,
            conflictCode: bodyConflict.code,
            storedRecordCount: evidenceJson.storedRecordCount,
            providerSendCount: evidenceJson.providerSendCount,
            concurrentRaceStatuses: raceStatuses,
            concurrentRaceStoredRecords: raceEvidence.storedRecordCount,
            concurrentRaceProviderSends: raceEvidence.providerSendCount,
          },
          vercelUpstashRedis: {
            concurrentStatuses: vStatuses,
            replayStatus: vReplay.status,
            replayCode: vReplay.json.code,
            conflictStatus: vConflict.status,
            conflictCode: vConflict.json.code,
            redisIdempKeyCount: idempKeysInRedis.length,
            providerSendCount: redisProviderSendCount,
            publicResponseRedacted: true,
          },
          validationChecksPassed: validationCases.map((c) => c.name),
          providerFailureAndRecovery: {
            failureStatus: failRes.httpStatus,
            failureCode: failRes.body.code,
            recordPreservedOnFailure: failRes.body.recordPreserved,
            timeoutStatus: timeoutRes.httpStatus,
            timeoutCode: timeoutRes.body.code,
            recoveryStatus: recoverRes.httpStatus,
            preservedSameQuoteIdOnRecovery: recoverRes.body.quoteId === failRes.body.quoteId,
          },
          storageFailureBehavior: {
            status: storageFailRes.status,
            code: storageFailRes.json.code,
            emailsSentOnStorageFailure: 0,
          },
          secretsRedacted: true,
        },
        null,
        2
      )
    );
  } finally {
    if (expressServer) {
      await new Promise<void>((resolve) => expressServer!.close(() => resolve()));
    }
    await mockRedis.close().catch(() => undefined);
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
    for (const key of Object.keys(process.env)) {
      if (!(key in envSnapshot)) {
        delete process.env[key];
      }
    }
    Object.assign(process.env, envSnapshot);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
