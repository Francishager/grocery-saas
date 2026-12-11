import prisma from '../db.js';

// In-memory fixed-window limiter (default). Set RATE_LIMIT_STORE=db to share
// counters across replicas via the rate_limit_buckets table; store failures
// fail open so a database hiccup never takes down login endpoints.
const useDbStore = () => String(process.env.RATE_LIMIT_STORE || 'memory').trim().toLowerCase() === 'db';

async function dbIncrement(key, windowMs) {
  const now = Date.now();
  const resetAt = new Date(now + windowMs).toISOString();
  const nowIso = new Date(now).toISOString();
  const rows = await prisma.$queryRaw`
    INSERT INTO rate_limit_buckets (bucket_key, reset_at, count)
    VALUES (${key}, ${resetAt}::timestamptz, 1)
    ON CONFLICT (bucket_key) DO UPDATE SET
      count = CASE WHEN rate_limit_buckets.reset_at <= ${nowIso}::timestamptz THEN 1 ELSE rate_limit_buckets.count + 1 END,
      reset_at = CASE WHEN rate_limit_buckets.reset_at <= ${nowIso}::timestamptz THEN ${resetAt}::timestamptz ELSE rate_limit_buckets.reset_at END
    RETURNING count, reset_at`;
  return rows[0] || { count: 1, reset_at: resetAt };
}

async function dbRead(key) {
  const rows = await prisma.$queryRaw`SELECT count, reset_at FROM rate_limit_buckets WHERE bucket_key = ${key} LIMIT 1`;
  return rows[0] || null;
}

function tooMany(res, policyName, resetAt) {
  res.set('Retry-After', String(Math.max(1, Math.ceil((new Date(resetAt).getTime() - Date.now()) / 1000))));
  res.set('X-RateLimit-Policy', policyName);
  return res.status(429).json({ error: 'Too many attempts. Please wait and try again.', code: 'RATE_LIMITED', policy: policyName });
}

function createDbLimiter({ windowMs, max, keyGenerator, countStatusCodes, policyName }) {
  const countedStatuses = Array.isArray(countStatusCodes) ? new Set(countStatusCodes) : null;
  return async (req, res, next) => {
    const key = `${policyName}:${String(keyGenerator(req) || 'unknown').slice(0, 300)}`.slice(0, 400);
    try {
      if (countedStatuses) {
        const row = await dbRead(key);
        const alive = row && new Date(row.reset_at).getTime() > Date.now();
        const count = alive ? Number(row.count) : 0;
        const resetAt = alive ? row.reset_at : new Date(Date.now() + windowMs).toISOString();
        if (count >= max) return tooMany(res, policyName, resetAt);
        res.once('finish', () => {
          if (countedStatuses.has(res.statusCode)) dbIncrement(key, windowMs).catch(() => {});
        });
        return next();
      }
      const row = await dbIncrement(key, windowMs);
      if (Number(row.count) > max) return tooMany(res, policyName, row.reset_at);
      return next();
    } catch (error) {
      console.error('Rate limit store unavailable; allowing request:', error?.message || error);
      return next();
    }
  };
}

export function createRateLimiter({ windowMs, max, keyGenerator = (req) => req.headers?.['cf-connecting-ip'] || req.ip || req.socket?.remoteAddress || 'unknown', countStatusCodes = null, policyName = 'default' }) {
  if (useDbStore()) {
    return createDbLimiter({ windowMs, max, keyGenerator, countStatusCodes, policyName });
  }

  const buckets = new Map();
  let requestsSinceCleanup = 0;
  const countedStatuses = Array.isArray(countStatusCodes) ? new Set(countStatusCodes) : null;

  return (req, res, next) => {
    const now = Date.now();
    const key = String(keyGenerator(req) || 'unknown').slice(0, 300);
    let bucket = buckets.get(key);

    if (!bucket || bucket.resetAt <= now) {
      if (!bucket && buckets.size >= 20000) {
        for (const [bucketKey, value] of buckets) {
          if (value.resetAt <= now) buckets.delete(bucketKey);
          if (buckets.size < 20000) break;
        }
        if (buckets.size >= 20000) buckets.delete(buckets.keys().next().value);
      }
      bucket = { count: 0, pending: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    if (countedStatuses) {
      if (bucket.count + bucket.pending >= max) {
        res.set('Retry-After', String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))));
        res.set('X-RateLimit-Policy', policyName);
        return res.status(429).json({ error: 'Too many failed attempts. Please wait and try again.', code: 'RATE_LIMITED', policy: policyName });
      }
      bucket.pending += 1;
      res.once('finish', () => {
        bucket.pending = Math.max(0, bucket.pending - 1);
        if (countedStatuses.has(res.statusCode) && bucket.resetAt > Date.now()) bucket.count += 1;
      });
    } else {
      bucket.count += 1;
    }

    requestsSinceCleanup += 1;
    if (requestsSinceCleanup >= 500 || buckets.size > 10000) {
      requestsSinceCleanup = 0;
      for (const [bucketKey, value] of buckets) {
        if (value.resetAt <= now) buckets.delete(bucketKey);
      }
    }

    if (!countedStatuses && bucket.count > max) {
      res.set('Retry-After', String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))));
      res.set('X-RateLimit-Policy', policyName);
      return res.status(429).json({ error: 'Too many attempts. Please wait and try again.', code: 'RATE_LIMITED', policy: policyName });
    }

    next();
  };
}
