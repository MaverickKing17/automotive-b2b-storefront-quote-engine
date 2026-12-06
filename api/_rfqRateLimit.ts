import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
}

interface MemoryBucket {
  count: number;
  resetAtMs: number;
}

const memoryBuckets = new Map<string, MemoryBucket>();

function getRedisRestConfig(): { url: string; token: string } | null {
  const kvUrl = process.env.KV_REST_API_URL?.trim();
  const kvToken = process.env.KV_REST_API_TOKEN?.trim();
  if (kvUrl && kvToken) {
    return { url: kvUrl.replace(/\/+$/, ''), token: kvToken };
  }
  const upstashUrl = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (upstashUrl && upstashToken) {
    return { url: upstashUrl.replace(/\/+$/, ''), token: upstashToken };
  }
  return null;
}

export function extractClientIp(req: IncomingMessage): string {
  const xff = req.headers['x-forwarded-for'];
  const rawXff = Array.isArray(xff) ? xff[0] : xff;
  if (typeof rawXff === 'string' && rawXff.trim()) {
    const firstHop = rawXff.split(',')[0]?.trim();
    if (firstHop) return firstHop;
  }
  const realIp = req.headers['x-real-ip'];
  const rawReal = Array.isArray(realIp) ? realIp[0] : realIp;
  if (typeof rawReal === 'string' && rawReal.trim()) {
    return rawReal.trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function getRateLimitConfig(overrides?: {
  limit?: number;
  windowSeconds?: number;
  bypassTestMode?: boolean;
}): {
  enabled: boolean;
  limit: number;
  windowSeconds: number;
} {
  const isProd = process.env.VERCEL_ENV === 'production';
  const isExplicitTestMode =
    !isProd && (process.env.NODE_ENV === 'test' || process.env.RFQ_TEST_MODE === 'true');

  if (isExplicitTestMode && !overrides?.bypassTestMode && !process.env.RFQ_RATE_LIMIT_MAX) {
    return { enabled: false, limit: 1000, windowSeconds: 600 };
  }

  const envMax = Number(process.env.RFQ_RATE_LIMIT_MAX || '');
  const envWindow = Number(process.env.RFQ_RATE_LIMIT_WINDOW_SEC || '');
  const defaultLimit = isProd || process.env.RFQ_ENABLE_RATE_LIMIT === 'true' ? 12 : 60;
  const limit =
    overrides?.limit ?? (Number.isFinite(envMax) && envMax > 0 ? Math.floor(envMax) : defaultLimit);
  const windowSeconds =
    overrides?.windowSeconds ??
    (Number.isFinite(envWindow) && envWindow >= 10 ? Math.floor(envWindow) : 600);

  return { enabled: true, limit, windowSeconds };
}

export function resetMemoryRateLimits(): void {
  memoryBuckets.clear();
}

export async function checkRfqRateLimit(
  clientKeyOrReq: string | IncomingMessage,
  overrides?: { limit?: number; windowSeconds?: number; bypassTestMode?: boolean }
): Promise<RateLimitResult> {
  const cfg = getRateLimitConfig(overrides);
  if (!cfg.enabled) {
    return {
      allowed: true,
      limit: cfg.limit,
      remaining: cfg.limit,
      retryAfterSeconds: 0,
    };
  }

  const rawIp =
    typeof clientKeyOrReq === 'string' ? clientKeyOrReq : extractClientIp(clientKeyOrReq);
  const keyDigest = crypto.createHash('sha256').update(rawIp).digest('hex').slice(0, 24);
  const windowSlot = Math.floor(Date.now() / (cfg.windowSeconds * 1000));
  const bucketKey = `rfq:rl:${keyDigest}:${windowSlot}`;

  const redis = getRedisRestConfig();
  if (redis && !overrides?.limit) {
    try {
      const incrRes = await fetch(redis.url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${redis.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(['INCR', bucketKey]),
        signal: AbortSignal.timeout(2500),
      });
      if (incrRes.ok) {
        const json = (await incrRes.json()) as { result?: number };
        const count = typeof json.result === 'number' ? json.result : 1;
        if (count === 1) {
          await fetch(redis.url, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${redis.token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(['EXPIRE', bucketKey, cfg.windowSeconds]),
            signal: AbortSignal.timeout(2500),
          }).catch(() => undefined);
        }
        const elapsedInSlot = Math.floor((Date.now() % (cfg.windowSeconds * 1000)) / 1000);
        const retryAfter = Math.max(1, cfg.windowSeconds - elapsedInSlot);
        return {
          allowed: count <= cfg.limit,
          limit: cfg.limit,
          remaining: Math.max(0, cfg.limit - count),
          retryAfterSeconds: count <= cfg.limit ? 0 : retryAfter,
        };
      }
    } catch {
      // Fail over to in-memory bucket if transient Redis limiter issue occurs
    }
  }

  const now = Date.now();
  // Prune expired buckets opportunistically
  if (memoryBuckets.size > 500) {
    for (const [k, v] of memoryBuckets.entries()) {
      if (v.resetAtMs <= now) {
        memoryBuckets.delete(k);
      }
    }
  }

  const existing = memoryBuckets.get(bucketKey);
  const windowMs = cfg.windowSeconds * 1000;
  const resetAtMs = (windowSlot + 1) * windowMs;
  const count = existing && existing.resetAtMs > now ? existing.count + 1 : 1;
  memoryBuckets.set(bucketKey, { count, resetAtMs });

  const retryAfterSeconds = Math.max(1, Math.ceil((resetAtMs - now) / 1000));
  return {
    allowed: count <= cfg.limit,
    limit: cfg.limit,
    remaining: Math.max(0, cfg.limit - count),
    retryAfterSeconds: count <= cfg.limit ? 0 : retryAfterSeconds,
  };
}
