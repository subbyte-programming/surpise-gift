const test = require('node:test');
const assert = require('node:assert/strict');
const { createPrivateMediaUrl, getPrivateMediaTtl } = require('../src/media-delivery');

const configKeys = ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET', 'PRIVATE_MEDIA_URL_TTL_SECONDS'];

test('private authenticated media URLs use the Cloudinary SDK expiry parameter', () => {
  const previous = Object.fromEntries(configKeys.map(key => [key, process.env[key]]));
  try {
    process.env.CLOUDINARY_CLOUD_NAME = 'synthetic-cloud';
    process.env.CLOUDINARY_API_KEY = 'synthetic-api-key';
    process.env.CLOUDINARY_API_SECRET = 'synthetic-api-secret-that-is-not-a-real-credential';
    delete process.env.PRIVATE_MEDIA_URL_TTL_SECONDS;
    const now = Math.floor(Date.now() / 1000);
    const delivery = createPrivateMediaUrl({
      cloudinaryPublicId: 'synthetic/gift-image',
      resourceType: 'image',
      format: 'png'
    });
    const url = new URL(delivery.url);
    assert.equal(url.hostname, 'api.cloudinary.com');
    assert.equal(url.pathname, '/v1_1/synthetic-cloud/image/download');
    assert.equal(url.searchParams.get('type'), 'authenticated');
    assert.equal(url.searchParams.get('format'), 'png');
    assert.ok(url.searchParams.get('signature'));
    assert.ok(delivery.expiresAt >= now + 1800 && delivery.expiresAt <= now + 1801);
    assert.equal(Number(url.searchParams.get('expires_at')), delivery.expiresAt);
    assert.equal(getPrivateMediaTtl(), 1800);
  } finally {
    for (const key of configKeys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});

test('private media fails closed when credentials or a safe expiry are missing', () => {
  const previous = Object.fromEntries(configKeys.map(key => [key, process.env[key]]));
  try {
    process.env.CLOUDINARY_CLOUD_NAME = 'synthetic-cloud';
    process.env.CLOUDINARY_API_KEY = 'synthetic-api-key';
    process.env.CLOUDINARY_API_SECRET = 'synthetic-api-secret-that-is-not-a-real-credential';
    process.env.PRIVATE_MEDIA_URL_TTL_SECONDS = '30';
    assert.throws(() => createPrivateMediaUrl({
      cloudinaryPublicId: 'synthetic/gift-image',
      resourceType: 'image',
      format: 'png'
    }), { code: 'PRIVATE_MEDIA_CONFIGURATION' });

    delete process.env.CLOUDINARY_API_SECRET;
    process.env.PRIVATE_MEDIA_URL_TTL_SECONDS = '1800';
    assert.throws(() => createPrivateMediaUrl({
      cloudinaryPublicId: 'synthetic/gift-image',
      resourceType: 'image',
      format: 'png'
    }), { code: 'PRIVATE_MEDIA_CONFIGURATION' });
  } finally {
    for (const key of configKeys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});
