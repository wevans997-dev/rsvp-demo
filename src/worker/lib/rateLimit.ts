import { sha256Hex } from "./crypto";

export interface RateResult {
  ok: boolean;
  retryAfterSeconds: number;
}

/**
 * Fixed-window counter in D1. Counts this call, then reports whether the caller is
 * still within the limit. Keys are hashed so phone numbers are never stored here.
 */
export async function hit(
  db: D1Database,
  key: string,
  [limit, windowSeconds]: readonly [number, number],
  now = Date.now(),
): Promise<RateResult> {
  const hashed = await sha256Hex(key);
  const cutoff = now - windowSeconds * 1000;
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (key, window_start, count) VALUES (?1, ?2, 1)
       ON CONFLICT (key) DO UPDATE SET
         count = CASE WHEN window_start <= ?3 THEN 1 ELSE count + 1 END,
         window_start = CASE WHEN window_start <= ?3 THEN ?2 ELSE window_start END
       RETURNING count, window_start`,
    )
    .bind(hashed, now, cutoff)
    .first<{ count: number; window_start: number }>();
  const count = row?.count ?? 1;
  const windowStart = row?.window_start ?? now;
  return {
    ok: count <= limit,
    retryAfterSeconds: Math.max(1, Math.ceil((windowStart + windowSeconds * 1000 - now) / 1000)),
  };
}

export async function clear(db: D1Database, key: string): Promise<void> {
  await db
    .prepare("DELETE FROM rate_limits WHERE key = ?1")
    .bind(await sha256Hex(key))
    .run();
}
