import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export type RfqRecordStatus =
  | 'pending_delivery'
  | 'delivered'
  | 'delivery_failed'
  | 'configuration_error';

export interface PersistedEmailDeliveryMeta {
  configured: boolean;
  attempted: boolean;
  delivered: boolean;
  provider?: 'smtp' | 'resend' | 'test-capture';
  recipientMasked?: string;
  messageId?: string;
  sentAt?: string;
  error?: string;
  missingConfig?: string[];
}

export interface PersistedRfqEntry {
  quoteId: string;
  idempotencyKey: string;
  payloadHash: string;
  storefrontId: string;
  storefrontCode: string;
  brand: string;
  status: RfqRecordStatus;
  createdAt: string;
  persistedAt: string;
  updatedAt: string;
  emailDelivery: PersistedEmailDeliveryMeta;
  payload: Record<string, unknown>;
}

export interface StorageBackendInfo {
  backend: 'vercel-kv' | 'upstash-redis' | 'local-json' | 'none';
  durable: boolean;
  configuredForServerless: boolean;
  missingConfig: string[];
}

export class IdempotencyLockTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IdempotencyLockTimeoutError';
  }
}

export class StorageUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageUnavailableError';
  }
}

const DEFAULT_TTL_SECONDS = 60 * 60 * 24 * 90; // 90 days
const LOCK_TTL_SECONDS = 20;
const LOCK_WAIT_TIMEOUT_MS = 5000;

const memoryLocks = new Map<string, Promise<void>>();
let localFileWriteChain: Promise<void> = Promise.resolve();

function isTestModeActive(): boolean {
  if (process.env.VERCEL_ENV === 'production') return false;
  return process.env.NODE_ENV === 'test' || process.env.RFQ_TEST_MODE === 'true';
}

function getRedisRestConfig(): {
  url: string;
  token: string;
  backend: 'vercel-kv' | 'upstash-redis';
} | null {
  const kvUrl = process.env.KV_REST_API_URL?.trim();
  const kvToken = process.env.KV_REST_API_TOKEN?.trim();
  if (kvUrl && kvToken) {
    return { url: kvUrl.replace(/\/+$/, ''), token: kvToken, backend: 'vercel-kv' };
  }

  const upstashUrl = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (upstashUrl && upstashToken) {
    return { url: upstashUrl.replace(/\/+$/, ''), token: upstashToken, backend: 'upstash-redis' };
  }

  return null;
}

export function getStorageBackendInfo(): StorageBackendInfo {
  const redis = getRedisRestConfig();
  if (redis) {
    return {
      backend: redis.backend,
      durable: true,
      configuredForServerless: true,
      missingConfig: [],
    };
  }

  const isVercel = process.env.VERCEL === '1';
  if (isVercel || process.env.RFQ_REQUIRE_DURABLE_STORAGE === 'true') {
    const missingConfig: string[] = [];
    const hasAnyUrl = Boolean(
      process.env.UPSTASH_REDIS_REST_URL?.trim() || process.env.KV_REST_API_URL?.trim()
    );
    const hasAnyToken = Boolean(
      process.env.UPSTASH_REDIS_REST_TOKEN?.trim() || process.env.KV_REST_API_TOKEN?.trim()
    );
    if (!hasAnyUrl) {
      missingConfig.push('UPSTASH_REDIS_REST_URL (or KV_REST_API_URL)');
    }
    if (!hasAnyToken) {
      missingConfig.push('UPSTASH_REDIS_REST_TOKEN (or KV_REST_API_TOKEN)');
    }
    return {
      backend: 'none',
      durable: false,
      configuredForServerless: false,
      missingConfig,
    };
  }

  return {
    backend: 'local-json',
    durable: true,
    configuredForServerless: false,
    missingConfig: [],
  };
}

function getLocalStorePath(): string {
  const defaultPath = path.resolve(process.cwd(), 'data', 'rfq-submissions.json');
  const testOverride = process.env.RFQ_TEST_LOCAL_STORE_PATH?.trim();
  if (testOverride && isTestModeActive()) {
    const resolved = path.resolve(testOverride);
    const allowedDataDir = path.resolve(process.cwd(), 'data') + path.sep;
    const allowedTmpDir = path.resolve(os.tmpdir()) + path.sep;
    if (resolved.startsWith(allowedDataDir) || resolved.startsWith(allowedTmpDir)) {
      return resolved;
    }
    throw new Error('RFQ_TEST_LOCAL_STORE_PATH must be inside data/ or os.tmpdir().');
  }
  return defaultPath;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

export function computeCanonicalPayloadHash(canonicalPayload: Record<string, unknown>): string {
  return crypto.createHash('sha256').update(stableStringify(canonicalPayload)).digest('hex');
}

function idempDigest(idempotencyKey: string): string {
  return crypto.createHash('sha256').update(idempotencyKey).digest('hex');
}

async function execRedisCommand<T = unknown>(command: Array<string | number>): Promise<T> {
  const cfg = getRedisRestConfig();
  if (!cfg) {
    throw new StorageUnavailableError('Redis REST store is not configured.');
  }
  let res: Response;
  try {
    res = await fetch(cfg.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(5000),
    });
  } catch (err) {
    const reason = err instanceof Error ? err.name : 'NetworkError';
    throw new StorageUnavailableError(`Idempotency store request failed (${reason}).`);
  }
  if (!res.ok) {
    throw new StorageUnavailableError(`Idempotency store returned HTTP ${res.status}.`);
  }
  let json: { result?: T; error?: string };
  try {
    json = (await res.json()) as { result?: T; error?: string };
  } catch {
    throw new StorageUnavailableError('Idempotency store returned invalid JSON.');
  }
  if (json.error) {
    throw new StorageUnavailableError(`Idempotency store error: ${json.error}`);
  }
  return json.result as T;
}

async function readLocalEntries(): Promise<PersistedRfqEntry[]> {
  const filePath = getLocalStorePath();
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PersistedRfqEntry[]) : [];
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code === 'ENOENT') {
      return [];
    }
    throw err;
  }
}

async function writeLocalEntriesAtomic(entries: PersistedRfqEntry[]): Promise<void> {
  const filePath = getLocalStorePath();
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.${crypto.randomUUID()}.tmp`);
  await fs.writeFile(tmpPath, JSON.stringify(entries, null, 2), {
    encoding: 'utf-8',
    mode: 0o600,
  });
  await fs.rename(tmpPath, filePath);
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withIdempotencyLock<T>(
  idempotencyKey: string,
  fn: () => Promise<T>
): Promise<T> {
  const digest = idempDigest(idempotencyKey);
  const previous = memoryLocks.get(digest) ?? Promise.resolve();
  let releaseMemory!: () => void;
  const current = new Promise<void>((resolve) => {
    releaseMemory = resolve;
  });
  memoryLocks.set(digest, current);
  await previous;

  const redis = getRedisRestConfig();
  const lockKey = `rfq:lock:${digest}`;
  const lockOwnerToken = crypto.randomUUID();
  let acquiredRedisLock = false;

  try {
    if (redis) {
      const deadline = Date.now() + LOCK_WAIT_TIMEOUT_MS;
      while (Date.now() <= deadline) {
        const lockRes = await execRedisCommand<string | null>([
          'SET',
          lockKey,
          lockOwnerToken,
          'NX',
          'EX',
          LOCK_TTL_SECONDS,
        ]);
        if (lockRes === 'OK') {
          acquiredRedisLock = true;
          break;
        }
        await sleepMs(100 + crypto.randomInt(0, 120));
      }
      if (!acquiredRedisLock) {
        throw new IdempotencyLockTimeoutError(
          'An identical RFQ submission is already in progress. Please retry in a moment.'
        );
      }
    }
    return await fn();
  } finally {
    if (redis && acquiredRedisLock) {
      const currentOwner = await execRedisCommand<string | null>(['GET', lockKey]).catch(() => null);
      if (currentOwner === lockOwnerToken) {
        await execRedisCommand(['DEL', lockKey]).catch(() => undefined);
      }
    }
    releaseMemory();
    if (memoryLocks.get(digest) === current) {
      memoryLocks.delete(digest);
    }
  }
}

export async function findRfqByIdempotencyKey(
  idempotencyKey: string
): Promise<PersistedRfqEntry | null> {
  const info = getStorageBackendInfo();
  if (info.backend === 'none') {
    return null;
  }

  if (info.backend === 'vercel-kv' || info.backend === 'upstash-redis') {
    const raw = await execRedisCommand<string | null>([
      'GET',
      `rfq:idemp:${idempDigest(idempotencyKey)}`,
    ]);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as PersistedRfqEntry;
    } catch {
      return null;
    }
  }

  const entries = await readLocalEntries();
  return entries.find((e) => e.idempotencyKey === idempotencyKey) ?? null;
}

export async function findRfqByQuoteId(quoteId: string): Promise<PersistedRfqEntry | null> {
  const info = getStorageBackendInfo();
  if (info.backend === 'none') {
    return null;
  }

  if (info.backend === 'vercel-kv' || info.backend === 'upstash-redis') {
    const raw = await execRedisCommand<string | null>([`GET`, `rfq:quote:${quoteId}`]);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as PersistedRfqEntry;
    } catch {
      return null;
    }
  }

  const entries = await readLocalEntries();
  return entries.find((e) => e.quoteId === quoteId) ?? null;
}

export async function generateUniqueQuoteId(storefrontCode: string): Promise<string> {
  const info = getStorageBackendInfo();
  const usedIds = new Set<string>();

  if (info.backend === 'local-json') {
    const existing = await readLocalEntries().catch(() => []);
    for (const item of existing) {
      usedIds.add(item.quoteId);
    }
  }

  for (let attempt = 0; attempt < 20; attempt++) {
    const digits = String(crypto.randomInt(100000, 1000000));
    const candidate = `RFQ-${storefrontCode}-${digits}`;
    if (usedIds.has(candidate)) {
      continue;
    }
    if (info.backend === 'vercel-kv' || info.backend === 'upstash-redis') {
      const exists = await execRedisCommand<string | null>([
        'GET',
        `rfq:quote:${candidate}`,
      ]).catch(() => null);
      if (exists) continue;
    }
    return candidate;
  }

  return `RFQ-${storefrontCode}-${Date.now().toString().slice(-6)}`;
}

export async function saveRfqEntry(entry: PersistedRfqEntry): Promise<boolean> {
  const info = getStorageBackendInfo();
  if (info.backend === 'none') {
    return false;
  }

  if (info.backend === 'vercel-kv' || info.backend === 'upstash-redis') {
    const serialized = JSON.stringify(entry);
    await execRedisCommand([
      'SET',
      `rfq:idemp:${idempDigest(entry.idempotencyKey)}`,
      serialized,
      'EX',
      DEFAULT_TTL_SECONDS,
    ]);
    await execRedisCommand([
      'SET',
      `rfq:quote:${entry.quoteId}`,
      serialized,
      'EX',
      DEFAULT_TTL_SECONDS,
    ]);
    await execRedisCommand(['LREM', 'rfq:recent_ids', 0, entry.quoteId]).catch(() => undefined);
    await execRedisCommand(['LPUSH', 'rfq:recent_ids', entry.quoteId]).catch(() => undefined);
    await execRedisCommand(['LTRIM', 'rfq:recent_ids', 0, 199]).catch(() => undefined);
    return true;
  }

  const op = localFileWriteChain.then(async () => {
    const entries = await readLocalEntries();
    const idx = entries.findIndex((e) => e.idempotencyKey === entry.idempotencyKey);
    if (idx >= 0) {
      entries[idx] = entry;
    } else {
      entries.unshift(entry);
    }
    await writeLocalEntriesAtomic(entries);
  });
  localFileWriteChain = op.catch(() => undefined);
  await op;
  return true;
}

export async function readAllRfqEntries(): Promise<PersistedRfqEntry[]> {
  const info = getStorageBackendInfo();
  if (info.backend === 'none') {
    return [];
  }

  if (info.backend === 'vercel-kv' || info.backend === 'upstash-redis') {
    const ids = await execRedisCommand<string[]>(['LRANGE', 'rfq:recent_ids', 0, 199]).catch(
      () => []
    );
    if (!Array.isArray(ids) || ids.length === 0) {
      return [];
    }
    const uniqueIds = Array.from(new Set(ids));
    const results: PersistedRfqEntry[] = [];
    for (const id of uniqueIds) {
      const record = await findRfqByQuoteId(id).catch(() => null);
      if (record) results.push(record);
    }
    return results;
  }

  return readLocalEntries();
}
