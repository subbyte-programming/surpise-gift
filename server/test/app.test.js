const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const request = require('supertest');
const vercelApi = require('../../api');
const app = require('../src/app');
const auth = require('../src/middleware/auth');
const { Notification, QRInvitation, ChapterUnlockException } = require('../src/models');
const { getPasswordResetMailConfig } = require('../src/password-reset-mailer');

test('notification records remain backward compatible and accept structured destinations', async () => {
  const legacy = new Notification({ user: new mongoose.Types.ObjectId(), title: 'Older notification' });
  const structured = new Notification({
    user: new mongoose.Types.ObjectId(),
    title: 'A new chapter is unlocked',
    type: 'chapter_unlocked',
    relatedRecordId: new mongoose.Types.ObjectId(),
    relatedUser: new mongoose.Types.ObjectId(),
    journey: new mongoose.Types.ObjectId(),
    stage: new mongoose.Types.ObjectId(),
    destination: {
      path: '/recipient',
      section: 'journey-progress',
      query: { journeyId: 'a'.repeat(24), recordId: 'b'.repeat(24), stageId: 'c'.repeat(24) }
    }
  });
  const invalidDestination = new Notification({
    user: new mongoose.Types.ObjectId(),
    title: 'Unsafe destination',
    destination: { path: 'https://example.invalid' }
  });

  await legacy.validate();
  await structured.validate();
  await assert.rejects(
    invalidDestination.validate(),
    error => Boolean(error.errors['destination.path'])
  );
});

test('QR invitation defaults preserve old journey invitations and support chapter exception records', async () => {
  const legacyQr = new QRInvitation({
    journey: new mongoose.Types.ObjectId(),
    tokenHash: 'a'.repeat(64),
    verificationCodeHash: 'b'.repeat(64)
  });
  const chapterQr = new QRInvitation({
    journey: new mongoose.Types.ObjectId(),
    chapterId: new mongoose.Types.ObjectId(),
    level: 'chapter',
    bypassSequentialUnlock: true,
    tokenHash: 'c'.repeat(64),
    verificationCodeHash: 'd'.repeat(64)
  });
  const exception = new ChapterUnlockException({
    recipientId: new mongoose.Types.ObjectId(),
    journeyId: new mongoose.Types.ObjectId(),
    chapterId: new mongoose.Types.ObjectId(),
    invitationId: new mongoose.Types.ObjectId(),
    expiresAt: new Date(Date.now() + 60_000)
  });

  await legacyQr.validate();
  await chapterQr.validate();
  await exception.validate();
  assert.equal(legacyQr.level, 'journey');
  assert.equal(legacyQr.status, 'active');
  assert.equal(legacyQr.bypassSequentialUnlock, false);
  assert.equal(legacyQr.maxScans, null);
  assert.equal(chapterQr.level, 'chapter');
  assert.equal(exception.reason, 'special_qr');
});

test('admin QR workflow routes require an admin session', async () => {
  const requests = [
    request(app).get('/api/admin/invitations'),
    request(app).get('/api/admin/delivery-status'),
    request(app).get('/api/admin/audit/chapter-unlocks'),
    request(app).post('/api/admin/journeys/507f1f77bcf86cd799439011/invitations'),
    request(app).post('/api/admin/journeys/507f1f77bcf86cd799439011/chapters/507f1f77bcf86cd799439012/invitations'),
    request(app).delete('/api/admin/journeys/507f1f77bcf86cd799439011'),
    request(app).patch('/api/admin/invitations/507f1f77bcf86cd799439013/cancel'),
    request(app).post('/api/admin/invitations/507f1f77bcf86cd799439013/verification-code/reset'),
    request(app).post('/api/admin/journeys/publish-drafts')
  ];
  const responses = await Promise.all(requests);

  for (const response of responses) assert.equal(response.status, 401);
});

test('demo notifications include unread totals', { skip: Boolean(process.env.MONGODB_URI) }, async () => {
  const login = await request(app)
    .post('/api/auth/login')
    .set('X-Forwarded-For', '203.0.113.231')
    .send({ email: 'admin@example.com', password: 'admin123' });
  assert.equal(login.status, 200);

  const notifications = await request(app).get('/api/notifications').set('Cookie', login.headers['set-cookie']);
  assert.equal(notifications.status, 200);
  assert.deepEqual(notifications.body.notifications, []);
  assert.equal(notifications.body.unreadCount, 0);
});

test('local loopback origins and configured production origins are allowed', async () => {
  const local = await request(app)
    .options('/api/auth/login')
    .set('Origin', 'http://127.0.0.1:5175')
    .set('Access-Control-Request-Method', 'POST');
  assert.equal(local.status, 204);
  assert.equal(local.headers['access-control-allow-origin'], 'http://127.0.0.1:5175');

  const production = await request(app)
    .options('/api/auth/login')
    .set('Origin', 'https://surpise-gift-02.vercel.app')
    .set('Access-Control-Request-Method', 'POST');
  assert.equal(production.status, 204);
  assert.equal(production.headers['access-control-allow-origin'], 'https://surpise-gift-02.vercel.app');

  const cookieRequest = await request(app)
    .post('/api/notifications/not-an-id/read')
    .set('Origin', 'http://127.0.0.1:5175')
    .set('Cookie', 'sj_session=test');
  assert.notEqual(cookieRequest.status, 403);
});

test('Vercel sends API requests to Express before the SPA fallback', () => {
  const vercelConfig = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', 'vercel.json'), 'utf8'));

  assert.deepEqual(vercelConfig.rewrites[0], {
    source: '/api/:path*',
    destination: '/api/index.js'
  });
  assert.deepEqual(vercelConfig.rewrites[1], {
    source: '/(.*)',
    destination: '/index.html'
  });
});

test('health endpoint is available', async () => {
  const response = await request(app).get('/api/health');
  assert.equal(response.status, 200);
  assert.equal(response.body.status, 'ok');
});

test('Vercel API entry returns backend JSON for health and unauthenticated sessions', async () => {
  const health = await request(vercelApi).get('/api/health');
  const session = await request(vercelApi).get('/api/auth/me').set('X-Forwarded-For', '203.0.113.90');

  assert.equal(health.status, 200);
  assert.equal(health.body.status, 'ok');
  assert.match(health.headers['content-type'], /application\/json/);
  assert.equal(session.status, 401);
  assert.equal(session.body.message, 'Authentication required');
  assert.match(session.headers['content-type'], /application\/json/);
});

test('auth rate limits use the trusted proxy IP without locking out session refreshes', async () => {
  assert.equal(app.get('trust proxy'), 1);

  const forwardedOnly = await request(app)
    .get('/api/auth/me')
    .set('Forwarded', 'for=198.51.100.1;proto=https');
  assert.equal(forwardedOnly.status, 401);

  const clientIp = '198.51.100.231';
  const firstRequest = await request(app).get('/api/auth/me').set('X-Forwarded-For', clientIp);
  const otherClient = await request(app).get('/api/auth/me').set('X-Forwarded-For', '198.51.100.232');
  assert.equal(firstRequest.status, 401);
  assert.equal(otherClient.status, 401);

  for (let attempt = 0; attempt < 25; attempt += 1) {
    const response = await request(app).get('/api/auth/me').set('X-Forwarded-For', clientIp);
    assert.equal(response.status, 401);
  }
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const response = await request(app).post('/api/auth/logout').set('X-Forwarded-For', clientIp);
    assert.equal(response.status, 204);
  }
  const limited = await request(app).post('/api/auth/logout').set('X-Forwarded-For', clientIp);
  assert.equal(limited.status, 429);
});

test('database diagnostics are limited to local development', async () => {
  const previousNodeEnv = process.env.NODE_ENV;
  const previousVercel = process.env.VERCEL;
  try {
    process.env.NODE_ENV = 'development';
    delete process.env.VERCEL;
    const debugResponse = await request(app).get('/api/debug-db');
    assert.equal(debugResponse.status, 200);
    assert.equal(typeof debugResponse.body.readyState, 'number');
    assert.ok(debugResponse.body.host === null || typeof debugResponse.body.host === 'string');

    process.env.NODE_ENV = 'production';
    process.env.VERCEL = '1';
    const productionResponse = await request(app).get('/api/debug-db');
    assert.equal(productionResponse.status, 404);
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    if (previousVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previousVercel;
  }
});

test('login rejects malformed emails and passwords over bcrypt’s byte limit', async () => {
  const malformedEmail = await request(app).post('/api/auth/login').send({ email: 'not-an-email', password: 'some-password' });
  const oversizedPassword = await request(app).post('/api/auth/login').send({ email: 'admin@example.com', password: 'x'.repeat(73) });
  assert.equal(malformedEmail.status, 400);
  assert.equal(oversizedPassword.status, 400);
});

test('login trims and normalizes email, and logout clears the session cookie', async () => {
  const emptyCredentials = await request(app).post('/api/auth/login').send({ email: ' ', password: '' });
  const invalidPassword = await request(app).post('/api/auth/login').send({ email: 'admin@example.com', password: 'wrong-password' });
  const login = await request(app).post('/api/auth/login').send({ email: '  ADMIN@EXAMPLE.COM  ', password: 'admin123' });

  assert.equal(emptyCredentials.status, 400);
  assert.equal(invalidPassword.status, 401);
  assert.equal(login.status, 200);
  assert.equal(login.body.user.email, 'admin@example.com');

  const session = await request(app).get('/api/auth/me').set('Cookie', login.headers['set-cookie']);
  assert.equal(session.status, 200);
  const logout = await request(app).post('/api/auth/logout').set('Cookie', login.headers['set-cookie']).set('Origin', 'http://localhost:5173');
  assert.equal(logout.status, 204);
  assert.match(logout.headers['set-cookie'][0], /Max-Age=0|Expires=/);
  assert.equal((await request(app).get('/api/auth/me')).status, 401);
});

test('invalid and expired sessions are rejected', async () => {
  const invalid = await request(app).get('/api/auth/me').set('Authorization', 'Bearer invalid-token');
  const expiredToken = jwt.sign({ id: 'expired-user', role: 'admin' }, auth.getJwtSecret(), { expiresIn: -1 });
  const expired = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${expiredToken}`);
  assert.equal(invalid.status, 401);
  assert.equal(expired.status, 401);
});

test('password recovery does not claim delivery when MongoDB and email are unavailable', async () => {
  const registeredAddress = await request(app).post('/api/auth/forgot-password').send({ email: 'admin@example.com' });
  const unknownAddress = await request(app).post('/api/auth/forgot-password').send({ email: 'unknown@example.com' });
  assert.equal(registeredAddress.status, 503);
  assert.equal(unknownAddress.status, 503);
  assert.equal(registeredAddress.body.message, unknownAddress.body.message);
});

test('scheduled password reset worker fails closed without its configured bearer secret', async () => {
  const previousMongoUri = process.env.MONGODB_URI;
  const previousCronSecret = process.env.CRON_SECRET;
  delete process.env.MONGODB_URI;
  try {
    delete process.env.CRON_SECRET;
    const unconfigured = await request(app).get('/api/internal/process-reset-mail-jobs');
    assert.equal(unconfigured.status, 503);

    process.env.CRON_SECRET = 'synthetic-cron-secret-'.padEnd(32, 'x');
    const missingHeader = await request(app).get('/api/internal/process-reset-mail-jobs');
    const invalidHeader = await request(app).get('/api/internal/process-reset-mail-jobs')
      .set('Authorization', 'Bearer invalid-synthetic-secret');
    assert.equal(missingHeader.status, 401);
    assert.equal(invalidHeader.status, 401);
    const authorizedWithoutDatabase = await request(app).get('/api/internal/process-reset-mail-jobs')
      .set('Authorization', `Bearer ${process.env.CRON_SECRET}`);
    assert.equal(authorizedWithoutDatabase.status, 503);
  } finally {
    if (previousMongoUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = previousMongoUri;
    if (previousCronSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = previousCronSecret;
  }
});

test('password reset validates tokens and password length before database access', async () => {
  const invalidToken = await request(app).post('/api/auth/reset-password').send({
    token: 'bad-token', password: 'NewPasswordForTest123!'
  });
  const shortPassword = await request(app).post('/api/auth/reset-password').send({
    token: 'a'.repeat(64), password: 'short'
  });
  assert.equal(invalidToken.status, 400);
  assert.equal(shortPassword.status, 400);
});

test('password reset SMTP requires TLS and paired authentication credentials', () => {
  const keys = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM'];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  try {
    process.env.SMTP_HOST = 'smtp.example.invalid';
    process.env.SMTP_PORT = '587';
    process.env.SMTP_SECURE = 'false';
    process.env.SMTP_FROM = 'Secret Journey <no-reply@example.invalid>';
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASSWORD;
    const submissionConfig = getPasswordResetMailConfig();
    assert.equal(submissionConfig.requireTLS, true);
    assert.equal(submissionConfig.tls.rejectUnauthorized, true);
    process.env.SMTP_PORT = '465';
    delete process.env.SMTP_SECURE;
    assert.equal(getPasswordResetMailConfig().secure, true);
    process.env.SMTP_USER = 'smtp-user';
    assert.throws(() => getPasswordResetMailConfig(), /configured together/);
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});

test('database-backed sessions fail closed when current user state cannot be checked', async () => {
  const previousMongoUri = process.env.MONGODB_URI;
  process.env.MONGODB_URI = 'mongodb://unavailable.invalid/the_secret_journey';
  const token = jwt.sign({ id: '000000000000000000000001', role: 'admin', authVersion: 0 }, auth.getJwtSecret(), { expiresIn: '1m' });
  const req = { headers: { authorization: `Bearer ${token}` } };
  const res = {
    statusCode: 0,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
  let nextCalled = false;
  try {
    await auth('admin')(req, res, () => { nextCalled = true; });
  } finally {
    if (previousMongoUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = previousMongoUri;
  }
  assert.equal(res.statusCode, 503);
  assert.equal(nextCalled, false);
});

test('admin demo login succeeds and dashboard is protected after login', async () => {
  const login = await request(app).post('/api/auth/login').send({ email: 'admin@example.com', password: 'admin123' });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.role, 'admin');
  assert.equal(login.body.token, undefined);
  assert.ok(login.headers['set-cookie'][0].includes('HttpOnly'));

  const dashboard = await request(app).get('/api/admin/dashboard').set('Cookie', login.headers['set-cookie']).set('Origin', 'http://localhost:5173');
  assert.equal(dashboard.status, 200);
  assert.ok(dashboard.body.stats);
});

test('admin and recipient roles cannot access each other’s routes', async () => {
  const admin = await request(app).post('/api/auth/login').send({ email: 'admin@example.com', password: 'admin123' });
  const recipient = await request(app).post('/api/auth/login').send({ email: 'recipient@example.com', password: 'recipient123' });
  const adminOnRecipientRoute = await request(app).get('/api/recipient/journey').set('Cookie', admin.headers['set-cookie']);
  const recipientOnAdminRoute = await request(app).get('/api/admin/dashboard').set('Cookie', recipient.headers['set-cookie']);
  assert.equal(adminOnRecipientRoute.status, 403);
  assert.equal(recipientOnAdminRoute.status, 403);
});

test('recipient quiz grades objective answers on the server', async () => {
  const login = await request(app).post('/api/auth/login').send({ email: 'recipient@example.com', password: 'recipient123' });
  assert.equal(login.status, 200);

  const response = await request(app)
    .post('/api/recipient/quizzes/demo/attempt')
    .set('Cookie', login.headers['set-cookie'])
    .set('Origin', 'http://localhost:5173')
    .send({ answers: [{ questionId: 'q1', answer: 'love' }, { questionId: 'q2', answer: 'yes' }] });

  assert.equal(response.status, 200);
  assert.equal(response.body.totalMarks, 3);
  assert.equal(response.body.attemptNumber, 1);
});

test('participant consent is required', async () => {
  const login = await request(app).post('/api/auth/login').send({ email: 'recipient@example.com', password: 'recipient123' });
  const response = await request(app)
    .post('/api/recipient/participants')
    .set('Cookie', login.headers['set-cookie'])
    .set('Origin', 'http://localhost:5173')
    .send({ name: 'A Family Member', consentConfirmed: false });
  assert.equal(response.status, 400);
});

test('invitation demo verification requires email and returns recipient access', async () => {
  const scan = await request(app).post(`/api/invitations/${'x'.repeat(43)}/scan`);
  assert.equal(scan.status, 200);

  const verify = await request(app).post('/api/invitations/demo/verify').send({ email: 'recipient@example.com', invitationCode: 'love123' });
  assert.equal(verify.status, 200);
  assert.equal(verify.body.user.role, 'recipient');
  assert.equal(verify.body.token, undefined);
  assert.equal(verify.body.stages, undefined);
  assert.equal(verify.body.journey, undefined);
});
