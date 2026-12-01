const crypto = require('crypto');
const { getJwtSecret } = require('./middleware/auth');

function getEncryptionKey(version) {
  const secret = version === 'v2'
    ? process.env.INVITATION_TOKEN_ENCRYPTION_KEY
    : getJwtSecret();
  if (!secret) throw new Error('INVITATION_TOKEN_ENCRYPTION_KEY is required to decrypt this invitation');
  if (version === 'v2' && secret.length < 32) {
    throw new Error('INVITATION_TOKEN_ENCRYPTION_KEY must be at least 32 characters');
  }
  return crypto.createHash('sha256')
    .update(`private-journey-invitation-token:${version}:`)
    .update(secret)
    .digest();
}

function encryptInvitationToken(token) {
  const version = process.env.INVITATION_TOKEN_ENCRYPTION_KEY ? 'v2' : 'v1';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(version), iv);
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return `${version}:${iv.toString('hex')}:${cipher.getAuthTag().toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptInvitationToken(ciphertext) {
  const [version, ivHex, tagHex, encryptedHex] = String(ciphertext || '').split(':');
  if (!['v1', 'v2'].includes(version) || !ivHex || !tagHex || !encryptedHex) {
    throw new Error('Stored invitation token is invalid');
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', getEncryptionKey(version), Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([
    decipher.update(Buffer.from(encryptedHex, 'hex')),
    decipher.final()
  ]).toString('utf8');
}

module.exports = { encryptInvitationToken, decryptInvitationToken };
