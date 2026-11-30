const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const request = require('supertest');
const app = require('../src/app');
const auth = require('../src/middleware/auth');
const { User, Journey, FinalFilm, MediaAsset } = require('../src/models');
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

test('admin final-film media projection retains format for private URL signing', async () => {
  const keys = ['MONGODB_URI', 'NODE_ENV', 'JWT_SECRET', 'CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'];
  const previousEnvironment = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const previousReadyState = mongoose.connection.readyState;
  const previousMethods = {
    userFindById: User.findById,
    journeyFindOne: Journey.findOne,
    finalFilmFindOne: FinalFilm.findOne,
    mediaFind: MediaAsset.find
  };
  const adminId = '000000000000000000000001';
  const journeyId = '000000000000000000000002';

  try {
    process.env.MONGODB_URI = 'mongodb://media-projection.test/private-media';
    process.env.NODE_ENV = 'test';
    process.env.JWT_SECRET = 'synthetic-media-projection-jwt-secret';
    process.env.CLOUDINARY_CLOUD_NAME = 'synthetic-cloud';
    process.env.CLOUDINARY_API_KEY = 'synthetic-api-key';
    process.env.CLOUDINARY_API_SECRET = 'synthetic-api-secret-that-is-not-a-real-credential';
    mongoose.connection.readyState = 1;

    User.findById = () => ({ select: () => ({ lean: async () => ({ isActive: true, authVersion: 0 }) }) });
    Journey.findOne = async () => ({ _id: journeyId, admin: adminId });
    FinalFilm.findOne = async () => null;
    MediaAsset.find = () => {
      let projection = '';
      const query = {
        sort() { return this; },
        select(fields) { projection = fields; return this; },
        populate() { return this; },
        then(resolve, reject) {
          const asset = {
            _id: '000000000000000000000003',
            cloudinaryPublicId: 'synthetic/private-image',
            resourceType: 'image',
            ...(projection.split(/\s+/).includes('format') ? { format: 'png' } : {})
          };
          return Promise.resolve([asset]).then(resolve, reject);
        }
      };
      return query;
    };

    const token = jwt.sign({ id: adminId, role: 'admin', authVersion: 0 }, auth.getJwtSecret(), { expiresIn: '1m' });
    const response = await request(app)
      .get(`/api/admin/final-film/${journeyId}`)
      .set('Authorization', `Bearer ${token}`);

    assert.equal(response.status, 200);
    assert.equal(response.body.approvedMedia.length, 1);
    assert.equal(new URL(response.body.approvedMedia[0].secureUrl).searchParams.get('format'), 'png');
  } finally {
    User.findById = previousMethods.userFindById;
    Journey.findOne = previousMethods.journeyFindOne;
    FinalFilm.findOne = previousMethods.finalFilmFindOne;
    MediaAsset.find = previousMethods.mediaFind;
    mongoose.connection.readyState = previousReadyState;
    for (const key of keys) {
      if (previousEnvironment[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnvironment[key];
    }
  }
});
