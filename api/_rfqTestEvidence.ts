import crypto from 'node:crypto';
import {
  clearTestCapturedEmails,
  getTestCapturedEmails,
  isRfqTestModeEnabled,
  redactRuntimeSecrets,
  type EmailRoutingConfig,
} from './_rfqEmail.js';
import { processRfqSubmission } from './_rfqCore.js';
import {
  findRfqByIdempotencyKey,
  getStorageBackendInfo,
  readAllRfqEntries,
  type StorageBackendInfo,
} from './_rfqStore.js';
import { STOREFRONTS, type StorefrontId } from '../src/data/storefronts.js';

export interface ProtectedResult {
  httpStatus: number;
  body: Record<string, unknown>;
  noStore?: boolean;
}

export function sanitizeStorageInfo(info: StorageBackendInfo) {
  return {
    backend: info.backend,
    durable: info.durable,
    configuredForServerless: info.configuredForServerless,
  };
}

export function isAuthorizedTestAdminHeader(
  authorizationHeader: string | string[] | undefined
): { ok: boolean; status: number; error?: string } {
  const expected = process.env.RFQ_ADMIN_TOKEN?.trim() || '';
  if (!expected) {
    return {
      ok: false,
      status: 503,
      error: 'Protected test-mode endpoints require a server-configured access token.',
    };
  }
  const rawHeader = Array.isArray(authorizationHeader)
    ? authorizationHeader[0] || ''
    : authorizationHeader || '';
  const match = /^Bearer\s+(.+)$/i.exec(rawHeader);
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

export async function processTestEvidenceGet(params: {
  authorizationHeader: string | string[] | undefined;
  idempotencyKeyFilter?: unknown;
}): Promise<ProtectedResult> {
  if (!isRfqTestModeEnabled()) {
    return { httpStatus: 404, body: { error: 'Not found.' } };
  }
  const auth = isAuthorizedTestAdminHeader(params.authorizationHeader);
  if (!auth.ok) {
    return { httpStatus: auth.status, body: { error: auth.error } };
  }

  const idempotencyFilter =
    typeof params.idempotencyKeyFilter === 'string'
      ? params.idempotencyKeyFilter.trim()
      : '';
  const entries = await readAllRfqEntries();
  const matchingEntries = idempotencyFilter
    ? entries.filter((e) => e.idempotencyKey === idempotencyFilter)
    : entries;
  const captured = getTestCapturedEmails();
  const matchingQuoteIds = new Set(matchingEntries.map((e) => e.quoteId));
  const matchingCaptured = idempotencyFilter
    ? captured.filter((c) => matchingQuoteIds.has(c.quoteId))
    : captured;

  return {
    httpStatus: 200,
    noStore: true,
    body: {
      testMode: true,
      secretsRedacted: true,
      storage: sanitizeStorageInfo(getStorageBackendInfo()),
      storedRecordCount: matchingEntries.length,
      providerSendCount: matchingCaptured.length,
      records: matchingEntries.map((e) => {
        const entryMode =
          e.payload?.rfqMode === 'controlled-test' ? 'controlled-test' : 'demo';
        return {
          quoteId: e.quoteId,
          idempotencyKey: e.idempotencyKey,
          payloadHash: e.payloadHash,
          storefrontCode: e.storefrontCode,
          rfqMode: entryMode,
          status: e.status,
          createdAt: e.createdAt || e.persistedAt,
          provider: e.emailDelivery?.provider,
          providerMessageId: e.emailDelivery?.messageId,
          providerAccepted: Boolean(e.emailDelivery?.delivered),
          providerAcceptedAt: e.emailDelivery?.sentAt,
          mailboxReceiptStatus:
            entryMode === 'controlled-test'
              ? 'pending-screenshot-verification'
              : 'not-verified-by-mail-transport',
          recipientMasked: e.emailDelivery?.recipientMasked ? '[REDACTED]' : undefined,
          delivered: Boolean(e.emailDelivery?.delivered),
        };
      }),
      capturedSends: matchingCaptured.map((c) => ({
        quoteId: c.quoteId,
        storefrontId: c.storefrontId,
        brand: c.brand,
        recipientMasked: '[REDACTED]',
        messageId: c.messageId,
        subject: redactRuntimeSecrets(c.subject),
        sentAt: c.sentAt,
      })),
    },
  };
}

export async function processProtectedReplayCheck(params: {
  authorizationHeader: string | string[] | undefined;
  rawBody: unknown;
}): Promise<ProtectedResult> {
  const bodyObj =
    typeof params.rawBody === 'object' && params.rawBody !== null
      ? (params.rawBody as Record<string, unknown>)
      : {};

  const requestedId =
    typeof bodyObj.storefrontId === 'string' &&
    bodyObj.storefrontId.trim().toLowerCase() in STOREFRONTS
      ? (bodyObj.storefrontId.trim().toLowerCase() as StorefrontId)
      : 'astrateq';
  const requestedMode =
    typeof bodyObj.rfqMode === 'string' &&
    bodyObj.rfqMode.trim().toLowerCase() === 'controlled-test' &&
    requestedId === 'astrateq'
      ? 'controlled-test'
      : 'demo';

  const hasAdminToken = Boolean(process.env.RFQ_ADMIN_TOKEN?.trim());
  const allowControlledTestReplayInProd =
    requestedMode === 'controlled-test' && hasAdminToken;

  if (!isRfqTestModeEnabled() && !allowControlledTestReplayInProd) {
    return { httpStatus: 404, body: { error: 'Not found.' } };
  }
  const auth = isAuthorizedTestAdminHeader(params.authorizationHeader);
  if (!auth.ok) {
    return { httpStatus: auth.status, body: { error: auth.error } };
  }

  const storage = getStorageBackendInfo();
  if (!storage.durable) {
    return {
      httpStatus: 503,
      noStore: true,
      body: {
        ok: false,
        code: 'STORAGE_ERROR',
        error: 'Durable storage backend is not active for duplicate replay verification.',
        storage: sanitizeStorageInfo(storage),
      },
    };
  }

  const sf = STOREFRONTS[requestedId];
  const firstSku = sf.products[0].sku;
  const testIdempotencyKey = `rfq-replay-check-${requestedId}-${crypto.randomUUID()}`;
  const effectiveBrand =
    requestedMode === 'controlled-test'
      ? 'Astrateq Test Supplier (prototype only)'
      : sf.brandName;

  const isolatedSendLog: Array<{ quoteId: string; messageId: string; sentAt: string }> = [];
  const testDeps = {
    getEmailConfig: (): EmailRoutingConfig => ({
      supplierBrand: effectiveBrand,
      pilotStorefrontId: sf.id,
      recipientEmail: 'replay-check-redacted@replay-sink.invalid',
      fromEmail: 'intake-redacted@replay-sink.invalid',
      mode: 'test-capture',
      requireEmailDelivery: true,
      timeoutMs: 5000,
      smtpHost: '',
      smtpPort: 587,
      smtpSecure: false,
      smtpUser: '',
      smtpPass: '',
      resendApiKey: '',
      configured: true,
      missingConfig: [],
    }),
    sendEmail: async (record: { quoteId: string }) => {
      const sentAt = new Date().toISOString();
      const messageId = `<test-replay-${crypto.randomUUID()}@rfq-test.local>`;
      isolatedSendLog.push({ quoteId: record.quoteId, messageId, sentAt });
      return {
        delivered: true,
        provider: 'test-capture' as const,
        messageId,
        recipientMasked: '[REDACTED]',
        sentAt,
      };
    },
  };

  const buildCheckPayload = (quantity: number, createdAtIso: string) => ({
    idempotencyKey: testIdempotencyKey,
    createdAt: createdAtIso,
    currency: sf.currency,
    storefrontId: sf.id,
    storefrontCode: sf.supplierConfig.storefrontCode,
    brand: effectiveBrand,
    ...(requestedMode === 'controlled-test' ? { rfqMode: 'controlled-test' } : {}),
    hardwareLines: [{ sku: firstSku, quantity }],
    installationCoordinationRequested: false,
    vehicleGroups: [],
    deployment: {
      installationPreference: sf.deploymentOptions.installationPreferences[0],
      fleetSize: sf.deploymentOptions.fleetSizes[0],
      rolloutTimeline: sf.deploymentOptions.rolloutTimelines[0],
    },
    contact: {
      fullName: 'Test Replay Verification',
      companyName: 'Test Verification Fleet',
      workEmail: 'replay-check@test-buyer.invalid',
      phone: '+1 416 555 0199',
    },
  });

  const initialRes = await processRfqSubmission(
    buildCheckPayload(5, new Date().toISOString()),
    testDeps
  );
  const replayRes = await processRfqSubmission(
    buildCheckPayload(5, new Date(Date.now() + 5000).toISOString()),
    testDeps
  );
  const conflictRes = await processRfqSubmission(
    buildCheckPayload(6, new Date(Date.now() + 10000).toISOString()),
    testDeps
  );

  const allEntries = await readAllRfqEntries();
  const matchingEntries = allEntries.filter((e) => e.idempotencyKey === testIdempotencyKey);
  const persisted = await findRfqByIdempotencyKey(testIdempotencyKey);

  const proofPassed =
    initialRes.httpStatus === 201 &&
    initialRes.body.code === 'RFQ_SUBMITTED' &&
    replayRes.httpStatus === 200 &&
    replayRes.body.code === 'DUPLICATE_REPLAY' &&
    replayRes.body.quoteId === initialRes.body.quoteId &&
    replayRes.body.createdAt === initialRes.body.createdAt &&
    replayRes.body.status === initialRes.body.status &&
    conflictRes.httpStatus === 409 &&
    conflictRes.body.code === 'IDEMPOTENCY_CONFLICT' &&
    matchingEntries.length === 1 &&
    Boolean(persisted?.payloadHash) &&
    Boolean(persisted?.emailDelivery?.messageId) &&
    Boolean(persisted?.status) &&
    Boolean(persisted?.createdAt) &&
    isolatedSendLog.length === 1;

  return {
    httpStatus: proofPassed ? 200 : 500,
    noStore: true,
    body: {
      ok: proofPassed,
      testMode: true,
      rfqMode: requestedMode,
      secretsRedacted: true,
      productionEmailBypassed: true,
      storage: sanitizeStorageInfo(storage),
      idempotencyKey: testIdempotencyKey,
      quoteId: persisted?.quoteId ?? null,
      createdAt: persisted?.createdAt ?? null,
      payloadHash: persisted?.payloadHash ?? null,
      providerStatus: persisted?.status ?? null,
      providerMessageId: persisted?.emailDelivery?.messageId ?? null,
      providerAccepted: Boolean(persisted?.emailDelivery?.delivered),
      initialHttpStatus: initialRes.httpStatus,
      initialCode: initialRes.body.code,
      replayHttpStatus: replayRes.httpStatus,
      replayCode: replayRes.body.code,
      replayReturnedOriginalReference: replayRes.body.quoteId === initialRes.body.quoteId,
      replayReturnedOriginalStatus: replayRes.body.status === initialRes.body.status,
      conflictHttpStatus: conflictRes.httpStatus,
      conflictCode: conflictRes.body.code,
      conflictError:
        typeof conflictRes.body.error === 'string'
          ? redactRuntimeSecrets(conflictRes.body.error)
          : null,
      storedRecordCount: matchingEntries.length,
      providerSendCount: isolatedSendLog.length,
    },
  };
}

export function processTestEvidenceReset(params: {
  authorizationHeader: string | string[] | undefined;
}): ProtectedResult {
  if (!isRfqTestModeEnabled()) {
    return { httpStatus: 404, body: { error: 'Not found.' } };
  }
  const auth = isAuthorizedTestAdminHeader(params.authorizationHeader);
  if (!auth.ok) {
    return { httpStatus: auth.status, body: { error: auth.error } };
  }
  clearTestCapturedEmails();
  return {
    httpStatus: 200,
    noStore: true,
    body: { ok: true, clearedTestCaptures: true },
  };
}
