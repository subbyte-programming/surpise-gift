const DEFAULT_EXCEPTION_TTL_MS = 24 * 60 * 60 * 1000;

function getExceptionExpiry(invitationExpiresAt, unlockedAt = new Date()) {
  const unlocked = new Date(unlockedAt);
  if (!invitationExpiresAt) return new Date(unlocked.getTime() + DEFAULT_EXCEPTION_TTL_MS);
  return new Date(invitationExpiresAt);
}

function isExceptionValid(exception, now = new Date()) {
  return Boolean(exception?.expiresAt && new Date(exception.expiresAt) > now);
}

module.exports = { DEFAULT_EXCEPTION_TTL_MS, getExceptionExpiry, isExceptionValid };
