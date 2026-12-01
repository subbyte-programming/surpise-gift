const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_EXCEPTION_TTL_MS, getExceptionExpiry, isExceptionValid } = require('../src/chapter-unlock-exception');

test('chapter QR exceptions inherit invitation expiry or get a 24-hour default', () => {
  const unlockedAt = new Date('2026-12-01T12:00:00.000Z');
  const inviteExpiresAt = new Date('2026-12-08T12:00:00.000Z');

  assert.equal(getExceptionExpiry(inviteExpiresAt, unlockedAt).toISOString(), inviteExpiresAt.toISOString());
  assert.equal(getExceptionExpiry(null, unlockedAt).getTime(), unlockedAt.getTime() + DEFAULT_EXCEPTION_TTL_MS);
});

test('chapter QR exceptions expire at the exact boundary', () => {
  const now = new Date('2026-12-01T12:00:00.000Z');

  assert.equal(isExceptionValid({ expiresAt: new Date(now.getTime() + 1) }, now), true);
  assert.equal(isExceptionValid({ expiresAt: now }, now), false);
  assert.equal(isExceptionValid({}, now), false);
});
