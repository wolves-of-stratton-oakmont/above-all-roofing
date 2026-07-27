/**
 * Access control for the private control panel at /ops/<key>.
 *
 * The secret IS the URL. `SITE_OPS_KEY` never appears in the repository — it is
 * an environment variable only — so the path cannot be discovered by reading the
 * source, and a 128-bit random key cannot be discovered by guessing.
 *
 * Generate one with:
 *   openssl rand -hex 24
 *
 * FAIL CLOSED: with no key set, or a key short enough to be brute-forced, the
 * panel 404s for everyone. An accidentally-empty environment variable must never
 * turn into an open admin page.
 *
 * Every entry point re-checks the key independently — the page render AND the
 * save action. Server actions are ordinary HTTP endpoints that anyone can POST
 * to, so a page-level check alone would not protect the write path.
 */

import "server-only";
import { timingSafeEqual } from "node:crypto";

/** Shortest key we will accept. 24 hex chars ≈ 96 bits of entropy. */
const MIN_KEY_LENGTH = 24;

/**
 * True when `candidate` matches SITE_OPS_KEY. Compared in constant time so the
 * endpoint can't be used as an oracle to recover the key byte by byte.
 */
export function isValidOpsKey(candidate: string): boolean {
  const expected = process.env.SITE_OPS_KEY;

  if (!expected || expected.length < MIN_KEY_LENGTH) return false;

  const a = Buffer.from(candidate, "utf8");
  const b = Buffer.from(expected, "utf8");

  // timingSafeEqual throws on length mismatch, so the lengths are compared
  // first. This leaks the key's length, which is not a useful secret.
  if (a.length !== b.length) return false;

  return timingSafeEqual(a, b);
}

/** Whether a usable key is configured at all — used for the setup message. */
export function isOpsConfigured(): boolean {
  const expected = process.env.SITE_OPS_KEY;
  return Boolean(expected && expected.length >= MIN_KEY_LENGTH);
}
