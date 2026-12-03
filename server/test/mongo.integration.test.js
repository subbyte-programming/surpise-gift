require('dotenv').config({ quiet: true });

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const request = require('supertest');
const cloudinary = require('cloudinary').v2;

function assertExpiringPrivateUrl(value) {
  const url = new URL(value);
  assert.equal(url.hostname, 'api.cloudinary.com');
  assert.ok(url.searchParams.get('signature'));
  assert.ok(Number(url.searchParams.get('expires_at')) > Math.floor(Date.now() / 1000));
}

async function withSyntheticCloudinaryAsset(folder, publicId, operation, { format = 'png', bytes = 42 } = {}) {
  const originalResource = cloudinary.api.resource;
  const expectedPublicId = `${folder}/${publicId}`;
  cloudinary.api.resource = async requestedPublicId => {
    if (requestedPublicId !== expectedPublicId) {
      const error = new Error('Synthetic resource not found');
      error.error = { http_code: 404 };
      throw error;
    }
    return {
      public_id: expectedPublicId,
      asset_folder: folder,
      resource_type: 'image',
      format,
      secure_url: `https://res.cloudinary.com/test-cloud/image/authenticated/${expectedPublicId}.png`,
      bytes
    };
  };
  try {
    return await operation();
  } finally {
    cloudinary.api.resource = originalResource;
  }
}

test('production journey flow persists private content and approval in Atlas', { skip: !process.env.MONGODB_URI }, async () => {
  process.env.NODE_ENV = 'production';
  process.env.CLOUDINARY_CLOUD_NAME = 'test-cloud';
  process.env.CLOUDINARY_API_KEY = '123456789012345';
  process.env.CLOUDINARY_API_SECRET = '01234567890123456789012345678901';
  delete process.env.CLOUDINARY_AUTH_TOKEN_KEY;

  const app = require('../src/app');
  const { processNextPasswordResetJob } = require('../src/password-reset-queue');
  const { User, Journey, JourneyProgress, ChapterProgress, Stage, StageTemplate, QRInvitation, ChapterUnlockException, Submission, Notification, HelpConversation, LetterProgress, QuizAttempt, FamilyParticipant, MediaAsset, FinalFilm, JourneySession, GiftHunt, GiftDiscovery, PasswordResetMailJob } = require('../src/models');
  const adminEmail = `integration-admin-${crypto.randomUUID()}@example.invalid`;
  const recipientEmail = `integration-recipient-${crypto.randomUUID()}@example.invalid`;
  let adminId;
  let createdAdminId;
  let recipientId;
  let journeyId;
  let deleteJourneyId;
  let adminNotificationIdsBefore = [];
  let adminNotificationSnapshotTaken = false;
  let testSentinelNotificationId;
  let resetMailJobCountBefore;
  const stageTemplateIds = [];
  let secondaryUserId;
  const previousTrustProxy = app.get('trust proxy');
  const syntheticResetEmails = [recipientEmail];

  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 15000 });
  try {
    resetMailJobCountBefore = await PasswordResetMailJob.countDocuments();
    let admin = await User.findOne({ role: 'admin', isActive: true });
    if (!admin) {
      admin = await User.create({ name: 'Integration Admin', email: adminEmail, passwordHash: 'test-hash', role: 'admin' });
      createdAdminId = admin._id;
    }
    adminId = admin._id;
    adminNotificationIdsBefore = await Notification.distinct('_id', { user: adminId });
    adminNotificationSnapshotTaken = true;
    const sentinelNotification = await Notification.create({
      user: adminId, title: `Integration cleanup sentinel ${crypto.randomUUID()}`
    });
    testSentinelNotificationId = sentinelNotification._id;
    adminNotificationIdsBefore.push(testSentinelNotificationId);
    const adminToken = jwt.sign(
      { id: String(admin._id), name: admin.name, email: admin.email, role: 'admin' },
      process.env.JWT_SECRET,
      { expiresIn: '10m' }
    );
    const adminHeaders = { Authorization: `Bearer ${adminToken}` };
    const origin = process.env.CLIENT_ORIGIN || 'http://localhost:5173';

    let response = await request(app).get('/api/admin/dashboard').set(adminHeaders);
    assert.equal(response.status, 200);
    assert.ok(response.body.stats.totalJourneys >= 1);
    assert.ok(response.body.stats.totalStages >= 0);

    response = await request(app).post('/api/admin/journey').set(adminHeaders)
      .send({ title: 'Automated Integration Journey', recipientName: 'Test Recipient', recipientEmail });
    assert.equal(response.status, 201);
    journeyId = response.body._id;
    response = await request(app).get(`/api/admin/dashboard?journeyId=${journeyId}`).set(adminHeaders);
    assert.equal(response.status, 200);
    assert.equal(String(response.body.journey._id), String(journeyId));
    assert.ok(response.body.journeys.some(journey => String(journey._id) === String(journeyId)));
    response = await request(app).get('/api/admin/dashboard?journeyId=invalid').set(adminHeaders);
    assert.equal(response.status, 400);
    const draftDelivery = await request(app).get('/api/admin/delivery-status').set(adminHeaders);
    assert.equal(draftDelivery.status, 200);
    assert.equal(draftDelivery.body.journeys.find(journey => String(journey._id) === String(journeyId)).published, false);
    const draftQr = await request(app).post(`/api/admin/journeys/${journeyId}/invitations`).set(adminHeaders)
      .send({ label: 'Draft journey QR', expiresInDays: 7, maxScans: 1 });
    assert.equal(draftQr.status, 201);
    assert.equal(draftQr.body.level, 'journey');
    assert.match(draftQr.body.qrDataUrl, /^data:image\/png;base64,/);
    assert.equal(typeof draftQr.body.verificationCode, 'string');
    const draftQrToken = draftQr.body.qrUrl.split('/').pop();
    const blockedDraftScan = await request(app).post(`/api/invitations/${draftQrToken}/scan`).set('X-Forwarded-For', '198.51.100.10');
    assert.equal(blockedDraftScan.status, 403);
    assert.equal(blockedDraftScan.body.error, 'JOURNEY_NOT_PUBLISHED');

    response = await request(app).post('/api/admin/stages').set(adminHeaders)
      .send({ title: 'Missing journey ID' });
    assert.equal(response.status, 400);
    response = await request(app).post('/api/admin/stages').set(adminHeaders)
      .send({ journeyId, title: 'Invalid stage type', type: 'unsupported' });
    assert.equal(response.status, 400);
    response = await request(app).post('/api/admin/qr').set(adminHeaders)
      .send({ journeyId, verificationCode: { invalid: true } });
    assert.equal(response.status, 400);
    response = await request(app).post('/api/admin/qr').set(adminHeaders)
      .send({ journeyId, verificationCode: 'test-private-code-456' });
    assert.equal(response.status, 409);
    assert.match(response.body.message, /Activate the journey/);
    response = await request(app).patch(`/api/admin/journey/${journeyId}/status`).set(adminHeaders).send({ status: 'active' });
    assert.equal(response.status, 200);
    assert.equal(response.body.publicationStatus, 'published');
    response = await request(app).patch(`/api/admin/journey/${journeyId}/status`).set(adminHeaders).send({ status: 'paused' });
    assert.equal(response.status, 200);
    assert.equal(response.body.status, 'paused');
    assert.equal(response.body.publicationStatus, 'published');
    response = await request(app).patch(`/api/admin/journey/${journeyId}/status`).set(adminHeaders).send({ status: 'active' });
    assert.equal(response.status, 200);
    assert.equal(response.body.status, 'active');
    response = await request(app).post('/api/admin/qr').set(adminHeaders)
      .send({ journeyId, verificationCode: 'test-private-code-456' });
    assert.equal(response.status, 409);
    assert.match(response.body.message, /Publish an available stage/);
    response = await request(app).post('/api/admin/qr').set(adminHeaders)
      .send({ journeyId, verificationCode: 'test-private-code-456', expiresAt: '2000-01-01T00:00:00.000Z' });
    assert.equal(response.status, 400);

    const firstStage = await request(app).post('/api/admin/stages').set(adminHeaders)
      .send({
        journeyId, title: 'Integration Chapter', type: 'story', participantRequirement: 4, requiredUploads: 1,
        instructions: 'Read the chapter instructions.', completionMessage: 'A saved completion message.', status: 'draft'
      });
    const nextStage = await request(app).post('/api/admin/stages').set(adminHeaders)
      .send({ journeyId, title: 'Next Integration Chapter' });
    assert.equal(firstStage.status, 201);
    assert.equal(nextStage.status, 201);
    const stageId = firstStage.body._id;
    assert.equal(firstStage.body.number, 1);
    assert.equal(firstStage.body.type, 'story');
    assert.equal(firstStage.body.status, 'draft');
    assert.equal(firstStage.body.instructions, 'Read the chapter instructions.');
    assert.equal(firstStage.body.completionMessage, 'A saved completion message.');
    assert.equal(nextStage.body.number, 2);
    assert.equal(firstStage.body.requiredUploads, 1);
    response = await request(app).post('/api/admin/qr').set(adminHeaders)
      .send({ journeyId, verificationCode: 'test-private-code-456' });
    assert.equal(response.status, 409);
    response = await request(app).patch(`/api/admin/stages/${stageId}/status`).set(adminHeaders).send({ status: 'active' });
    assert.equal(response.status, 200);
    response = await request(app).post('/api/admin/stages').set(adminHeaders)
      .send({ journeyId, title: 'Second active stage', status: 'active' });
    assert.equal(response.status, 409);
    const duplicatedStage = await request(app).post(`/api/admin/stages/${nextStage.body._id}/duplicate`).set(adminHeaders);
    assert.equal(duplicatedStage.status, 201);
    assert.notEqual(duplicatedStage.body._id, nextStage.body._id);
    assert.equal(duplicatedStage.body.status, 'draft');
    response = await request(app).patch(`/api/admin/stages/${duplicatedStage.body._id}/status`).set(adminHeaders).send({ status: 'active' });
    assert.equal(response.status, 200);
    assert.equal(response.body.status, 'active');
    response = await request(app).patch(`/api/admin/stages/${duplicatedStage.body._id}/status`).set(adminHeaders).send({ status: 'locked' });
    assert.equal(response.status, 200);
    response = await request(app).patch(`/api/admin/stages/${stageId}/status`).set(adminHeaders).send({ status: 'active' });
    assert.equal(response.status, 200);

    const expectedCoverFolder = `secret-journey/journey-${journeyId}/admin-${adminId}/cover/stage-${stageId}`;
    const originalResourceLookup = cloudinary.api.resource;
    for (const storageMode of ['folder-prefixed-public-id', 'separate-asset-folder']) {
      const signedPublicId = crypto.randomUUID();
      const cloudPublicId = storageMode === 'folder-prefixed-public-id' ? `${expectedCoverFolder}/${signedPublicId}` : signedPublicId;
      cloudinary.api.resource = async (publicId, options) => {
        assert.equal(options.media_metadata, false);
        if (publicId !== cloudPublicId) {
          const error = new Error('Resource not found');
          error.error = { http_code: 404 };
          throw error;
        }
        return {
          public_id: cloudPublicId,
          asset_folder: storageMode === 'separate-asset-folder' ? expectedCoverFolder : undefined,
          resource_type: 'image',
          format: 'png',
          secure_url: `https://res.cloudinary.com/test-cloud/image/authenticated/${cloudPublicId}.png`,
          bytes: 42
        };
      };
      try {
        const confirmedMedia = await request(app).post('/api/admin/media/confirm').set(adminHeaders).send({
          journeyId, stageId, purpose: 'cover', publicId: signedPublicId, resourceType: 'image', title: `Folder mode ${storageMode}`
        });
        assert.equal(confirmedMedia.status, 201);
        const storedMedia = await MediaAsset.findById(confirmedMedia.body._id);
        assert.equal(storedMedia.cloudinaryPublicId, cloudPublicId);
      } finally {
        cloudinary.api.resource = originalResourceLookup;
      }
    }
    const expectedInstructionFolder = `secret-journey/journey-${journeyId}/admin-${adminId}/instruction/stage-${stageId}`;
    const signedVideoId = crypto.randomUUID();
    const cloudVideoId = `${expectedInstructionFolder}/${signedVideoId}`;
    cloudinary.api.resource = async (publicId, options) => {
      assert.equal(options.media_metadata, true);
      if (publicId !== cloudVideoId) {
        const error = new Error('Resource not found');
        error.error = { http_code: 404 };
        throw error;
      }
      return {
        public_id: cloudVideoId,
        resource_type: 'video',
        format: 'mp4',
        secure_url: `https://res.cloudinary.com/test-cloud/video/authenticated/${cloudVideoId}.mp4`,
        bytes: 1024,
        duration: 8
      };
    };
    try {
      const confirmedVideo = await request(app).post('/api/admin/media/confirm').set(adminHeaders).send({
        journeyId, stageId, purpose: 'instruction', publicId: signedVideoId, resourceType: 'video', title: 'Synthetic instruction video'
      });
      assert.equal(confirmedVideo.status, 201);
      assert.equal(confirmedVideo.body.durationSeconds, 8);
    } finally {
      cloudinary.api.resource = originalResourceLookup;
    }

    response = await request(app).patch(`/api/admin/stages/${stageId}`).set(adminHeaders).send({
      instructions: 'Follow this updated step.',
      completionMessage: 'You made it through this chapter.',
      experience: {
        theme: 'ivory', accentColor: '#aabbcc', typography: 'serif', transition: 'fade',
        openingText: 'A new beginning', estimatedMinutes: 4,
        blocks: [{ id: 'welcome', type: 'letter', title: 'Read this', enabled: true }]
      },
      memory: { minimumPhotos: 1, captionsRequired: true },
      completionRules: {
        requireLetterRead: true, requireQuizPassed: true, requiredUploads: 1,
        minimumApprovedParticipants: 4, requireCreatorApproval: true
      },
      letter: {
        heading: 'Private Test Letter', paragraphs: ['A private integration paragraph.'],
        greeting: 'Dear friend', highlights: ['A favorite memory'], quotations: [{ text: 'Keep smiling', attribution: 'Test' }],
        signature: 'Always', closing: 'With love', handwritten: true,
        minimumReadingSeconds: 1, requiredReadingSeconds: 1
      },
      quiz: {
        questions: [{
          prompt: 'Choose the correct word', type: 'multiple_choice', options: ['memory', 'other'],
          answer: 'memory', acceptedAnswers: ['memory'], marks: 1, title: 'A memory question',
          description: 'Choose carefully', explanation: 'This is the right answer', difficulty: 'easy',
          timeLimit: 30, feedback: 'Lovely!', hint: 'Think of the past'
        }],
        settings: { enableHints: true, shuffleQuestions: true, completionMessage: 'Quiz complete!' },
        passingMarks: 1,
        maxAttempts: 2
      }
    });
    assert.equal(response.status, 200);
    assert.equal(response.body.quiz.questions[0].answer, undefined);
    assert.equal(response.body.experience.theme, 'ivory');
    assert.equal(response.body.memory.minimumPhotos, 1);
    assert.equal(response.body.completionRules.requiredUploads, 1);
    assert.equal(response.body.letter.highlights[0], 'A favorite memory');
    assert.equal(response.body.instructions, 'Follow this updated step.');
    assert.equal(response.body.completionMessage, 'You made it through this chapter.');

    response = await request(app).get(`/api/admin/journey/${journeyId}/preview`).set(adminHeaders);
    assert.equal(response.status, 200);
    const previewStage = response.body.stages.find(stage => String(stage._id) === String(stageId));
    assert.equal(previewStage.instructions, 'Follow this updated step.');
    assert.equal(previewStage.completionMessage, 'You made it through this chapter.');
    assert.equal(previewStage.letter.heading, 'Private Test Letter');
    assert.equal(previewStage.quiz.questions[0].answer, undefined);
    assert.equal(previewStage.quiz.questions[0].acceptedAnswers, undefined);
    assert.equal(previewStage.quiz.questions[0].explanation, 'This is the right answer');
    assert.equal(await JourneySession.countDocuments({ journey: journeyId }), 0);
    const unauthorizedPreview = await request(app).get(`/api/admin/journey/${journeyId}/preview`);
    assert.equal(unauthorizedPreview.status, 401);

    response = await request(app).patch(`/api/admin/journey/${journeyId}/status`).set(adminHeaders).send({ status: 'active' });
    assert.equal(response.status, 200);
    const qr = await request(app).post('/api/admin/qr').set(adminHeaders)
      .send({ journeyId, label: 'TEST QR invitation', verificationCode: 'test-private-code-456' });
    assert.equal(qr.status, 201);
    assert.equal(qr.body.label, 'TEST QR invitation');
    assert.equal(qr.body.svg.includes('test-private-code-456'), false);
    assert.match(qr.body.png, /^data:image\/png;base64,/);
    const qrPngBytes = Buffer.from(qr.body.png.slice('data:image/png;base64,'.length), 'base64');
    assert.equal(qrPngBytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.ok(qrPngBytes.length > 100);

    const invitationToken = qr.body.recipientUrl.split('/').pop();
    const readOnlyInvitationPreview = await request(app).get(`/api/invitations/${invitationToken}/preview`).set('X-Forwarded-For', '198.51.100.11');
    assert.equal(readOnlyInvitationPreview.status, 200);
    assert.equal(readOnlyInvitationPreview.body.readOnlyPreview, true);
    assert.equal(readOnlyInvitationPreview.body.journeyTitle, 'Automated Integration Journey');
    const previewedInvitation = await QRInvitation.findById(qr.body.invitationId);
    assert.equal(previewedInvitation.scans.length, 0);
    assert.equal(await JourneySession.countDocuments({ qrInvitation: qr.body.invitationId }), 0);
    const resetCode = await request(app)
      .post(`/api/admin/invitations/${qr.body.invitationId}/verification-code/reset`)
      .set(adminHeaders);
    assert.equal(resetCode.status, 200);
    assert.equal(resetCode.headers['cache-control'], 'no-store');
    assert.equal(resetCode.body.invitationId, qr.body.invitationId);
    assert.equal(resetCode.body.verificationCode.length, 32);
    assert.equal(resetCode.body.verificationCode, resetCode.body.verificationCode.trim());
    const updatedInvitationCode = await QRInvitation.findById(qr.body.invitationId).select('+verificationCodeHash');
    assert.equal(updatedInvitationCode.verificationCodeHash, crypto.createHash('sha256').update(resetCode.body.verificationCode).digest('hex'));
    const scanResponses = await Promise.all(Array.from({ length: 2 }, () =>
      request(app).post(`/api/invitations/${invitationToken}/scan`).set('X-Forwarded-For', '198.51.100.11')
    ));
    for (const scanResponse of scanResponses) {
      assert.equal(scanResponse.status, 200);
      assert.equal(scanResponse.body.journeyTitle, 'Automated Integration Journey');
    }
    const invitationRecord = await QRInvitation.findById(qr.body.invitationId);
    assert.equal(invitationRecord.label, 'TEST QR invitation');
    assert.equal(invitationRecord.scans.length, 1);
    assert.equal(await JourneySession.countDocuments({ qrInvitation: invitationRecord._id, verifiedAt: { $exists: false } }), 1);
    const rejectedOldCode = await request(app).post(`/api/invitations/${invitationToken}/verify`).set('X-Forwarded-For', '198.51.100.11')
      .send({ email: recipientEmail, invitationCode: qr.body.verificationCode, password: 'TestRecipientPassword123!' });
    assert.equal(rejectedOldCode.status, 403);
    const verified = await request(app).post(`/api/invitations/${invitationToken}/verify`).set('X-Forwarded-For', '198.51.100.11')
      .send({ email: recipientEmail, invitationCode: resetCode.body.verificationCode, password: 'TestRecipientPassword123!' });
    assert.equal(verified.status, 200);
    assert.equal(verified.body.token, undefined);
    assert.equal(verified.body.stages, undefined);
    assert.equal(verified.body.journey, undefined);
    assert.ok(verified.headers['set-cookie'][0].includes('HttpOnly'));
    recipientId = verified.body.user.id;
    const recipientHeaders = { Cookie: verified.headers['set-cookie'], Origin: origin };
    const journeyWithoutGiftHunt = await request(app).get('/api/recipient/journey').set(recipientHeaders);
    assert.equal(journeyWithoutGiftHunt.status, 200);
    assert.equal(journeyWithoutGiftHunt.body.journey.giftHuntStatus, null);
    const listedInvitations = await request(app).get(`/api/admin/invitations?journeyId=${journeyId}`).set(adminHeaders);
    assert.equal(listedInvitations.status, 200);
    const listedDraftQr = listedInvitations.body.invitations.find(invitation => String(invitation._id) === String(draftQr.body.invitationId));
    assert.equal(listedDraftQr.status, 'active');
    assert.match(listedDraftQr.qrDataUrl, /^data:image\/png;base64,/);
    assert.equal(listedDraftQr.tokenHash, undefined);
    assert.equal(listedDraftQr.tokenCiphertext, undefined);

    const chapterQr = await request(app)
      .post(`/api/admin/journeys/${journeyId}/chapters/${nextStage.body._id}/invitations`)
      .set(adminHeaders)
      .send({ label: 'Special chapter surprise', expiresInDays: 7, maxScans: 1, bypassSequentialUnlock: true });
    assert.equal(chapterQr.status, 201);
    assert.equal(chapterQr.body.level, 'chapter');
    assert.equal(String(chapterQr.body.chapterId), String(nextStage.body._id));
    assert.equal(chapterQr.body.bypassSequentialUnlock, true);
    const chapterToken = chapterQr.body.qrUrl.split('/').pop();
    const chapterScan = await request(app).post(`/api/invitations/${chapterToken}/scan`)
      .set('X-Forwarded-For', '198.51.100.12')
      .set('User-Agent', 'Mozilla/5.0 Chrome/123.0');
    assert.equal(chapterScan.status, 200);
    assert.equal(chapterScan.body.level, 'chapter');
    const scanLimitExceeded = await request(app).post(`/api/invitations/${chapterToken}/scan`)
      .set('X-Forwarded-For', '198.51.100.12')
      .set('User-Agent', 'Mozilla/5.0 iPhone Mobile Safari/17.0');
    assert.equal(scanLimitExceeded.status, 409);
    assert.equal(scanLimitExceeded.body.error, 'INVITATION_SCAN_LIMIT');
    const chapterVerified = await request(app).post(`/api/invitations/${chapterToken}/verify`).set('X-Forwarded-For', '198.51.100.12')
      .send({ email: recipientEmail, invitationCode: chapterQr.body.verificationCode });
    assert.equal(chapterVerified.status, 200);
    assert.equal(chapterVerified.body.redirectTo, `/recipient/journey/${journeyId}/chapter/${nextStage.body._id}`);
    const chapterRecipientHeaders = { Cookie: chapterVerified.headers['set-cookie'], Origin: origin };
    const exceptionChapter = await request(app)
      .get(`/api/recipient/journeys/${journeyId}/chapters/${nextStage.body._id}`)
      .set(chapterRecipientHeaders);
    assert.equal(exceptionChapter.status, 200);
    const stillLockedFollowingChapter = await request(app)
      .get(`/api/recipient/journeys/${journeyId}/chapters/${duplicatedStage.body._id}`)
      .set(chapterRecipientHeaders);
    assert.equal(stillLockedFollowingChapter.status, 403);
    assert.equal(stillLockedFollowingChapter.body.error, 'CHAPTER_LOCKED');
    const unlockAudit = await request(app).get(`/api/admin/audit/chapter-unlocks?journeyId=${journeyId}`).set(adminHeaders);
    assert.equal(unlockAudit.status, 200);
    assert.equal(unlockAudit.body.unlocks.length, 1);
    assert.equal(String(unlockAudit.body.unlocks[0].chapterId._id), String(nextStage.body._id));
    assert.equal(unlockAudit.body.unlocks[0].reason, 'special_qr');

    const cancelableQr = await request(app).post(`/api/admin/journeys/${journeyId}/invitations`).set(adminHeaders)
      .send({ label: 'Cancel test', maxScans: 'unlimited' });
    assert.equal(cancelableQr.status, 201);
    const cancellation = await request(app).patch(`/api/admin/invitations/${cancelableQr.body.invitationId}/cancel`).set(adminHeaders);
    assert.equal(cancellation.status, 200);
    assert.equal(cancellation.body.status, 'cancelled');
    const canceledScan = await request(app).post(`/api/invitations/${cancelableQr.body.qrUrl.split('/').pop()}/scan`)
      .set('X-Forwarded-For', '198.51.100.13');
    assert.equal(canceledScan.status, 410);
    assert.equal(canceledScan.body.error, 'INVITATION_CANCELLED');
    const cancelledList = await request(app).get(`/api/admin/invitations?journeyId=${journeyId}&status=cancelled`).set(adminHeaders);
    assert.ok(cancelledList.body.invitations.some(invitation => String(invitation._id) === String(cancelableQr.body.invitationId)));
    const delivery = await request(app).get('/api/admin/delivery-status').set(adminHeaders);
    const deliveredJourney = delivery.body.journeys.find(journey => String(journey._id) === String(journeyId));
    assert.equal(deliveredJourney.published, true);
    assert.equal(deliveredJourney.verifiedRecipientCount, 1);
    assert.equal(deliveredJourney.hasQr, true);

    const resetToken = crypto.randomBytes(32).toString('hex');
    await User.updateOne({ _id: recipientId }, { $set: {
      passwordResetTokenHash: crypto.createHash('sha256').update(resetToken).digest('hex'),
      passwordResetExpiresAt: new Date(Date.now() + 30 * 60 * 1000)
    } });
    const resetPassword = await request(app).post('/api/auth/reset-password').send({
      token: resetToken, password: 'IntegrationResetPassword123!'
    });
    assert.equal(resetPassword.status, 200);
    const replayedReset = await request(app).post('/api/auth/reset-password').send({
      token: resetToken, password: 'IntegrationResetPassword123!'
    });
    assert.equal(replayedReset.status, 400);
    const expiredToken = crypto.randomBytes(32).toString('hex');
    await User.updateOne({ _id: recipientId }, { $set: {
      passwordResetTokenHash: crypto.createHash('sha256').update(expiredToken).digest('hex'),
      passwordResetExpiresAt: new Date(Date.now() - 1000)
    } });
    const expiredReset = await request(app).post('/api/auth/reset-password').send({
      token: expiredToken, password: 'AnotherResetPassword123!'
    });
    assert.equal(expiredReset.status, 400);
    const expiredRecipientSession = await request(app).get('/api/recipient/journey').set(recipientHeaders);
    assert.equal(expiredRecipientSession.status, 401);
    const recipientLogin = await request(app).post('/api/auth/login').send({
      email: recipientEmail, password: 'IntegrationResetPassword123!'
    });
    assert.equal(recipientLogin.status, 200);
    recipientHeaders.Cookie = recipientLogin.headers['set-cookie'];
    const unauthenticatedHelp = await request(app).get('/api/recipient/help');
    assert.equal(unauthenticatedHelp.status, 401);
    const wrongRoleHelp = await request(app).get('/api/admin/help').set(recipientHeaders);
    assert.equal(wrongRoleHelp.status, 403);
    const helpSignature = await request(app).post('/api/recipient/upload/signature').set(recipientHeaders).send({
      journeyId, stageId, purpose: 'help-attachment'
    });
    assert.equal(helpSignature.status, 200);
    assert.equal(helpSignature.body.allowedFormats, 'jpg,jpeg,png,webp');
    assert.match(helpSignature.body.folder, /\/help-attachment$/);
    const helpAttachmentResponse = await withSyntheticCloudinaryAsset(
      helpSignature.body.folder,
      helpSignature.body.publicId,
      () => request(app).post('/api/recipient/media/confirm').set(recipientHeaders).send({
        journeyId, stageId, purpose: 'help-attachment', publicId: helpSignature.body.publicId,
        secureUrl: 'https://res.cloudinary.com/test-cloud/image/authenticated/help-attachment.png',
        resourceType: 'image', title: 'Private help attachment'
      })
    );
    assert.equal(helpAttachmentResponse.status, 201);
    assert.equal(helpAttachmentResponse.body.purpose, 'help-attachment');
    let helpResponse = await request(app).post('/api/recipient/help').set(recipientHeaders).send({
      stageId, message: 'I need help with this chapter.'
    });
    assert.equal(helpResponse.status, 201);
    assert.equal(helpResponse.body.conversation.messages[0].body, 'I need help with this chapter.');
    const helpConversationId = helpResponse.body.conversation._id;
    helpResponse = await request(app).post('/api/recipient/help').set(recipientHeaders).send({
      stageId, attachmentId: helpAttachmentResponse.body._id, message: 'Here is a private screenshot.'
    });
    assert.equal(helpResponse.status, 201);
    assert.ok(helpResponse.body.conversation.messages[1].attachment.secureUrl);
    assert.equal(helpResponse.body.conversation.messages[1].attachment.cloudinaryPublicId, undefined);
    const adminHelp = await request(app).get('/api/admin/help').set(adminHeaders);
    assert.equal(adminHelp.status, 200);
    assert.ok(adminHelp.body.conversations.some(conversation => String(conversation._id) === String(helpConversationId)));
    const unauthorizedAdminHelp = await request(app).get('/api/admin/help');
    assert.equal(unauthorizedAdminHelp.status, 401);
    let helpReply = await request(app).post(`/api/admin/help/${helpConversationId}/messages`).set(adminHeaders)
      .send({ message: 'I can help you with that.' });
    assert.equal(helpReply.status, 200);
    let recipientHelp = await request(app).get('/api/recipient/help').set(recipientHeaders);
    assert.equal(recipientHelp.status, 200);
    assert.equal(recipientHelp.body.conversation.messages[2].body, 'I can help you with that.');
    const resolvedHelp = await request(app).post(`/api/admin/help/${helpConversationId}/resolve`).set(adminHeaders);
    assert.equal(resolvedHelp.status, 200);
    assert.equal(resolvedHelp.body.conversation.status, 'resolved');
    helpResponse = await request(app).post('/api/recipient/help').set(recipientHeaders).send({
      stageId, message: 'I have one more question.'
    });
    assert.equal(helpResponse.body.conversation.status, 'open');
    assert.equal(helpResponse.body.conversation.messages.length, 4);
    const smtpKeys = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM', 'CLIENT_ORIGIN'];
    const previousSmtpEnv = Object.fromEntries(smtpKeys.map(key => [key, process.env[key]]));
    try {
      app.set('trust proxy', 'loopback');
      process.env.SMTP_HOST = '127.0.0.1';
      process.env.SMTP_PORT = '1';
      process.env.SMTP_SECURE = 'false';
      process.env.SMTP_FROM = 'no-reply@example.invalid';
      process.env.CLIENT_ORIGIN = 'https://journey.example.invalid';
      delete process.env.SMTP_USER;
      delete process.env.SMTP_PASSWORD;
      const unknownResetEmail = `unknown-${crypto.randomUUID()}@example.invalid`;
      const rateLimitEmail = `rate-limit-${crypto.randomUUID()}@example.invalid`;
      syntheticResetEmails.push(unknownResetEmail, rateLimitEmail);
      const measureResetRequest = async (email, ip) => {
        const startedAt = Date.now();
        const result = await request(app).post('/api/auth/forgot-password')
          .set('X-Forwarded-For', ip).send({ email });
        return { result, elapsed: Date.now() - startedAt };
      };
      const unknownSamples = [];
      const registeredSamples = [];
      for (let index = 0; index < 2; index += 1) {
        unknownSamples.push(await measureResetRequest(unknownResetEmail, '198.51.100.10'));
        registeredSamples.push(await measureResetRequest(recipientEmail, '198.51.100.11'));
      }
      for (const sample of [...unknownSamples, ...registeredSamples]) {
        assert.equal(sample.result.status, 202);
        assert.ok(sample.elapsed >= 700);
        assert.equal(sample.result.body.message, unknownSamples[0].result.body.message);
      }
      const summarizeTimings = samples => {
        const elapsed = samples.map(sample => sample.elapsed).sort((left, right) => left - right);
        return { min: elapsed[0], median: Math.round((elapsed[0] + elapsed[1]) / 2), max: elapsed[1] };
      };
      const unknownQueueJob = await PasswordResetMailJob.findOne({ email: unknownResetEmail }).select('+email');
      const registeredQueueJob = await PasswordResetMailJob.findOne({ email: recipientEmail }).select('+email');
      assert.ok(unknownQueueJob);
      assert.ok(registeredQueueJob);
      assert.equal(await PasswordResetMailJob.countDocuments({ email: unknownResetEmail }), 1);
      assert.equal(await PasswordResetMailJob.countDocuments({ email: recipientEmail }), 1);

      const invalidResetEmail = await request(app).post('/api/auth/forgot-password')
        .set('X-Forwarded-For', '198.51.100.12').send({ email: 'not-an-email' });
      assert.equal(invalidResetEmail.status, 400);

      for (let attempt = 0; attempt < 5; attempt += 1) {
        const limitedRequest = await measureResetRequest(rateLimitEmail, '198.51.100.13');
        assert.equal(limitedRequest.result.status, 202);
      }
      const rateLimitedRequest = await measureResetRequest(rateLimitEmail, '198.51.100.13');
      assert.equal(rateLimitedRequest.result.status, 429);

      const originalQueueUpsert = PasswordResetMailJob.findOneAndUpdate;
      try {
        PasswordResetMailJob.findOneAndUpdate = async () => {
          const error = new Error('Synthetic queue write failure');
          error.code = 'INTEGRATION_QUEUE_FAILURE';
          throw error;
        };
        const queueFailure = await measureResetRequest(`queue-failure-${crypto.randomUUID()}@example.invalid`, '198.51.100.14');
        assert.equal(queueFailure.result.status, 503);
        assert.equal(queueFailure.result.body.message, unknownSamples[0].result.body.message);
      } finally {
        PasswordResetMailJob.findOneAndUpdate = originalQueueUpsert;
      }

      const workerTestNow = new Date(Date.now() + 60 * 60 * 1000);
      await PasswordResetMailJob.updateMany({ _id: { $in: [unknownQueueJob._id, registeredQueueJob._id] } }, {
        $set: { status: 'queued', attempts: 0, requestedAt: new Date(0), nextAttemptAt: workerTestNow },
        $unset: { processingStartedAt: 1, processedAt: 1, lastErrorCode: 1, expiresAt: 1 }
      });
      assert.equal(await processNextPasswordResetJob({ jobId: unknownQueueJob._id, now: workerTestNow }), true);
      const suppressedUnknown = await PasswordResetMailJob.findOne({ email: unknownResetEmail });
      assert.equal(suppressedUnknown.status, 'suppressed');
      let failedMailAttempts = 0;
      assert.equal(await processNextPasswordResetJob({
        now: workerTestNow,
        jobId: registeredQueueJob._id,
        sendEmail: async () => {
          failedMailAttempts += 1;
          const error = new Error('Synthetic mail transport outage');
          error.code = 'ECONNECTION';
          throw error;
        }
      }), true);
      assert.equal(failedMailAttempts, 1);
      const registeredMailJob = await PasswordResetMailJob.findOne({ email: recipientEmail });
      assert.equal(registeredMailJob.status, 'queued');
      assert.equal(registeredMailJob.lastErrorCode, 'ECONNECTION');
      const undeliveredToken = await User.findById(recipientId).select('+passwordResetTokenHash +passwordResetExpiresAt');
      assert.equal(undeliveredToken.passwordResetTokenHash, undefined);
      assert.equal(undeliveredToken.passwordResetExpiresAt, undefined);

      delete process.env.SMTP_HOST;
      delete process.env.SMTP_FROM;
      const rateLimitJob = await PasswordResetMailJob.findOne({ email: rateLimitEmail });
      await PasswordResetMailJob.updateOne({ _id: rateLimitJob._id }, {
        $set: { status: 'queued', attempts: 0, requestedAt: new Date(2), nextAttemptAt: workerTestNow },
        $unset: { processingStartedAt: 1, processedAt: 1, lastErrorCode: 1, expiresAt: 1 }
      });
      assert.equal(await processNextPasswordResetJob({ jobId: rateLimitJob._id, now: workerTestNow }), true);
      const smtpUnavailableJob = await PasswordResetMailJob.findOne({ email: rateLimitEmail });
      assert.equal(smtpUnavailableJob.status, 'failed');
      assert.equal(smtpUnavailableJob.lastErrorCode, 'SMTP_NOT_CONFIGURED');

      console.log(`Reset timing (ms) — known ${JSON.stringify(summarizeTimings(registeredSamples))}; unknown ${JSON.stringify(summarizeTimings(unknownSamples))}.`);
    } finally {
      app.set('trust proxy', previousTrustProxy);
      for (const key of smtpKeys) {
        if (previousSmtpEnv[key] === undefined) delete process.env[key];
        else process.env[key] = previousSmtpEnv[key];
      }
    }
    const recipientDashboard = await request(app).get('/api/admin/dashboard').set(recipientHeaders);
    assert.equal(recipientDashboard.status, 403);
    const recipientUploadSignature = await request(app).post('/api/recipient/upload/signature').set(recipientHeaders)
      .send({ journeyId, stageId });
    assert.equal(recipientUploadSignature.status, 200);
    assert.equal(recipientUploadSignature.body.uploadType, 'authenticated');
    const adminRecipientListing = await request(app).get('/api/admin/recipients').set(adminHeaders);
    assert.equal(adminRecipientListing.status, 200);
    assert.ok(adminRecipientListing.body.recipients.some(user => user._id === recipientId));

    const welcomeMedia = await MediaAsset.create({
      journey: journeyId, owner: adminId, cloudinaryPublicId: `integration/${crypto.randomUUID()}`,
      resourceType: 'video', format: 'mp4', durationSeconds: 10, purpose: 'welcome', secureUrl: 'https://res.cloudinary.com/test-cloud/video/authenticated/welcome.mp4'
    });
    await Journey.updateOne({ _id: journeyId }, { $set: { 'settings.welcomeMedia': welcomeMedia._id } });
    const adminMediaListing = await request(app).get('/api/admin/media').set(adminHeaders);
    assert.equal(adminMediaListing.status, 200);
    assert.ok(adminMediaListing.body.media.some(asset => asset._id === String(welcomeMedia._id)));
    response = await request(app).post('/api/recipient/welcome-progress').set(recipientHeaders).send({ currentTime: 0, duration: 13 });
    assert.equal(response.status, 400);
    response = await request(app).post('/api/recipient/welcome-progress').set(recipientHeaders).send({ currentTime: 0, duration: 10 });
    assert.equal(response.status, 200);
    assert.equal(response.body.completed, false);
    const welcomeSession = await JourneySession.findOne({ recipient: recipientId, journey: journeyId, verifiedAt: { $exists: true } }).sort({ verifiedAt: -1 });
    await JourneySession.updateOne({ _id: welcomeSession._id }, {
      $set: { welcomeVideoLastUpdateAt: new Date(Date.now() - 10000), welcomeVideoProgressSeconds: 0, welcomeVideoWatchedSeconds: 0 }
    });
    response = await request(app).post('/api/recipient/welcome-progress').set(recipientHeaders).send({ currentTime: 9.5, duration: 10 });
    assert.equal(response.status, 200);
    assert.equal(response.body.completed, true);

    const recipientJourney = await request(app).get('/api/recipient/journey').set(recipientHeaders);
    assert.equal(recipientJourney.status, 200);
    assert.equal(recipientJourney.body.stages.length, 3);
    assert.equal(recipientJourney.body.stages[0].quiz.questions[0].answer, undefined);
    assert.equal(recipientJourney.body.stages[0].quiz.questions[0].acceptedAnswers, undefined);
    assert.equal(recipientJourney.body.stages[0].experience.theme, 'ivory');
    response = await request(app).get(`/api/recipient/stages/${nextStage.body._id}`).set(recipientHeaders);
    assert.equal(response.status, 403);

    response = await request(app).post(`/api/recipient/letters/${stageId}/progress`).set(recipientHeaders)
      .send({ scrollProgress: 100 });
    assert.equal(response.status, 200);
    assert.equal(response.body.secondsSpent, 0);
    await new Promise(resolve => setTimeout(resolve, 1200));
    response = await request(app).post(`/api/recipient/letters/${stageId}/progress`).set(recipientHeaders)
      .send({ scrollProgress: 100, markedRead: true, secondsSpent: 9999 });
    assert.equal(response.body.markedRead, true);
    assert.equal(response.body.secondsSpent < 9999, true);

    const quiz = await request(app).get(`/api/recipient/quizzes/${stageId}`).set(recipientHeaders);
    assert.equal(quiz.status, 200);
    assert.equal(quiz.body.questions[0].answer, undefined);
    assert.equal(quiz.body.questions[0].explanation, 'This is the right answer');
    assert.equal(quiz.body.settings.enableHints, true);
    response = await request(app).post(`/api/recipient/quizzes/${stageId}/attempt`).set(recipientHeaders)
      .send({ answers: [{ questionId: quiz.body.questions[0].id, answer: 'memory' }] });
    assert.equal(response.status, 200);
    assert.equal(response.body.passed, true);
    response = await request(app).patch(`/api/admin/stages/${stageId}`).set(adminHeaders).send({
      quiz: {
        questions: [
          { prompt: 'Choose the correct word', type: 'multiple_choice', options: ['memory', 'other'], answer: 'memory', marks: 1 },
          { prompt: 'Match the pairs', type: 'pair_matching', answer: ['a:b'], acceptedAnswers: ['a:b'], marks: 1 }
        ],
        passingMarks: 2,
        maxAttempts: 2
      }
    });
    assert.equal(response.status, 200);
    const expandedQuiz = await request(app).get(`/api/recipient/quizzes/${stageId}`).set(recipientHeaders);
    assert.equal(expandedQuiz.body.questions[1].gradingMode, 'manual');
    assert.equal(expandedQuiz.body.questions[1].requiresManualReview, true);
    const manualAttempt = await request(app).post(`/api/recipient/quizzes/${stageId}/attempt`).set(recipientHeaders)
      .send({ answers: [
        { questionId: expandedQuiz.body.questions[0].id, answer: 'memory' },
        { questionId: expandedQuiz.body.questions[1].id, answer: ['a:b'] }
      ] });
    assert.equal(manualAttempt.status, 200);
    assert.equal(manualAttempt.body.passed, false);
    assert.equal(manualAttempt.body.needsReview, true);
    const pendingQuizNotice = await Notification.findOne({
      user: adminId, journey: journeyId, type: 'quiz_submitted', relatedRecordId: manualAttempt.body.attemptId
    });
    assert.ok(pendingQuizNotice);
    assert.equal(pendingQuizNotice.destination.section, 'submissions');
    let targetedQuizAttempts = await request(app)
      .get(`/api/admin/quiz-attempts?recordId=${manualAttempt.body.attemptId}`).set(adminHeaders);
    assert.equal(targetedQuizAttempts.status, 200);
    assert.ok(targetedQuizAttempts.body.attempts.some(attempt => attempt._id === manualAttempt.body.attemptId));
    response = await request(app).post(`/api/admin/quiz-attempts/${manualAttempt.body.attemptId}/review`).set(adminHeaders)
      .send({ status: 'approved' });
    assert.equal(response.status, 200);
    targetedQuizAttempts = await request(app)
      .get(`/api/admin/quiz-attempts?recordId=${manualAttempt.body.attemptId}`).set(adminHeaders);
    assert.ok(targetedQuizAttempts.body.attempts.some(attempt => attempt._id === manualAttempt.body.attemptId));
    const exactQuizReview = await request(app)
      .get(`/api/recipient/stages/${stageId}?attemptId=${manualAttempt.body.attemptId}`).set(recipientHeaders);
    assert.equal(exactQuizReview.status, 200);
    assert.equal(exactQuizReview.body.latestAttempt._id, manualAttempt.body.attemptId);
    assert.equal(exactQuizReview.body.latestAttempt.reviewStatus, 'approved');
    assert.ok(await Notification.exists({
      user: recipientId, journey: journeyId, type: 'quiz_review', relatedRecordId: manualAttempt.body.attemptId
    }));

    const media = await MediaAsset.create({
      journey: journeyId, stage: stageId, owner: recipientId, cloudinaryPublicId: `integration/${crypto.randomUUID()}`,
      resourceType: 'image', format: 'jpg', secureUrl: 'https://res.cloudinary.com/test-cloud/image/authenticated/private.jpg',
      title: 'Integration memory'
    });
    response = await request(app).post('/api/recipient/participants').set(recipientHeaders).send({
      journeyId, stageId, name: 'Test family member', consentConfirmed: true, mediaAssets: [String(media._id)]
    });
    assert.equal(response.status, 201);
    const duplicate = await request(app).post('/api/recipient/participants').set(recipientHeaders).send({
      journeyId, stageId, name: ' test FAMILY   member ', consentConfirmed: true, mediaAssets: [String(media._id)]
    });
    assert.equal(duplicate.status, 409);
    for (const name of ['Test family member two', 'Test family member three', 'Test family member four']) {
      const participantResponse = await request(app).post('/api/recipient/participants').set(recipientHeaders).send({
        journeyId, stageId, name, consentConfirmed: true, mediaAssets: [String(media._id)]
      });
      assert.equal(participantResponse.status, 201);
    }

    const pendingSubmission = await request(app).post(`/api/recipient/stages/${stageId}/submit`).set(recipientHeaders)
      .send({ journeyId, media: [{ mediaId: String(media._id), caption: 'A shared memory' }] });
    assert.equal(pendingSubmission.status, 400);
    const participantReview = await request(app).get('/api/admin/participants').set(adminHeaders);
    assert.equal(participantReview.status, 200);
    const participants = participantReview.body.participants
      .filter(participant => String(participant.stage?._id) === String(stageId));
    assert.equal(participants.length, 4);
    for (const participant of participants) {
      assertExpiringPrivateUrl(participant.mediaAssets[0].secureUrl);
      response = await request(app).post(`/api/admin/participants/${participant._id}/review`).set(adminHeaders)
        .send({ status: 'approved' });
      assert.equal(response.status, 200);
    }
    const missingRequiredUpload = await request(app).post(`/api/recipient/stages/${stageId}/submit`).set(recipientHeaders)
      .send({ journeyId, media: [] });
    assert.equal(missingRequiredUpload.status, 400);
    const submission = await request(app).post(`/api/recipient/stages/${stageId}/submit`).set(recipientHeaders)
      .send({ journeyId, media: [{ mediaId: String(media._id), caption: 'A shared memory' }] });
    assert.equal(submission.status, 201);
    const duplicateSubmission = await request(app).post(`/api/recipient/stages/${stageId}/submit`).set(recipientHeaders)
      .send({ journeyId, media: [{ mediaId: String(media._id), caption: 'A shared memory' }] });
    assert.equal(duplicateSubmission.status, 409);

    const submissions = await request(app).get('/api/admin/submissions').set(adminHeaders);
    const listedSubmission = submissions.body.submissions.find(item => item._id === submission.body._id);
    assert.ok(listedSubmission);
    assertExpiringPrivateUrl(listedSubmission.media[0].secureUrl);
    response = await request(app).post(`/api/admin/submissions/${submission.body._id}/review`).set(adminHeaders)
      .send({ status: 'rejected', reason: 'Please upload a clearer memory.' });
    assert.equal(response.status, 200);
    const resubmission = await request(app).post(`/api/recipient/stages/${stageId}/submit`).set(recipientHeaders)
      .send({ journeyId, media: [{ mediaId: String(media._id), caption: 'A shared memory' }] });
    assert.equal(resubmission.status, 201);
    response = await request(app).post(`/api/admin/submissions/${resubmission.body._id}/review`).set(adminHeaders)
      .send({ status: 'approved' });
    assert.equal(response.status, 200);
    const exactSubmissionDetail = await request(app)
      .get(`/api/recipient/stages/${stageId}?submissionId=${resubmission.body._id}`).set(recipientHeaders);
    assert.equal(exactSubmissionDetail.status, 200);
    assert.equal(exactSubmissionDetail.body.latestSubmission._id, resubmission.body._id);
    assert.ok(await Notification.exists({ user: adminId, title: 'Invitation scanned' }));
    assert.ok(await Notification.exists({ user: adminId, title: 'Recipient verified' }));
    assert.ok(await Notification.exists({ user: adminId, title: 'Welcome video completed' }));
    assert.ok(await Notification.exists({ user: adminId, title: 'A chapter was submitted' }));
    assert.ok(await Notification.exists({ _id: testSentinelNotificationId }));
    for (const [userId, type, path, section] of [
      [adminId, 'invitation_scanned', '/admin', 'qr'],
      [adminId, 'recipient_verified', '/admin', 'recipients'],
      [adminId, 'welcome_video_completed', '/admin', 'recipients'],
      [adminId, 'submission_submitted', '/admin', 'submissions'],
      [adminId, 'participant_registered', '/admin', 'participants'],
      [recipientId, 'participant_review', '/recipient', 'journey-progress'],
      [recipientId, 'submission_review', '/recipient', 'journey-progress'],
      [recipientId, 'chapter_unlocked', '/recipient', 'journey-progress']
    ]) {
      const notification = await Notification.findOne({ user: userId, journey: journeyId, type });
      assert.ok(notification, `${type} notification exists`);
      assert.equal(notification.destination.path, path);
      assert.equal(notification.destination.section, section);
      assert.equal(notification.destination.query.journeyId, String(journeyId));
      assert.ok(notification.relatedRecordId);
    }
    const invitationNotification = await Notification.findOne({ user: adminId, journey: journeyId, type: 'invitation_scanned' });
    const unreadBefore = await Notification.countDocuments({ user: adminId, read: { $ne: true } });
    const notificationList = await request(app).get('/api/notifications').set(adminHeaders);
    assert.equal(notificationList.status, 200);
    assert.equal(notificationList.body.unreadCount, unreadBefore);
    assert.ok(notificationList.body.notifications.some(item => item._id === String(invitationNotification._id)));
    const unauthorizedNotificationRead = await request(app)
      .post(`/api/notifications/${invitationNotification._id}/read`).set(recipientHeaders);
    assert.equal(unauthorizedNotificationRead.status, 404);
    const markNotificationRead = await request(app)
      .post(`/api/notifications/${invitationNotification._id}/read`).set(adminHeaders);
    assert.equal(markNotificationRead.status, 200);
    const updatedNotificationList = await request(app).get('/api/notifications').set(adminHeaders);
    assert.equal(updatedNotificationList.body.unreadCount, unreadBefore - 1);
    const helpRequest = await request(app).post('/api/recipient/help').set(recipientHeaders)
      .send({ message: 'Synthetic help request', stageId });
    assert.equal(helpRequest.status, 201);
    const conversationId = helpRequest.body.conversation._id;
    const helpRequestNotice = await Notification.findOne({
      user: adminId, journey: journeyId, type: 'help_request', relatedRecordId: conversationId
    });
    assert.ok(helpRequestNotice);
    assert.equal(helpRequestNotice.destination.query.recordId, conversationId);
    const reply = await request(app).post(`/api/admin/help/${conversationId}/messages`).set(adminHeaders)
      .send({ message: 'Synthetic helpful reply' });
    assert.equal(reply.status, 200);
    const replyMessageId = reply.body.conversation.messages.find(item => item.senderRole === 'admin')._id;
    const helpReplyNotice = await Notification.findOne({
      user: recipientId, journey: journeyId, type: 'help_reply', relatedRecordId: conversationId
    });
    assert.ok(helpReplyNotice);
    assert.equal(helpReplyNotice.destination.query.messageId, replyMessageId);
    assert.equal(helpReplyNotice.destination.query.stageId, String(stageId));
    const resolved = await request(app).post(`/api/admin/help/${conversationId}/resolve`).set(adminHeaders);
    assert.equal(resolved.status, 200);
    assert.ok(await Notification.exists({
      user: recipientId, journey: journeyId, type: 'help_resolved', relatedRecordId: conversationId
    }));
    const repeatedReview = await request(app).post(`/api/admin/submissions/${resubmission.body._id}/review`).set(adminHeaders)
      .send({ status: 'approved' });
    assert.equal(repeatedReview.status, 409);
    const missingRejectionReason = await request(app).post(`/api/admin/submissions/${resubmission.body._id}/review`).set(adminHeaders)
      .send({ status: 'rejected', reason: ' ' });
    assert.equal(missingRejectionReason.status, 400);

    const activatedNextStage = await Stage.findById(nextStage.body._id);
    assert.equal(activatedNextStage.status, 'active');
    const gallery = await request(app).get('/api/recipient/gallery').set(recipientHeaders);
    assert.equal(gallery.status, 200);
    assertExpiringPrivateUrl(gallery.body.media[0].secureUrl);
    response = await request(app).get(`/api/recipient/media/${media._id}/download`).set(recipientHeaders);
    assert.equal(response.status, 403);
    response = await request(app).patch(`/api/admin/media/${media._id}/download`).set(adminHeaders).send({ allowed: true });
    assert.equal(response.status, 200);
    response = await request(app).get(`/api/recipient/media/${media._id}/download`).set(recipientHeaders);
    assert.equal(response.status, 302);
    assertExpiringPrivateUrl(response.headers.location);

    response = await request(app).post('/api/admin/final-film').set(adminHeaders).send({
      journeyId, timeline: [{ mediaAsset: 'invalid-id' }]
    });
    assert.equal(response.status, 400);
    response = await request(app).post('/api/admin/final-film').set(adminHeaders).send({
      journeyId, timeline: [{ mediaAsset: String(media._id), order: 0, title: 'First memory' }]
    });
    assert.equal(response.status, 201);
    assert.equal(response.body.exportStatus, 'manifest_ready');
    response = await request(app).post(`/api/admin/final-film/${journeyId}/publish`).set(adminHeaders).send({ mediaAssetId: 'invalid-id' });
    assert.equal(response.status, 400);
    response = await request(app).get('/api/recipient/final-film').set(recipientHeaders);
    assert.equal(response.status, 403);
    response = await request(app).post(`/api/admin/final-film/${journeyId}/publish`).set(adminHeaders)
      .send({ mediaAssetId: String(media._id) });
    assert.equal(response.status, 409);

    const renderedMedia = await MediaAsset.create({
      journey: journeyId, owner: adminId, cloudinaryPublicId: `integration/${crypto.randomUUID()}`,
      resourceType: 'video', format: 'mp4', durationSeconds: 8, purpose: 'final-film', approvalStatus: 'approved',
      secureUrl: 'https://res.cloudinary.com/test-cloud/video/authenticated/final.mp4', title: 'Synthetic final film'
    });
    await Stage.updateMany({ journey: journeyId }, { $set: { status: 'completed' } });
    response = await request(app).post(`/api/admin/final-film/${journeyId}/publish`).set(adminHeaders)
      .send({ mediaAssetId: String(renderedMedia._id) });
    assert.equal(response.status, 200);
    assert.equal(response.body.film.exportStatus, 'completed');
    response = await request(app).get('/api/recipient/final-film').set(recipientHeaders);
    assert.equal(response.status, 200);
    assert.equal(response.body.film.renderedAsset.title, 'Synthetic final film');
    assertExpiringPrivateUrl(response.body.film.renderedAsset.secureUrl);
    const finalRevealJourney = await request(app).get('/api/recipient/journey').set(recipientHeaders);
    assert.equal(finalRevealJourney.body.journey.finalRevealAvailable, true);
    assert.ok(await Notification.exists({ user: recipientId, title: 'Your final reveal is ready' }));
    const revealNotification = await Notification.findOne({ user: recipientId, journey: journeyId, type: 'final_reveal_ready' });
    assert.ok(revealNotification);
    assert.equal(revealNotification.destination.path, '/recipient/final-reveal');
    assert.equal(revealNotification.destination.query.journeyId, String(journeyId));

    const giftHuntUnauthorized = await request(app).get(`/api/admin/gift-hunt/${journeyId}`);
    assert.equal(giftHuntUnauthorized.status, 401);
    const giftHuntWrongRole = await request(app).get(`/api/admin/gift-hunt/${journeyId}`).set(recipientHeaders);
    assert.equal(giftHuntWrongRole.status, 403);
    let giftHuntResponse = await request(app).post(`/api/admin/gift-hunt/${journeyId}`).set(adminHeaders).send({});
    assert.equal(giftHuntResponse.status, 201);
    let giftEntries = giftHuntResponse.body.hunt.gifts;
    assert.equal(giftEntries.length, 7);

    const extraGift = await request(app).post(`/api/admin/gift-hunt/${journeyId}/gifts`).set(adminHeaders);
    assert.equal(extraGift.status, 201);
    assert.equal(extraGift.body.hunt.gifts.length, 8);
    const removedExtraGift = await request(app).delete(`/api/admin/gift-hunt/${journeyId}/gifts/${extraGift.body.hunt.gifts[7]._id}`).set(adminHeaders);
    assert.equal(removedExtraGift.status, 200);
    assert.equal(removedExtraGift.body.hunt.gifts.filter(gift => gift.active).length, 7);

    const giftOrder = giftEntries.map(gift => String(gift._id));
    [giftOrder[1], giftOrder[2]] = [giftOrder[2], giftOrder[1]];
    giftHuntResponse = await request(app).post(`/api/admin/gift-hunt/${journeyId}/reorder`).set(adminHeaders).send({ giftIds: giftOrder });
    assert.equal(giftHuntResponse.status, 200);
    giftEntries = giftHuntResponse.body.hunt.gifts;
    assert.deepEqual(giftEntries.map(gift => gift.number), [1, 2, 3, 4, 5, 6, 7]);
    assert.equal(String(giftEntries[1]._id), giftOrder[1]);

    for (const [index, gift] of giftEntries.entries()) {
      const note = gift.notes[0];
      const savedGift = await request(app).patch(`/api/admin/gift-hunt/${journeyId}/gifts/${gift._id}`).set(adminHeaders).send({
        name: `Synthetic gift ${index + 1}`,
        privateLocation: `SYNTHETIC_PRIVATE_LOCATION_${index + 1}`,
        clue: `Synthetic clue ${index + 1}`,
        hint: `Synthetic hint ${index + 1}`,
        nextClue: index < giftEntries.length - 1 ? `Synthetic next clue ${index + 1}` : '',
        photoProofRequired: index === 3,
        ownerApprovalRequired: index !== 4,
        unlockMode: index === 1 ? 'manual' : 'automatic',
        notes: [{
          _id: String(note._id),
          heading: `Synthetic chit ${index + 1}`,
          message: `Synthetic personal message ${index + 1}`,
          signature: 'Test Owner',
          revealCondition: index === 1 ? 'on_discovery' : 'on_unlock'
        }]
      });
      assert.equal(savedGift.status, 200);
    }

    const firstGiftId = String(giftEntries[0]._id);
    const firstNoteId = String(giftEntries[0].notes[0]._id);
    const previewSignature = await request(app).post(`/api/admin/gift-hunt/${journeyId}/upload-signature`).set(adminHeaders)
      .send({ giftId: firstGiftId, purpose: 'gift-preview' });
    assert.equal(previewSignature.status, 200);
    const previewFolder = previewSignature.body.folder;
    const previewConfirmation = await withSyntheticCloudinaryAsset(previewFolder, previewSignature.body.publicId, () =>
      request(app).post(`/api/admin/gift-hunt/${journeyId}/media/confirm`).set(adminHeaders).send({
        giftId: firstGiftId, purpose: 'gift-preview', publicId: previewSignature.body.publicId, resourceType: 'image'
      }));
    assert.equal(previewConfirmation.status, 201);
    assertExpiringPrivateUrl(previewConfirmation.body.media.secureUrl);

    const noteSignature = await request(app).post(`/api/admin/gift-hunt/${journeyId}/upload-signature`).set(adminHeaders)
      .send({ giftId: firstGiftId, noteId: firstNoteId, purpose: 'gift-note' });
    assert.equal(noteSignature.status, 200);
    const noteConfirmation = await withSyntheticCloudinaryAsset(noteSignature.body.folder, noteSignature.body.publicId, () =>
      request(app).post(`/api/admin/gift-hunt/${journeyId}/media/confirm`).set(adminHeaders).send({
        giftId: firstGiftId, noteId: firstNoteId, purpose: 'gift-note', publicId: noteSignature.body.publicId, resourceType: 'image'
      }));
    assert.equal(noteConfirmation.status, 201);
    assertExpiringPrivateUrl(noteConfirmation.body.media.secureUrl);

    const configuredHunt = await request(app).patch(`/api/admin/gift-hunt/${journeyId}`).set(adminHeaders).send({
      finalMessage: 'Synthetic treasure hunt complete.',
      finalReveal: { title: 'Synthetic final surprise', message: 'A final synthetic reveal.', target: 'final-film' },
      status: 'published'
    });
    assert.equal(configuredHunt.status, 200);
    const recipientJourneyWithPublishedHunt = await request(app).get('/api/recipient/journey').set(recipientHeaders);
    assert.equal(recipientJourneyWithPublishedHunt.body.journey.giftHuntStatus, 'published');
    const pausedHunt = await request(app).patch(`/api/admin/gift-hunt/${journeyId}`).set(adminHeaders).send({ status: 'paused' });
    assert.equal(pausedHunt.status, 200);
    const recipientJourneyWithPausedHunt = await request(app).get('/api/recipient/journey').set(recipientHeaders);
    assert.equal(recipientJourneyWithPausedHunt.body.journey.giftHuntStatus, 'paused');
    const pausedRecipientView = await request(app).get('/api/recipient/gift-hunt').set(recipientHeaders);
    assert.equal(pausedRecipientView.status, 403);
    const resumedHunt = await request(app).patch(`/api/admin/gift-hunt/${journeyId}`).set(adminHeaders).send({ status: 'published' });
    assert.equal(resumedHunt.status, 200);
    const adminGiftView = await request(app).get(`/api/admin/gift-hunt/${journeyId}`).set(adminHeaders);
    assert.equal(adminGiftView.status, 200);
    assert.equal(adminGiftView.body.hunt.gifts[0].privateLocation, 'SYNTHETIC_PRIVATE_LOCATION_1');
    assertExpiringPrivateUrl(adminGiftView.body.hunt.gifts[0].previewMedia.secureUrl);
    const recipientPreview = await request(app).get(`/api/admin/gift-hunt/${journeyId}/gifts/${firstGiftId}/preview`).set(adminHeaders);
    assert.equal(recipientPreview.status, 200);
    assert.equal(recipientPreview.body.gift.privateLocation, undefined);
    assert.equal(recipientPreview.body.gift.nextClue, undefined);

    const recipientGiftView = await request(app).get('/api/recipient/gift-hunt').set(recipientHeaders);
    assert.equal(recipientGiftView.status, 200);
    assert.equal(recipientGiftView.body.gifts.length, 1);
    assert.equal(recipientGiftView.body.gifts[0].clue, 'Synthetic clue 1');
    assert.equal(recipientGiftView.body.gifts[0].privateLocation, undefined);
    assert.equal(recipientGiftView.body.gifts[0].nextClue, undefined);
    assertExpiringPrivateUrl(recipientGiftView.body.gifts[0].previewImageUrl);
    assertExpiringPrivateUrl(recipientGiftView.body.gifts[0].notes[0].handwrittenImageUrl);
    assert.equal(JSON.stringify(recipientGiftView.body).includes('SYNTHETIC_PRIVATE_LOCATION_'), false);

    const prematureFinalFilm = await request(app).get('/api/recipient/final-film').set(recipientHeaders);
    assert.equal(prematureFinalFilm.status, 403);
    const secondGiftId = String(giftEntries[1]._id);
    const prematureGiftConfirmation = await request(app).post(`/api/recipient/gift-hunt/${secondGiftId}/confirm`)
      .set(recipientHeaders).send({});
    assert.equal(prematureGiftConfirmation.status, 403);
    const prematureManualUnlock = await request(app).post(`/api/admin/gift-hunt/${journeyId}/gifts/${secondGiftId}/unlock`).set(adminHeaders);
    assert.equal(prematureManualUnlock.status, 409);

    const firstConfirmation = await request(app).post(`/api/recipient/gift-hunt/${firstGiftId}/confirm`).set(recipientHeaders).send({});
    assert.equal(firstConfirmation.status, 201);
    assert.equal(firstConfirmation.body.discovery.status, 'pending_review');
    const giftReviewNotice = await Notification.findOne({
      user: adminId, journey: journeyId, type: 'gift_discovery_review',
      relatedRecordId: firstConfirmation.body.discovery._id
    });
    assert.ok(giftReviewNotice);
    assert.equal(giftReviewNotice.destination.section, 'gift-map');
    assert.equal(giftReviewNotice.destination.query.giftId, firstGiftId);
    const duplicateGiftConfirmation = await request(app).post(`/api/recipient/gift-hunt/${firstGiftId}/confirm`).set(recipientHeaders).send({});
    assert.equal(duplicateGiftConfirmation.status, 409);
    const firstApproved = await request(app).post(`/api/admin/gift-hunt/${journeyId}/discoveries/${firstConfirmation.body.discovery._id}/review`)
      .set(adminHeaders).send({ status: 'approved', message: 'Synthetic approval.' });
    assert.equal(firstApproved.status, 200);
    const giftResultNotice = await Notification.findOne({
      user: recipientId, journey: journeyId, type: 'gift_discovery_result',
      relatedRecordId: firstConfirmation.body.discovery._id
    });
    assert.ok(giftResultNotice);
    assert.equal(giftResultNotice.destination.query.giftId, firstGiftId);
    const beforeManualUnlock = await request(app).get('/api/recipient/gift-hunt').set(recipientHeaders);
    assert.equal(beforeManualUnlock.body.gifts.length, 1);
    assert.equal(beforeManualUnlock.body.gifts[0].nextClue, undefined);
    assert.equal(beforeManualUnlock.body.waitingForManualUnlock, true);
    const reorderedAfterDiscovery = await request(app).post(`/api/admin/gift-hunt/${journeyId}/reorder`).set(adminHeaders).send({ giftIds: giftOrder });
    assert.equal(reorderedAfterDiscovery.status, 409);

    const manualUnlock = await request(app).post(`/api/admin/gift-hunt/${journeyId}/gifts/${secondGiftId}/unlock`).set(adminHeaders);
    assert.equal(manualUnlock.status, 200);
    let unlockedGifts = await request(app).get('/api/recipient/gift-hunt').set(recipientHeaders);
    assert.equal(unlockedGifts.body.gifts.length, 2);
    assert.equal(unlockedGifts.body.gifts[0].nextClue, 'Synthetic next clue 1');
    assert.equal(unlockedGifts.body.gifts[1].clue, 'Synthetic clue 2');
    assert.equal(unlockedGifts.body.gifts[1].notes.length, 0);

    const secondConfirmation = await request(app).post(`/api/recipient/gift-hunt/${secondGiftId}/confirm`).set(recipientHeaders).send({});
    assert.equal(secondConfirmation.status, 201);
    const secondRejected = await request(app).post(`/api/admin/gift-hunt/${journeyId}/discoveries/${secondConfirmation.body.discovery._id}/review`)
      .set(adminHeaders).send({ status: 'rejected', message: 'Synthetic retry requested.' });
    assert.equal(secondRejected.status, 200);
    unlockedGifts = await request(app).get('/api/recipient/gift-hunt').set(recipientHeaders);
    assert.equal(unlockedGifts.body.gifts[1].discovery.status, 'rejected');
    assert.equal(unlockedGifts.body.gifts[1].notes.length, 0);
    const secondResubmission = await request(app).post(`/api/recipient/gift-hunt/${secondGiftId}/confirm`).set(recipientHeaders).send({});
    assert.equal(secondResubmission.status, 201);
    assert.equal(secondResubmission.body.discovery.status, 'pending_review');
    const secondApproved = await request(app).post(`/api/admin/gift-hunt/${journeyId}/discoveries/${secondResubmission.body.discovery._id}/review`)
      .set(adminHeaders).send({ status: 'approved', message: 'Synthetic approval after retry.' });
    assert.equal(secondApproved.status, 200);
    unlockedGifts = await request(app).get('/api/recipient/gift-hunt').set(recipientHeaders);
    assert.equal(unlockedGifts.body.gifts[1].notes[0].message, 'Synthetic personal message 2');
    assert.equal(unlockedGifts.body.gifts[2].clue, 'Synthetic clue 3');

    const thirdGiftId = String(giftEntries[2]._id);
    const thirdConfirmation = await request(app).post(`/api/recipient/gift-hunt/${thirdGiftId}/confirm`).set(recipientHeaders).send({});
    assert.equal(thirdConfirmation.status, 201);
    const thirdApproved = await request(app).post(`/api/admin/gift-hunt/${journeyId}/discoveries/${thirdConfirmation.body.discovery._id}/review`)
      .set(adminHeaders).send({ status: 'approved' });
    assert.equal(thirdApproved.status, 200);

    const fourthGiftId = String(giftEntries[3]._id);
    const missingGiftProof = await request(app).post(`/api/recipient/gift-hunt/${fourthGiftId}/confirm`).set(recipientHeaders).send({});
    assert.equal(missingGiftProof.status, 400);
    const proofSignature = await request(app).post(`/api/recipient/gift-hunt/${fourthGiftId}/upload-signature`).set(recipientHeaders);
    assert.equal(proofSignature.status, 200);
    assert.match(proofSignature.body.folder, new RegExp(`recipient-${recipientId}/gift-hunt/gift-${fourthGiftId}/gift-proof`));
    const oversizedProof = await withSyntheticCloudinaryAsset(proofSignature.body.folder, proofSignature.body.publicId, () =>
      request(app).post(`/api/recipient/gift-hunt/${fourthGiftId}/media/confirm`).set(recipientHeaders).send({
        publicId: proofSignature.body.publicId, resourceType: 'image'
      }), { bytes: 10 * 1024 * 1024 + 1 });
    assert.equal(oversizedProof.status, 413);
    const unsupportedProof = await withSyntheticCloudinaryAsset(proofSignature.body.folder, proofSignature.body.publicId, () =>
      request(app).post(`/api/recipient/gift-hunt/${fourthGiftId}/media/confirm`).set(recipientHeaders).send({
        publicId: proofSignature.body.publicId, resourceType: 'image'
      }), { format: 'svg' });
    assert.equal(unsupportedProof.status, 415);
    const proofUpload = await withSyntheticCloudinaryAsset(proofSignature.body.folder, proofSignature.body.publicId, () =>
      request(app).post(`/api/recipient/gift-hunt/${fourthGiftId}/media/confirm`).set(recipientHeaders).send({
        publicId: proofSignature.body.publicId, resourceType: 'image'
      }));
    assert.equal(proofUpload.status, 201);
    const wrongGiftProof = await MediaAsset.create({
      journey: journeyId, giftItem: giftEntries[4]._id, owner: recipientId,
      cloudinaryPublicId: `integration/${crypto.randomUUID()}`, resourceType: 'image',
      format: 'png', purpose: 'gift-proof', approvalStatus: 'pending'
    });
    const rejectedWrongGiftProof = await request(app).post(`/api/recipient/gift-hunt/${fourthGiftId}/confirm`).set(recipientHeaders)
      .send({ proofMediaId: String(wrongGiftProof._id) });
    assert.equal(rejectedWrongGiftProof.status, 400);
    const fourthConfirmation = await request(app).post(`/api/recipient/gift-hunt/${fourthGiftId}/confirm`).set(recipientHeaders)
      .send({ proofMediaId: String(proofUpload.body.mediaId) });
    assert.equal(fourthConfirmation.status, 201);
    const fourthHistory = await request(app).get(`/api/admin/gift-hunt/${journeyId}/history`).set(adminHeaders);
    const fourthDiscovery = fourthHistory.body.discoveries.find(item => String(item._id) === String(fourthConfirmation.body.discovery._id));
    assertExpiringPrivateUrl(fourthDiscovery.proofMedia.secureUrl);
    const fourthApproved = await request(app).post(`/api/admin/gift-hunt/${journeyId}/discoveries/${fourthConfirmation.body.discovery._id}/review`)
      .set(adminHeaders).send({ status: 'approved' });
    assert.equal(fourthApproved.status, 200);

    const fifthGiftId = String(giftEntries[4]._id);
    const fifthConfirmation = await request(app).post(`/api/recipient/gift-hunt/${fifthGiftId}/confirm`).set(recipientHeaders).send({});
    assert.equal(fifthConfirmation.status, 201);
    assert.equal(fifthConfirmation.body.discovery.status, 'discovered');

    for (const gift of giftEntries.slice(5)) {
      const confirmation = await request(app).post(`/api/recipient/gift-hunt/${gift._id}/confirm`).set(recipientHeaders).send({});
      assert.equal(confirmation.status, 201);
      assert.equal(confirmation.body.discovery.status, 'pending_review');
      const approved = await request(app).post(`/api/admin/gift-hunt/${journeyId}/discoveries/${confirmation.body.discovery._id}/review`)
        .set(adminHeaders).send({ status: 'approved' });
      assert.equal(approved.status, 200);
    }
    const completedGiftHunt = await request(app).get('/api/recipient/gift-hunt').set(recipientHeaders);
    assert.equal(completedGiftHunt.status, 200);
    assert.equal(completedGiftHunt.body.completed, true);
    assert.equal(completedGiftHunt.body.progress.completed, 7);
    assert.equal(completedGiftHunt.body.hunt.finalReveal.available, true);
    assert.equal(completedGiftHunt.body.hunt.finalReveal.target, 'final-film');
    const unlockedFinalFilm = await request(app).get('/api/recipient/final-film').set(recipientHeaders);
    assert.equal(unlockedFinalFilm.status, 200);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const postCompletionAttempt = await request(app).post(`/api/recipient/gift-hunt/${String(giftEntries[6]._id)}/confirm`)
        .set(recipientHeaders).send({});
      assert.equal(postCompletionAttempt.status, 409);
    }
    const rateLimitedGiftConfirmation = await request(app).post(`/api/recipient/gift-hunt/${String(giftEntries[6]._id)}/confirm`)
      .set(recipientHeaders).send({});
    assert.equal(rateLimitedGiftConfirmation.status, 429);

    response = await request(app).post('/api/admin/stage-templates').set(adminHeaders).send({
      name: 'Integration template',
      type: 'mixed',
      config: {
        experience: { theme: 'rose', blocks: [{ id: 'one', type: 'surprise_reveal' }] },
        letter: { greeting: 'Hello', highlights: ['A favorite day'] },
        quiz: {
          questions: [{ prompt: 'Match', type: 'pair_matching', answer: ['a:b'], acceptedAnswers: ['a:b'] }],
          settings: { enableHints: true }
        },
        memory: { minimumPhotos: 2 },
        completionRules: { requireLetterRead: true }
      }
    });
    assert.equal(response.status, 201);
    const templateId = response.body.template._id;
    stageTemplateIds.push(templateId);
    assert.equal(response.body.template.config.experience.theme, 'rose');
    const listedTemplates = await request(app).get('/api/admin/stage-templates').set(adminHeaders);
    assert.ok(listedTemplates.body.templates.some(template => String(template._id) === String(templateId)));

    const duplicateTemplate = await request(app).post(`/api/admin/stage-templates/${templateId}/duplicate`).set(adminHeaders);
    assert.equal(duplicateTemplate.status, 201);
    stageTemplateIds.push(duplicateTemplate.body.template._id);
    assert.equal(duplicateTemplate.body.template.name, 'Integration template (copy)');
    const renamedTemplate = await request(app).patch(`/api/admin/stage-templates/${duplicateTemplate.body.template._id}`)
      .set(adminHeaders).send({ name: 'Updated template', archived: true });
    assert.equal(renamedTemplate.status, 200);
    assert.equal(renamedTemplate.body.template.archived, true);

    const invalidTemplateConfig = await request(app).post('/api/admin/stage-templates').set(adminHeaders).send({
      name: 'Invalid config', type: 'story', config: { experience: { theme: 'neon' } }
    });
    assert.equal(invalidTemplateConfig.status, 400);
    const invalidStageConfig = await request(app).patch(`/api/admin/stages/${nextStage.body._id}`)
      .set(adminHeaders).send({ experience: { theme: 'neon' } });
    assert.equal(invalidStageConfig.status, 400);

    const originalCoverMediaId = new mongoose.Types.ObjectId();
    const originalLetterMediaId = new mongoose.Types.ObjectId();
    await Stage.updateOne({ _id: nextStage.body._id }, {
      $set: { coverMedia: originalCoverMediaId, 'letter.imageMedia': originalLetterMediaId }
    });
    const applyTargetBefore = await Stage.findById(nextStage.body._id);
    const originalNumber = applyTargetBefore.number;
    const originalStatus = applyTargetBefore.status;
    await LetterProgress.create({
      journey: journeyId, stage: applyTargetBefore._id, recipient: recipientId, scrollProgress: 64
    });
    const appliedTemplate = await request(app).post(`/api/admin/stage-templates/${templateId}/apply`)
      .set(adminHeaders).send({ stageId: String(nextStage.body._id) });
    assert.equal(appliedTemplate.status, 200);
    assert.equal(appliedTemplate.body.stage.type, 'mixed');
    assert.equal(appliedTemplate.body.stage.status, originalStatus);
    assert.equal(appliedTemplate.body.stage.number, originalNumber);
    assert.equal(String(appliedTemplate.body.stage.coverMedia), String(originalCoverMediaId));
    assert.equal(String(appliedTemplate.body.stage.letter.imageMedia), String(originalLetterMediaId));
    assert.equal(appliedTemplate.body.stage.experience.theme, 'rose');
    assert.equal(appliedTemplate.body.stage.quiz.questions[0].gradingMode, 'manual');
    assert.equal(await LetterProgress.countDocuments({ stage: applyTargetBefore._id, recipient: recipientId }), 1);

    const otherOwner = await User.create({
      name: 'Other template owner', email: `template-owner-${crypto.randomUUID()}@example.invalid`,
      passwordHash: 'test-hash', role: 'recipient'
    });
    secondaryUserId = otherOwner._id;
    const otherOwnerToken = jwt.sign(
      { id: String(otherOwner._id), name: otherOwner.name, email: otherOwner.email, role: 'admin' },
      process.env.JWT_SECRET, { expiresIn: '10m' }
    );
    const otherOwnerHeaders = { Authorization: `Bearer ${otherOwnerToken}` };
    const otherOwnerTemplateList = await request(app).get('/api/admin/stage-templates').set(otherOwnerHeaders);
    assert.equal(otherOwnerTemplateList.body.templates.length, 0);
    const unauthorizedTemplatePatch = await request(app).patch(`/api/admin/stage-templates/${templateId}`)
      .set(otherOwnerHeaders).send({ name: 'Takeover' });
    assert.equal(unauthorizedTemplatePatch.status, 404);
    const unauthorizedTemplateDuplicate = await request(app).post(`/api/admin/stage-templates/${templateId}/duplicate`).set(otherOwnerHeaders);
    assert.equal(unauthorizedTemplateDuplicate.status, 404);
    const unauthorizedTemplateApply = await request(app).post(`/api/admin/stage-templates/${templateId}/apply`)
      .set(otherOwnerHeaders).send({ stageId: String(nextStage.body._id) });
    assert.equal(unauthorizedTemplateApply.status, 404);
    const unauthorizedTemplateDelete = await request(app).delete(`/api/admin/stage-templates/${templateId}`).set(otherOwnerHeaders);
    assert.equal(unauthorizedTemplateDelete.status, 404);

    const archived = await request(app).delete(`/api/admin/stage-templates/${templateId}`).set(adminHeaders);
    assert.equal(archived.status, 200);
    assert.equal(archived.body.template.archived, true);
    const defaultTemplateList = await request(app).get('/api/admin/stage-templates').set(adminHeaders);
    assert.equal(defaultTemplateList.body.templates.some(template => String(template._id) === String(templateId)), false);
    const archivedTemplateList = await request(app).get('/api/admin/stage-templates?includeArchived=true').set(adminHeaders);
    assert.equal(archivedTemplateList.body.templates.some(template => String(template._id) === String(templateId)), true);
    const archivedTemplateApply = await request(app).post(`/api/admin/stage-templates/${templateId}/apply`)
      .set(adminHeaders).send({ stageId: String(nextStage.body._id) });
    assert.equal(archivedTemplateApply.status, 409);

    const automaticStage = await Stage.create({
      journey: journeyId, number: 90, title: 'Automatic completion test', type: 'mixed', status: 'active',
      letter: { paragraphs: ['A required note.'], requiredReadingSeconds: 0 },
      quiz: { questions: [{ prompt: 'Pass', type: 'true_false', answer: true }] },
      memory: { minimumPhotos: 1, minimumVideos: 1, captionsRequired: true, descriptionsRequired: true },
      completionRules: {
        requireLetterRead: true, requireQuizPassed: true, requiredUploads: 2,
        minimumApprovedParticipants: 1, requireCreatorApproval: false
      }
    });
    const afterAutomaticStage = await Stage.create({
      journey: journeyId, number: 91, title: 'After automatic completion', type: 'story', status: 'locked'
    });
    const automaticSubmitPath = `/api/recipient/stages/${automaticStage._id}/submit`;
    response = await request(app).post(automaticSubmitPath).set(recipientHeaders).send({ media: [] });
    assert.equal(response.status, 400);
    await LetterProgress.create({
      journey: journeyId, stage: automaticStage._id, recipient: recipientId, markedRead: true
    });
    response = await request(app).post(automaticSubmitPath).set(recipientHeaders).send({ media: [] });
    assert.equal(response.status, 400);
    await QuizAttempt.create({
      journey: journeyId, stage: automaticStage._id, recipient: recipientId, passed: true
    });
    response = await request(app).post(automaticSubmitPath).set(recipientHeaders).send({ media: [] });
    assert.equal(response.status, 400);
    const automaticMedia = await MediaAsset.create({
      journey: journeyId, stage: automaticStage._id, owner: recipientId,
      cloudinaryPublicId: `integration/${crypto.randomUUID()}`, resourceType: 'image', format: 'png'
    });
    const automaticVideo = await MediaAsset.create({
      journey: journeyId, stage: automaticStage._id, owner: recipientId,
      cloudinaryPublicId: `integration/${crypto.randomUUID()}`, resourceType: 'video', format: 'webm'
    });
    response = await request(app).post(automaticSubmitPath).set(recipientHeaders)
      .send({ media: [{ mediaId: String(automaticVideo._id), caption: 'Video', description: 'Video memory' }] });
    assert.equal(response.status, 400);
    response = await request(app).post(automaticSubmitPath).set(recipientHeaders)
      .send({ media: [{ mediaId: String(automaticMedia._id), caption: 'Photo', description: 'Photo memory' }] });
    assert.equal(response.status, 400);
    response = await request(app).post(automaticSubmitPath).set(recipientHeaders)
      .send({ media: [String(automaticMedia._id), String(automaticVideo._id)] });
    assert.equal(response.status, 400);
    response = await request(app).post(automaticSubmitPath).set(recipientHeaders)
      .send({ media: [
        { mediaId: String(automaticMedia._id), caption: 'Photo' },
        { mediaId: String(automaticVideo._id), caption: 'Video' }
      ] });
    assert.equal(response.status, 400);
    const completeMedia = [
      { mediaId: String(automaticMedia._id), caption: 'Photo', description: 'Photo memory' },
      { mediaId: String(automaticVideo._id), caption: 'Video', description: 'Video memory' }
    ];
    response = await request(app).post(automaticSubmitPath).set(recipientHeaders).send({ media: completeMedia });
    assert.equal(response.status, 400);
    await FamilyParticipant.create({
      journey: journeyId, stage: automaticStage._id, name: 'Approved participant',
      normalizedName: 'approved participant', consentConfirmed: true, status: 'approved'
    });
    const automaticSubmission = await request(app).post(automaticSubmitPath).set(recipientHeaders)
      .send({ media: completeMedia });
    assert.equal(automaticSubmission.status, 201);
    assert.equal(automaticSubmission.body.status, 'approved');
    assert.deepEqual(automaticSubmission.body.history.map(item => item.status), ['submitted', 'approved']);
    assert.equal(automaticSubmission.body.mediaMetadata.length, 2);
    assert.equal((await Stage.findById(automaticStage._id)).status, 'completed');
    assert.equal((await Stage.findById(afterAutomaticStage._id)).status, 'active');
    assert.equal((await MediaAsset.findById(automaticMedia._id)).approvalStatus, 'approved');

    const replay = await request(app).post(`/api/invitations/${invitationToken}/scan`).set('X-Forwarded-For', '198.51.100.14');
    assert.equal(replay.status, 409);

    const journeyForDeletion = await Journey.create({
      title: 'Journey Deletion Integration Test',
      recipientName: 'Test Recipient',
      admin: adminId,
      status: 'active',
      publicationStatus: 'published'
    });
    deleteJourneyId = journeyForDeletion._id;
    const deletionStage = await Stage.create({
      journey: deleteJourneyId,
      number: 1,
      title: 'Deletion test chapter',
      status: 'active'
    });
    const deletionQr = await QRInvitation.create({
      journey: deleteJourneyId,
      tokenHash: crypto.createHash('sha256').update(crypto.randomUUID()).digest('hex'),
      verificationCodeHash: crypto.createHash('sha256').update(crypto.randomUUID()).digest('hex')
    });
    const deletionMedia = await MediaAsset.create({
      journey: deleteJourneyId,
      stage: deletionStage._id,
      owner: adminId,
      cloudinaryPublicId: `integration/delete-${crypto.randomUUID()}`,
      resourceType: 'image',
      purpose: 'memory'
    });
    const deletionGiftHunt = await GiftHunt.create({ journey: deleteJourneyId, admin: adminId });
    const deletionGiftId = new mongoose.Types.ObjectId();
    await Promise.all([
      JourneyProgress.create({ journey: deleteJourneyId, recipient: recipientId }),
      ChapterProgress.create({ journey: deleteJourneyId, chapter: deletionStage._id, recipient: recipientId }),
      ChapterUnlockException.create({
        recipientId, journeyId: deleteJourneyId, chapterId: deletionStage._id,
        invitationId: deletionQr._id, expiresAt: new Date(Date.now() + 60_000)
      }),
      Submission.create({ journey: deleteJourneyId, stage: deletionStage._id, recipient: recipientId }),
      Notification.create({ user: adminId, title: 'Deletion test notification', journey: deleteJourneyId, stage: deletionStage._id }),
      HelpConversation.create({ journey: deleteJourneyId, recipient: recipientId }),
      LetterProgress.create({ journey: deleteJourneyId, stage: deletionStage._id, recipient: recipientId }),
      QuizAttempt.create({ journey: deleteJourneyId, stage: deletionStage._id, recipient: recipientId }),
      FamilyParticipant.create({
        journey: deleteJourneyId, stage: deletionStage._id, name: 'Delete Test',
        normalizedName: 'delete test', consentConfirmed: true
      }),
      FinalFilm.create({ journey: deleteJourneyId }),
      JourneySession.create({ journey: deleteJourneyId, recipient: recipientId }),
      GiftDiscovery.create({
        hunt: deletionGiftHunt._id, journey: deleteJourneyId, giftId: deletionGiftId,
        recipient: recipientId, status: 'discovered', confirmedAt: new Date()
      })
    ]);
    const originalCloudinaryDestroy = cloudinary.uploader.destroy;
    let cloudinaryDeleteCount = 0;
    cloudinary.uploader.destroy = async (publicId, options) => {
      assert.equal(publicId, deletionMedia.cloudinaryPublicId);
      assert.deepEqual(options, { resource_type: 'image', type: 'authenticated', invalidate: true });
      cloudinaryDeleteCount += 1;
      return { result: 'ok' };
    };
    let deletedJourney;
    try {
      deletedJourney = await request(app).delete(`/api/admin/journeys/${deleteJourneyId}`).set(adminHeaders);
    } finally {
      cloudinary.uploader.destroy = originalCloudinaryDestroy;
    }
    assert.equal(deletedJourney.status, 200);
    assert.equal(deletedJourney.body.deleted, true);
    assert.equal(deletedJourney.body.mediaDeleted, 1);
    assert.equal(cloudinaryDeleteCount, 1);
    const deletionCounts = await Promise.all([
      Journey.countDocuments({ _id: deleteJourneyId }),
      Stage.countDocuments({ journey: deleteJourneyId }),
      JourneyProgress.countDocuments({ journey: deleteJourneyId }),
      ChapterProgress.countDocuments({ journey: deleteJourneyId }),
      QRInvitation.countDocuments({ journey: deleteJourneyId }),
      ChapterUnlockException.countDocuments({ journeyId: deleteJourneyId }),
      Submission.countDocuments({ journey: deleteJourneyId }),
      Notification.countDocuments({ journey: deleteJourneyId }),
      HelpConversation.countDocuments({ journey: deleteJourneyId }),
      LetterProgress.countDocuments({ journey: deleteJourneyId }),
      QuizAttempt.countDocuments({ journey: deleteJourneyId }),
      FamilyParticipant.countDocuments({ journey: deleteJourneyId }),
      MediaAsset.countDocuments({ journey: deleteJourneyId }),
      FinalFilm.countDocuments({ journey: deleteJourneyId }),
      JourneySession.countDocuments({ journey: deleteJourneyId }),
      GiftHunt.countDocuments({ journey: deleteJourneyId }),
      GiftDiscovery.countDocuments({ journey: deleteJourneyId })
    ]);
    assert.deepEqual(deletionCounts, Array(deletionCounts.length).fill(0));
    const deletedAgain = await request(app).delete(`/api/admin/journeys/${deleteJourneyId}`).set(adminHeaders);
    assert.equal(deletedAgain.status, 404);

    console.log('Atlas integration: journey, privacy-safe gift hunt, hidden clues, manual unlock, proof, review/resubmission, final reveal and cleanup passed.');
  } finally {
    if (deleteJourneyId) {
      await Promise.all([
        GiftDiscovery.deleteMany({ journey: deleteJourneyId }),
        GiftHunt.deleteMany({ journey: deleteJourneyId }),
        ChapterUnlockException.deleteMany({ journeyId: deleteJourneyId }),
        HelpConversation.deleteMany({ journey: deleteJourneyId }),
        JourneySession.deleteMany({ journey: deleteJourneyId }),
        JourneyProgress.deleteMany({ journey: deleteJourneyId }),
        ChapterProgress.deleteMany({ journey: deleteJourneyId }),
        LetterProgress.deleteMany({ journey: deleteJourneyId }),
        QuizAttempt.deleteMany({ journey: deleteJourneyId }),
        FamilyParticipant.deleteMany({ journey: deleteJourneyId }),
        MediaAsset.deleteMany({ journey: deleteJourneyId }),
        Submission.deleteMany({ journey: deleteJourneyId }),
        QRInvitation.deleteMany({ journey: deleteJourneyId }),
        Notification.deleteMany({ journey: deleteJourneyId }),
        FinalFilm.deleteMany({ journey: deleteJourneyId }),
        Stage.deleteMany({ journey: deleteJourneyId }),
        Journey.deleteOne({ _id: deleteJourneyId })
      ]);
    }
    if (journeyId) {
      await Promise.all([
        StageTemplate.deleteMany({ _id: { $in: stageTemplateIds } }),
        GiftDiscovery.deleteMany({ journey: journeyId }),
        GiftHunt.deleteMany({ journey: journeyId }),
        ChapterUnlockException.deleteMany({ journeyId: journeyId }),
        HelpConversation.deleteMany({ journey: journeyId }),
        JourneySession.deleteMany({ journey: journeyId }),
        LetterProgress.deleteMany({ journey: journeyId }),
        QuizAttempt.deleteMany({ journey: journeyId }),
        FamilyParticipant.deleteMany({ journey: journeyId }),
        MediaAsset.deleteMany({ journey: journeyId }),
        Submission.deleteMany({ journey: journeyId }),
        QRInvitation.deleteMany({ journey: journeyId }),
        Stage.deleteMany({ journey: journeyId }),
        FinalFilm.deleteMany({ journey: journeyId }),
        Journey.deleteOne({ _id: journeyId })
      ]);
    }
    const notificationCleanup = [];
    if (recipientId) notificationCleanup.push(Notification.deleteMany({ user: recipientId }));
    if (adminId && adminNotificationSnapshotTaken) {
      notificationCleanup.push(Notification.deleteMany({ user: adminId, _id: { $nin: adminNotificationIdsBefore } }));
    }
    if (testSentinelNotificationId) notificationCleanup.push(Notification.deleteOne({ _id: testSentinelNotificationId }));
    await Promise.all(notificationCleanup);
    await PasswordResetMailJob.deleteMany({ email: { $in: syntheticResetEmails } });
    if (resetMailJobCountBefore !== undefined) {
      assert.equal(await PasswordResetMailJob.countDocuments(), resetMailJobCountBefore);
    }
    if (recipientId) await User.deleteOne({ _id: recipientId });
    if (secondaryUserId) await User.deleteOne({ _id: secondaryUserId });
    if (createdAdminId) await User.deleteOne({ _id: createdAdminId });
    await mongoose.disconnect().catch(() => {});
  }
});
