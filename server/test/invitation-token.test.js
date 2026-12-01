const test = require('node:test');
const assert = require('node:assert/strict');
const { encryptInvitationToken, decryptInvitationToken } = require('../src/invitation-token');

test('invitation tokens are encrypted at rest and decrypt only with the configured server key', () => {
  const previousKey = process.env.INVITATION_TOKEN_ENCRYPTION_KEY;
  delete process.env.INVITATION_TOKEN_ENCRYPTION_KEY;
  const token = 'a'.repeat(43);
  const ciphertext = encryptInvitationToken(token);

  assert.match(ciphertext, /^v1:/);
  assert.notEqual(ciphertext, token);
  assert.equal(decryptInvitationToken(ciphertext), token);
  if (previousKey === undefined) delete process.env.INVITATION_TOKEN_ENCRYPTION_KEY;
  else process.env.INVITATION_TOKEN_ENCRYPTION_KEY = previousKey;
});

test('a dedicated invitation key encrypts new tokens without breaking legacy v1 decryption', () => {
  const previousKey = process.env.INVITATION_TOKEN_ENCRYPTION_KEY;
  const legacyToken = 'c'.repeat(43);
  let legacyCiphertext;
  try {
    delete process.env.INVITATION_TOKEN_ENCRYPTION_KEY;
    legacyCiphertext = encryptInvitationToken(legacyToken);
    process.env.INVITATION_TOKEN_ENCRYPTION_KEY = 'd'.repeat(32);
    const token = 'e'.repeat(43);
    const ciphertext = encryptInvitationToken(token);

    assert.match(ciphertext, /^v2:/);
    assert.equal(decryptInvitationToken(ciphertext), token);
    assert.equal(decryptInvitationToken(legacyCiphertext), legacyToken);
    assert.throws(() => {
      process.env.INVITATION_TOKEN_ENCRYPTION_KEY = 'f'.repeat(32);
      decryptInvitationToken(ciphertext);
    });
  } finally {
    if (previousKey === undefined) delete process.env.INVITATION_TOKEN_ENCRYPTION_KEY;
    else process.env.INVITATION_TOKEN_ENCRYPTION_KEY = previousKey;
  }
});

test('tampered invitation token ciphertext is rejected', () => {
  const ciphertext = encryptInvitationToken('b'.repeat(43));
  const [version, iv, tag, encrypted] = ciphertext.split(':');
  const replacement = `${version}:${iv}:${tag}:${`${encrypted[0] === '0' ? '1' : '0'}${encrypted.slice(1)}`}`;

  assert.throws(() => decryptInvitationToken(replacement));
  assert.throws(() => decryptInvitationToken('not-a-ciphertext'));
});
