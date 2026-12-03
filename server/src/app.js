const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const qrcode = require('qrcode');
const cloudinary = require('cloudinary').v2;
const { enqueuePasswordReset, processNextPasswordResetJob } = require('./password-reset-queue');
const { createPrivateMediaUrl, getPrivateMediaTtl, hasAssetFormat, reconfirmPrivateMediaFormat } = require('./media-delivery');
const auth = require('./middleware/auth');
const { getJwtSecret } = require('./middleware/auth');
const { connectDatabase } = require('./config/db');
const { normalizeQuizConfig, normalizeStageConfig } = require('./stage-config');
const { evaluateChapterCompletion, getChapterBlocks, getRequiredBlockIds, isPublishedJourney } = require('./chapter-unlock');
const { getExceptionExpiry, isExceptionValid } = require('./chapter-unlock-exception');
const { encryptInvitationToken, decryptInvitationToken } = require('./invitation-token');
const { validateRating, formatRating } = require('./chapter-rating');
const { averageRating, buildCelebration } = require('./celebration');
const { User, Journey, Stage, StageTemplate, QRInvitation, ChapterUnlockException, Submission, Notification, HelpConversation, LetterProgress, QuizAttempt, FamilyParticipant, MediaAsset, FinalFilm, JourneySession, GiftHunt, GiftDiscovery, JourneyProgress, ChapterProgress } = require('./models');

const app = express();
app.set('trust proxy', 1);
const defaultLocalOrigins = new Set([
  'http://localhost:5173',
  'http://localhost:5174',
  'http://localhost:5175',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:5174',
  'http://127.0.0.1:5175'
]);
const configuredClientOrigins = (process.env.CLIENT_ORIGIN || '')
  .split(',')
  .map(origin => origin.trim())
  .filter(Boolean);
const productionClientOrigins = new Set([
  'https://surpise-gift-02.vercel.app',
  'https://surpise-gift-eosin.vercel.app',
  ...configuredClientOrigins
]);

function isAllowedClientOrigin(origin) {
  if (!origin) return true;
  if (defaultLocalOrigins.has(origin) && process.env.NODE_ENV !== 'production') return true;
  if (productionClientOrigins.has(origin)) return true;
  if (/^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin)
    && (origin.includes('surpise-gift') || configuredClientOrigins.length > 0)) return true;
  return false;
}
const notificationDestinations = {
  '/admin': new Set(['overview', 'journeys', 'letters-quizzes', 'qr', 'recipients', 'participants', 'media-gallery', 'submissions', 'final-film', 'gift-map', 'settings', 'help-requests']),
  '/recipient': new Set(['journey-progress', 'gift-hunt', 'help-request'])
};

function createNotification({
  user, title, message, type, relatedRecordId, relatedUser, journey, stage,
  path, section, query = {}
}) {
  const isFinalRevealPath = path === '/recipient/final-reveal';
  if (!Object.prototype.hasOwnProperty.call(notificationDestinations, path) && !isFinalRevealPath) {
    throw new Error(`Unsupported notification destination: ${path}`);
  }
  if (section && !notificationDestinations[path]?.has(section)) {
    throw new Error(`Unsupported notification section: ${section}`);
  }
  const allowedQueryKeys = ['journeyId', 'recordId', 'stageId', 'recipientId', 'invitationId', 'giftId', 'messageId'];
  const safeQuery = Object.fromEntries(allowedQueryKeys
    .filter(key => query[key] !== undefined && query[key] !== null)
    .map(key => [key, String(query[key])]));
  return Notification.create({
    user, title, message, type, relatedRecordId, relatedUser, journey, stage,
    destination: { path, ...(section ? { section } : {}), query: safeQuery },
    link: `${path}${section ? `#${section}` : ''}`
  });
}
app.use(helmet({
  crossOriginResourcePolicy: false,
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', 'blob:', 'https://res.cloudinary.com'],
      mediaSrc: ["'self'", 'data:', 'blob:', 'https://res.cloudinary.com'],
      connectSrc: ["'self'", 'https://api.cloudinary.com'],
      fontSrc: ["'self'", 'data:'],
      styleSrc: ["'self'", "'unsafe-inline'"],
      scriptSrc: ["'self'"]
    }
  }
}));
app.use(cors({
  origin(origin, callback) {
    if (isAllowedClientOrigin(origin)) return callback(null, true);
    return callback(new Error('Request origin is not allowed'));
  },
  credentials: true
}));
app.use(express.json({ limit: '1mb' }));
app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});
app.get('/api/debug-db', (_req, res) => {
  if (process.env.VERCEL || process.env.NODE_ENV === 'production') return res.sendStatus(404);
  return res.json({
    readyState: mongoose.connection.readyState,
    host: mongoose.connection.host || null
  });
});
app.use((req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const hasCookie = (req.headers.cookie || '').split(';').some(value => value.trim().startsWith('sj_session='));
  if (!hasCookie || req.headers.authorization?.startsWith('Bearer ')) return next();
  const origin = req.get('origin');
  const forwardedProto = req.get('x-forwarded-proto')?.split(',')[0].trim();
  if (forwardedProto && origin === `${forwardedProto}://${req.get('host')}`) return next();
  if (!isAllowedClientOrigin(origin)) return res.status(403).json({ message: 'Request origin is not allowed' });
  next();
});
const { ipKeyGenerator } = rateLimit;
const clientIpKeyGenerator = request => ipKeyGenerator(request.ip || request.socket?.remoteAddress || 'unknown');
app.use('/api/auth', rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  keyGenerator: clientIpKeyGenerator,
  skip: req => req.path === '/me'
}));
const loginRateLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, keyGenerator: clientIpKeyGenerator });
const passwordResetRateLimit = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false, keyGenerator: clientIpKeyGenerator });
const helpMessageRateLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false, keyGenerator: clientIpKeyGenerator });
app.use('/api/auth/forgot-password', passwordResetRateLimit);
app.use('/api/auth/reset-password', passwordResetRateLimit);
app.use('/api/invitations', rateLimit({ windowMs: 15 * 60 * 1000, limit: 8, keyGenerator: clientIpKeyGenerator }));
app.use('/api/recipient/upload', rateLimit({ windowMs: 60 * 60 * 1000, limit: 30, keyGenerator: clientIpKeyGenerator }));
const giftDiscoveryRateLimit = rateLimit({ windowMs: 60 * 60 * 1000, limit: 15, standardHeaders: true, legacyHeaders: false, keyGenerator: clientIpKeyGenerator });
const giftUploadRateLimit = rateLimit({ windowMs: 60 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, keyGenerator: clientIpKeyGenerator });
app.use(async (req, res, next) => {
  if (!process.env.MONGODB_URI || req.path === '/api/health' || !req.path.startsWith('/api/')) return next();
  try {
    await connectDatabase();
    next();
  } catch (error) {
    next(error);
  }
});

const demo = {
  journey: { _id: 'demo-journey', title: 'Our Beautiful Secret Journey', recipientName: 'My Favorite Person', status: 'active', settings: { minimumParticipants: 4 } },
  stages: [
    { _id: 'stage-1', number: 1, title: 'The Secret Begins', subtitle: 'A little mystery, just for you', status: 'active', description: 'Every great story starts with a moment of courage.' },
    { _id: 'stage-2', number: 2, title: 'A Family Full of Love', subtitle: 'Memories waiting to be found', status: 'locked', participantRequirement: 4 },
    { _id: 'stage-3', number: 3, title: 'A Letter from My Heart', subtitle: 'Some words need to be felt', status: 'locked' },
    { _id: 'stage-4', number: 4, title: 'The Ultimate Surprise', subtitle: 'The final reveal', status: 'locked' }
  ]
};

async function getRecipientJourneySession(userId) {
  return JourneySession.findOne({ recipient: userId, verifiedAt: { $exists: true } }).sort({ verifiedAt: -1 });
}

function isJourneyPublished(journey) {
  return isPublishedJourney(journey);
}

async function getRecipientStage(userId, stageId, requireActive = false, { populateMedia = false } = {}) {
  if (!validObjectId(stageId)) return { error: 'Stage is invalid' };
  const stageOwner = await Stage.findOne({ _id: stageId }).select
    ? await Stage.findOne({ _id: stageId }).select('journey').lean()
    : await Stage.findOne({ _id: stageId });
  if (!stageOwner) return { error: 'Stage is not available in this journey' };
  const session = await JourneySession.findOne({
    recipient: userId,
    journey: stageOwner.journey,
    verifiedAt: { $exists: true }
  }).sort({ verifiedAt: -1 });
  if (!session) return { error: 'Verified journey access is required' };
  const journey = await Journey.findById(session.journey).select('status publicationStatus');
  if (!journey || !isJourneyPublished(journey)) return { error: 'Journey is not currently active' };
  const query = { _id: stageId, journey: session.journey };
  if (requireActive) query.status = 'active';
  let stageQuery = Stage.findOne(query);
  if (populateMedia) {
    stageQuery = stageQuery
      .populate('instructionMedia')
      .populate('coverMedia')
      .populate('flyerMedia')
      .populate('letter.imageMedia');
  }
  const stage = await stageQuery;
  if (!stage) return { error: 'Stage is not available in this journey' };
  return { session, stage };
}

async function requireChapterUnlocked(userId, journeyId, chapterId) {
  if (!validObjectId(journeyId) || !validObjectId(chapterId)) {
    return { status: 400, body: { error: 'INVALID_ID', message: 'Journey ID and chapter ID are required' } };
  }
  const journey = await Journey.findById(journeyId);
  if (!journey || !isPublishedJourney(journey)) {
    return { status: 403, body: { error: 'JOURNEY_UNAVAILABLE', message: 'This journey is not published or available.' } };
  }
  if (Array.isArray(journey.recipientAssignments) && journey.recipientAssignments.length > 0
    && !journey.recipientAssignments.some(id => String(id) === String(userId))) {
    return { status: 403, body: { error: 'JOURNEY_NOT_ASSIGNED', message: 'This journey is not assigned to your account.' } };
  }
  const session = await JourneySession.findOne({
    recipient: userId,
    journey: journeyId,
    verifiedAt: { $exists: true }
  }).sort({ verifiedAt: -1 });
  if (!session) {
    return { status: 403, body: { error: 'JOURNEY_NOT_ASSIGNED', message: 'This journey is not assigned to your account.' } };
  }
  const chapter = await Stage.findOne({ _id: chapterId, journey: journeyId });
  if (!chapter) {
    return { status: 404, body: { error: 'CHAPTER_NOT_FOUND', message: 'This chapter could not be found in the journey.' } };
  }
  if (chapter.status === 'draft') {
    return { status: 403, body: { error: 'CHAPTER_LOCKED', message: 'This chapter is not available yet.', previousChapterId: null } };
  }
  const chapters = await Stage.find({ journey: journeyId, status: { $ne: 'draft' } }).sort({ number: 1 }).select('_id number title status experience completionRules');
  const index = chapters.findIndex(item => String(item._id) === String(chapterId));
  if (index < 0) {
    return { status: 403, body: { error: 'CHAPTER_LOCKED', message: 'This chapter is not available yet.', previousChapterId: null } };
  }
  if (index === 0) return { session, chapter };

  const previous = chapters[index - 1];
  const previousProgress = await ChapterProgress.findOne({
    journey: journeyId,
    chapter: previous._id,
    recipient: userId
  });
  const previousEvaluation = evaluateChapterCompletion(previous, previousProgress);
  if (previousProgress?.status !== 'completed'
    || !previousEvaluation.complete
    || !(await JourneyProgress.findOne({
      journey: journeyId,
      recipient: userId,
      completedChapterIds: previous._id
    }))) {
    const exception = await ChapterUnlockException.findOne({
      recipientId: userId,
      journeyId,
      chapterId,
      expiresAt: { $gt: new Date() }
    }).sort({ unlockedAt: -1 });
    if (isExceptionValid(exception)) {
      if (!exception.usedAt) {
        exception.usedAt = new Date();
        await exception.save();
      }
      return { session, chapter, exception };
    }
    return {
      status: 403,
      body: {
        error: 'CHAPTER_LOCKED',
        message: `Complete Chapter ${String(previous.number).padStart(2, '0')} first to unlock this chapter ❤️`,
        previousChapterId: String(previous._id)
      }
    };
  }
  return { session, chapter };
}

async function getAdminDashboardStats(adminId) {
  const journeys = await Journey.find({ admin: adminId }).select('_id').lean();
  const journeyIds = journeys.map(journey => journey._id);
  if (!journeyIds.length) {
    return {
      totalJourneys: 0, totalStages: 0, totalRecipients: 0, qrScans: 0, activeInvitations: 0,
      pendingApprovals: 0, approvedSubmissions: 0, rejectedSubmissions: 0, photos: 0,
      videos: 0, participants: 0, completedStages: 0, progress: 0
    };
  }
  const now = new Date();
  const [totalStages, totalRecipients, invitations, activeInvitations, pendingApprovals, approvedSubmissions, rejectedSubmissions, photos, videos, participants, completedStages] = await Promise.all([
    Stage.countDocuments({ journey: { $in: journeyIds } }),
    JourneySession.distinct('recipient', { journey: { $in: journeyIds }, verifiedAt: { $exists: true }, recipient: { $exists: true } }),
    QRInvitation.find({ journey: { $in: journeyIds } }).select('scans').lean(),
    QRInvitation.countDocuments({ journey: { $in: journeyIds }, revokedAt: { $exists: false }, usedAt: { $exists: false }, $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] }),
    Submission.countDocuments({ journey: { $in: journeyIds }, status: { $in: ['submitted', 'pending_review'] } }),
    Submission.countDocuments({ journey: { $in: journeyIds }, status: 'approved' }),
    Submission.countDocuments({ journey: { $in: journeyIds }, status: { $in: ['rejected', 'resubmission_required'] } }),
    MediaAsset.countDocuments({ journey: { $in: journeyIds }, resourceType: 'image' }),
    MediaAsset.countDocuments({ journey: { $in: journeyIds }, resourceType: 'video' }),
    FamilyParticipant.countDocuments({ journey: { $in: journeyIds } }),
    Stage.countDocuments({ journey: { $in: journeyIds }, status: 'completed' })
  ]);
  return {
    totalJourneys: journeys.length,
    totalStages,
    totalRecipients: totalRecipients.length,
    qrScans: invitations.reduce((total, invitation) => total + invitation.scans.length, 0),
    activeInvitations,
    pendingApprovals,
    approvedSubmissions,
    rejectedSubmissions,
    photos,
    videos,
    participants,
    completedStages,
    progress: totalStages ? Math.round(completedStages / totalStages * 100) : 0
  };
}

function signUser(user) {
  return jwt.sign({ id: user._id, name: user.name, email: user.email, role: user.role, authVersion: user.authVersion || 0 }, getJwtSecret(), { expiresIn: process.env.JWT_EXPIRES_IN || '7d' });
}

function establishSession(res, user, status = 200) {
  const token = signUser(user);
  res.cookie('sj_session', token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000
  });
  return res.status(status);
}

function getDeliveryUrl(asset) {
  return createPrivateMediaUrl(asset).url;
}

function mediaForResponse(asset) {
  const result = asset.toObject ? asset.toObject() : { ...asset };
  const delivery = createPrivateMediaUrl(asset);
  result.secureUrl = delivery.url;
  result.deliveryExpiresAt = new Date(delivery.expiresAt * 1000).toISOString();
  delete result.cloudinaryPublicId;
  delete result.owner;
  return result;
}

async function ensurePrivateMediaFormat(asset) {
  const storedCloudinaryPublicId = asset.cloudinaryPublicId;
  const hadCloudinaryPublicId = typeof storedCloudinaryPublicId === 'string' && storedCloudinaryPublicId.trim().length > 0;
  let format = asset.format;
  if (!hasAssetFormat(asset) || !hadCloudinaryPublicId) {
    format = await reconfirmPrivateMediaFormat(asset);
  }
  if (asset.format === format && hadCloudinaryPublicId) return;
  if (!asset._id) {
    const error = new Error('Private media format could not be saved');
    error.code = 'PRIVATE_MEDIA_METADATA_SAVE';
    throw error;
  }

  let update;
  try {
    const filter = { _id: asset._id };
    if (hadCloudinaryPublicId || storedCloudinaryPublicId) filter.cloudinaryPublicId = storedCloudinaryPublicId;
    else filter.cloudinaryPublicId = { $in: [null, ''] };
    update = await MediaAsset.updateOne(
      filter,
      { $set: { format, cloudinaryPublicId: asset.cloudinaryPublicId } }
    );
  } catch (saveError) {
    console.error('Private media format metadata update failed', saveError.code || 'DATABASE_ERROR');
    const error = new Error('Cloudinary confirmed the asset, but its format metadata could not be saved');
    error.code = 'PRIVATE_MEDIA_METADATA_SAVE';
    throw error;
  }
  if (!update.matchedCount) {
    const error = new Error('Private media asset changed while its format was being confirmed');
    error.code = 'PRIVATE_MEDIA_FORMAT';
    throw error;
  }
  asset.format = format;
}

async function ensurePrivateMediaFormats(assets) {
  const mediaById = new Map();
  for (const asset of assets.filter(item => item?._id)) {
    const key = String(asset._id);
    const references = mediaById.get(key) || [];
    references.push(asset);
    mediaById.set(key, references);
  }
  await Promise.all([...mediaById.values()].map(async references => {
    await ensurePrivateMediaFormat(references[0]);
    for (const asset of references.slice(1)) asset.format = references[0].format;
  }));
}

function helpConversationForResponse(conversation, includeRecipient = false) {
  const result = conversation.toObject ? conversation.toObject() : conversation;
  return {
    _id: result._id,
    status: result.status,
    updatedAt: result.updatedAt,
    resolvedAt: result.resolvedAt,
    resolvedBy: result.resolvedBy?.name || null,
    ...(includeRecipient ? {
      journey: result.journey ? { _id: result.journey._id, title: result.journey.title } : undefined,
      recipient: result.recipient ? { _id: result.recipient._id, name: result.recipient.name, email: result.recipient.email } : undefined
    } : {}),
    messages: (result.messages || []).map(message => ({
      _id: message._id,
      senderRole: message.senderRole,
      senderName: message.senderRole === 'admin' ? 'Your creator' : message.sender?.name || 'You',
      body: message.body,
      stage: message.stage ? { _id: message.stage._id, number: message.stage.number, title: message.stage.title } : null,
      attachment: message.attachment?._id ? mediaForResponse(message.attachment) : null,
      createdAt: message.createdAt
    }))
  };
}

function getAttachmentDeliveryUrl(asset) {
  return createPrivateMediaUrl(asset, { attachment: true }).url;
}

function validObjectId(value) {
  return typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);
}

function getInvitationStatus(invitation, now = new Date()) {
  if (invitation?.revokedAt || ['cancelled', 'revoked'].includes(invitation?.status)) return 'cancelled';
  if (invitation?.usedAt || invitation?.status === 'used') return 'used';
  if (invitation?.expiresAt && new Date(invitation.expiresAt) <= now) return 'expired';
  if (invitation?.status === 'expired') return 'expired';
  return 'active';
}

function getInvitationPublicRecord(invitation, token, qrDataUrl) {
  const record = invitation.toObject ? invitation.toObject() : { ...invitation };
  delete record.tokenHash;
  delete record.tokenCiphertext;
  delete record.verificationCodeHash;
  return {
    ...record,
    status: getInvitationStatus(invitation),
    scanCount: invitation.scans?.length || 0,
    qrUrl: token ? `${process.env.CLIENT_ORIGIN || 'http://localhost:5173'}/invite/${token}` : null,
    qrDataUrl: qrDataUrl || null,
    canRegenerateQr: Boolean(token)
  };
}

const stageConfigFields = ['experience', 'letter', 'quiz', 'memory', 'completionRules'];
const stageTypes = ['story', 'quiz', 'memory', 'mixed'];
const configFieldNames = {
  experience: ['theme', 'accentColor', 'typography', 'transition', 'openingText', 'estimatedMinutes', 'blocks'],
  blocks: ['id', 'type', 'title', 'body', 'enabled', 'optional', 'required', 'config', 'ratingSettings'],
  memory: ['recipientInstructions', 'participantInstructions', 'categories', 'minimumPhotos', 'minimumVideos', 'maximumParticipants', 'captionsRequired', 'descriptionsRequired', 'approvalRequired', 'deadline'],
  categories: ['name', 'description'],
  completionRules: ['requireLetterRead', 'requireQuizPassed', 'requiredUploads', 'minimumApprovedParticipants', 'requireCreatorApproval', 'requireApproval', 'requiredBlockIds', 'ratingRequired', 'ratingPrompt', 'ratingSettings'],
  letter: ['heading', 'paragraphs', 'image', 'imageMedia', 'greeting', 'highlights', 'quotations', 'signature', 'closing', 'handwritten', 'envelope', 'minimumReadingSeconds', 'requiredReadingSeconds'],
  quotations: ['text', 'attribution'],
  quiz: ['questions', 'passingMarks', 'maxAttempts', 'settings'],
  questions: ['_id', 'prompt', 'type', 'options', 'answer', 'acceptedAnswers', 'marks', 'hint', 'title', 'description', 'explanation', 'difficulty', 'timeLimit', 'feedback', 'correctMessage', 'incorrectMessage', 'gradingMode', 'requiresManualReview'],
  settings: ['enableHints', 'shuffleQuestions', 'completionMessage']
};

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function recordHasOnlyFields(value, allowedFields) {
  return !isRecord(value) || Object.keys(value).every(key => allowedFields.includes(key));
}

function configHasOnlyAllowedFields(config) {
  if (!recordHasOnlyFields(config, stageConfigFields)) return false;
  for (const field of stageConfigFields) {
    const value = config[field];
    if (value == null || !isRecord(value)) continue;
    if (!recordHasOnlyFields(value, configFieldNames[field])) return false;
    if (field === 'experience' && Array.isArray(value.blocks)
      && value.blocks.some(block => !recordHasOnlyFields(block, configFieldNames.blocks))) return false;
    if (field === 'memory' && Array.isArray(value.categories)
      && value.categories.some(category => !recordHasOnlyFields(category, configFieldNames.categories))) return false;
    if (field === 'letter' && Array.isArray(value.quotations)
      && value.quotations.some(quotation => !recordHasOnlyFields(quotation, configFieldNames.quotations))) return false;
    if (field === 'quiz') {
      if (Array.isArray(value.questions)
        && value.questions.some(question => !recordHasOnlyFields(question, configFieldNames.questions))) return false;
      if (!recordHasOnlyFields(value.settings, configFieldNames.settings)) return false;
    }
  }
  return true;
}

async function validateStageConfig(config) {
  if (!isRecord(config)) return 'Configuration must be an object';
  if (!configHasOnlyAllowedFields(config)) return 'Configuration contains unsupported fields';
  if (config.experience?.blocks && Array.isArray(config.experience.blocks)) {
    const ids = config.experience.blocks.map(block => block?.id).filter(Boolean);
    if (new Set(ids).size !== ids.length) return 'Experience blocks must use unique IDs';
  }
  const stage = new Stage({
    journey: new mongoose.Types.ObjectId(),
    number: 1,
    title: 'Configuration validation',
    ...config
  });
  try {
    await stage.validate();
    return null;
  } catch (error) {
    const detail = error?.message?.replace(/\s+/g, ' ').trim();
    return detail ? `Stage configuration is invalid: ${detail}` : 'Stage configuration is invalid';
  }
}

function templateConfigFromInput(config) {
  if (!isRecord(config)) return null;
  const copied = {};
  for (const key of stageConfigFields) {
    if (config[key] !== undefined) copied[key] = config[key];
  }
  if (copied.letter && isRecord(copied.letter)) {
    copied.letter = { ...copied.letter };
    delete copied.letter.imageMedia;
  }
  return configForStage(copied);
}

function quizWithGradingModes(quiz) {
  const normalized = normalizeQuizConfig(quiz);
  if (!isRecord(normalized) || !Array.isArray(normalized.questions)) return normalized;
  return {
    ...normalized,
    questions: normalized.questions.map(question => {
      if (!isRecord(question)) return question;
      const autoGraded = ['multiple_choice', 'true_false'].includes(question.type);
      const manual = question.gradingMode === 'manual' || !autoGraded;
      return { ...question, gradingMode: manual ? 'manual' : 'automatic', requiresManualReview: manual };
    })
  };
}

function configForStage(config) {
  const normalized = normalizeStageConfig(config);
  if (isRecord(normalized) && normalized.quiz !== undefined) normalized.quiz = quizWithGradingModes(normalized.quiz);
  return normalized;
}

function stageTemplateForResponse(template) {
  const result = template.toObject();
  const config = {};
  for (const field of stageConfigFields) {
    if (result[field] !== undefined) {
      config[field] = result[field];
      delete result[field];
    }
  }
  result.config = config;
  return result;
}

function removeQuizAnswers(value) {
  if (Array.isArray(value)) return value.map(removeQuizAnswers);
  if (!isRecord(value)) return value;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  const result = {};
  for (const [key, nested] of Object.entries(value)) {
    if (/^(answer|acceptedAnswers|correctAnswer|correctAnswers)$/i.test(key)) continue;
    result[key] = removeQuizAnswers(nested);
  }
  return result;
}

async function approveSubmissionAndUnlock(submission, reviewerId, reason) {
  submission.status = 'approved';
  submission.history.push({
    status: 'approved',
    reason: reason || (reviewerId ? undefined : 'Automatically approved by stage completion rules.'),
    reviewer: reviewerId,
    at: new Date()
  });
  await MediaAsset.updateMany(
    { _id: { $in: submission.media }, stage: submission.stage },
    { $set: { approvalStatus: 'approved' } }
  );
  const stage = await Stage.findById(submission.stage);
  let canUnlockNext = false;
  if (stage) {
    const approvedParticipants = await FamilyParticipant.countDocuments({
      journey: submission.journey, stage: stage._id, status: 'approved'
    });
    const requiredParticipants = Math.max(
      Number(stage.participantRequirement || 0),
      Number(stage.completionRules?.minimumApprovedParticipants || 0)
    );
    canUnlockNext = approvedParticipants >= requiredParticipants;
    if (canUnlockNext) await Stage.updateOne({ _id: stage._id }, { $set: { status: 'completed' } });
  }
  await submission.save();
  if (canUnlockNext && stage) {
    const unlockedStage = await Stage.findOneAndUpdate(
      { journey: submission.journey, number: stage.number + 1, status: 'locked' },
      { $set: { status: 'active' } },
      { returnDocument: 'after' }
    );
    if (unlockedStage) await createNotification({
      user: submission.recipient,
      title: 'A new chapter is unlocked',
      message: `${unlockedStage.title} is ready for you.`,
      type: 'chapter_unlocked',
      relatedRecordId: unlockedStage._id,
      relatedUser: submission.recipient,
      journey: submission.journey,
      stage: unlockedStage._id,
      path: '/recipient',
      section: 'journey-progress',
      query: { journeyId: submission.journey, recordId: unlockedStage._id, stageId: unlockedStage._id }
    });
  }
}

function defaultGiftItems() {
  return Array.from({ length: 7 }, (_, index) => ({
    number: index + 1,
    name: `Gift ${index + 1}`,
    privateLocation: '',
    clue: '',
    hint: '',
    nextClue: '',
    photoProofRequired: false,
    ownerApprovalRequired: true,
    unlockMode: 'automatic',
    active: true,
    notes: [{ heading: 'A little note', message: '', signature: '', order: 0, revealCondition: 'on_unlock' }]
  }));
}

async function getRecipientGiftHuntContext(userId) {
  const session = await getRecipientJourneySession(userId);
  if (!session) return { error: 'Verified journey access is required' };
  const journey = await Journey.findById(session.journey).select('status');
  if (!journey || journey.status !== 'active') return { error: 'Journey is not currently active' };
  const hunt = await GiftHunt.findOne({ journey: session.journey });
  if (!hunt || !['published', 'completed'].includes(hunt.status)) return { error: 'The gift hunt is not currently available' };
  const gifts = hunt.gifts.filter(gift => gift.active).sort((left, right) => left.number - right.number);
  const discoveries = await GiftDiscovery.find({ hunt: hunt._id, recipient: userId });
  const discoveryByGift = new Map(discoveries.map(discovery => [String(discovery.giftId), discovery]));
  let visibleThrough = gifts.length ? 0 : -1;
  let waitingForManualUnlock = false;
  for (let index = 1; index < gifts.length; index += 1) {
    const previousDiscovery = discoveryByGift.get(String(gifts[index - 1]._id));
    if (previousDiscovery?.status !== 'discovered') break;
    if (gifts[index].unlockMode === 'manual' && !gifts[index].manuallyUnlockedAt) {
      waitingForManualUnlock = true;
      break;
    }
    visibleThrough = index;
  }
  const allComplete = gifts.length > 0 && gifts.every(gift => discoveryByGift.get(String(gift._id))?.status === 'discovered');
  if (allComplete) visibleThrough = gifts.length - 1;
  return { session, journey, hunt, gifts, discoveries, discoveryByGift, visibleThrough, waitingForManualUnlock, allComplete };
}

async function serializeAdminGiftHunt(hunt) {
  const mediaIds = hunt.gifts.flatMap(gift => [
    gift.previewMedia,
    ...gift.notes.map(note => note.handwrittenMedia)
  ]).filter(Boolean);
  const [media, discoveries] = await Promise.all([
    mediaIds.length
      ? MediaAsset.find({ _id: { $in: mediaIds }, journey: hunt.journey }).select('+secureUrl format journey giftItem giftNote owner purpose resourceType cloudinaryPublicId title approvalStatus')
      : [],
    GiftDiscovery.find({ hunt: hunt._id }).sort({ updatedAt: -1 }).populate('recipient', 'name email').lean()
  ]);
  const mediaById = new Map(media.map(asset => [String(asset._id), asset]));
  const safeAdminMedia = (mediaId, giftId, purpose, noteId) => {
    if (!mediaId) return null;
    const asset = mediaById.get(String(mediaId));
    if (!asset
      || String(asset.journey) !== String(hunt.journey)
      || String(asset.giftItem) !== giftId
      || String(asset.owner) !== String(hunt.admin)
      || asset.purpose !== purpose
      || (noteId && String(asset.giftNote) !== noteId)) return null;
    return mediaForResponse(asset);
  };
  const gifts = hunt.gifts.map(gift => {
    const giftId = String(gift._id);
    const result = gift.toObject();
    result.previewMedia = safeAdminMedia(gift.previewMedia, giftId, 'gift-preview');
    result.notes = gift.notes.map(note => {
      const noteResult = note.toObject();
      noteResult.handwrittenMedia = safeAdminMedia(note.handwrittenMedia, giftId, 'gift-note', String(note._id));
      return noteResult;
    });
    return result;
  });
  const discoveryMediaIds = discoveries.map(discovery => discovery.proofMedia).filter(Boolean);
  const proofAssets = discoveryMediaIds.length
    ? await MediaAsset.find({ _id: { $in: discoveryMediaIds }, journey: hunt.journey, purpose: 'gift-proof' })
    : [];
  const proofById = new Map(proofAssets.map(asset => [String(asset._id), asset]));
  const safeDiscoveries = discoveries.map(discovery => {
    const giftId = String(discovery.giftId);
    const gift = gifts.find(item => String(item._id) === giftId);
    const proof = proofById.get(String(discovery.proofMedia));
    return {
      ...discovery,
      gift: gift ? { _id: gift._id, number: gift.number, name: gift.name } : null,
      proofMedia: proof && String(proof.owner) === String(discovery.recipient?._id)
        ? mediaForResponse(proof)
        : null
    };
  });
  return { hunt: { ...hunt.toObject(), gifts }, discoveries: safeDiscoveries };
}

async function serializeRecipientGiftHunt(context) {
  const {
    hunt, gifts, discoveryByGift, visibleThrough, waitingForManualUnlock, allComplete
  } = context;
  const visibleGifts = gifts.slice(0, visibleThrough + 1);
  const mediaIds = visibleGifts.flatMap(gift => [
    gift.previewMedia,
    ...gift.notes.map(note => note.handwrittenMedia)
  ]).filter(Boolean);
  const media = mediaIds.length
    ? await MediaAsset.find({ _id: { $in: mediaIds }, journey: hunt.journey }).select('+secureUrl format journey giftItem giftNote owner purpose resourceType cloudinaryPublicId title approvalStatus')
    : [];
  await ensurePrivateMediaFormats(media);
  const mediaById = new Map(media.map(asset => [String(asset._id), asset]));
  const resultGifts = visibleGifts.map(gift => {
    const giftId = String(gift._id);
    const giftIndex = gifts.indexOf(gift);
    const discovery = discoveryByGift.get(giftId);
    const unlocked = giftIndex <= visibleThrough;
    const nextGiftUnlocked = giftIndex + 1 <= visibleThrough;
    const notes = gift.notes
      .filter(note => note.revealCondition === 'on_unlock' || discovery?.status === 'discovered')
      .sort((left, right) => left.order - right.order)
      .map(note => {
        const noteImage = mediaById.get(String(note.handwrittenMedia));
        const imageIsAuthorized = noteImage
          && String(noteImage.journey) === String(hunt.journey)
          && String(noteImage.giftItem) === giftId
          && String(noteImage.giftNote) === String(note._id)
          && noteImage.purpose === 'gift-note'
          && String(noteImage.owner) === String(hunt.admin);
        return {
          _id: note._id,
          heading: note.heading,
          message: note.message,
          signature: note.signature,
          handwrittenImageUrl: imageIsAuthorized ? getDeliveryUrl(noteImage) : null
        };
      });
    const preview = mediaById.get(String(gift.previewMedia));
    const previewIsAuthorized = preview
      && String(preview.journey) === String(hunt.journey)
      && String(preview.giftItem) === giftId
      && preview.purpose === 'gift-preview'
      && String(preview.owner) === String(hunt.admin);
    const item = {
      _id: gift._id,
      number: gift.number,
      name: gift.name,
      clue: unlocked ? gift.clue : undefined,
      hint: unlocked ? gift.hint : undefined,
      nextClue: discovery?.status === 'discovered' && nextGiftUnlocked ? gift.nextClue : undefined,
      photoProofRequired: Boolean(gift.photoProofRequired),
      ownerApprovalRequired: Boolean(gift.ownerApprovalRequired),
      notes,
      previewImageUrl: previewIsAuthorized ? getDeliveryUrl(preview) : null,
      discovery: discovery ? {
        status: discovery.status,
        confirmedAt: discovery.confirmedAt,
        reviewMessage: discovery.reviewMessage
      } : null
    };
    return item;
  });
  const finalFilm = hunt.finalReveal.target === 'final-film'
    ? await FinalFilm.findOne({ journey: hunt.journey }).select('publishedAt')
    : null;
  const finalRevealReady = allComplete
    && Boolean(hunt.finalReveal)
    && (hunt.finalReveal.target !== 'final-film' || Boolean(finalFilm?.publishedAt));
  return {
    hunt: {
      title: hunt.title,
      status: hunt.status,
      finalMessage: allComplete ? hunt.finalMessage : undefined,
      finalReveal: {
        title: hunt.finalReveal.title,
        message: finalRevealReady ? hunt.finalReveal.message : undefined,
        target: hunt.finalReveal.target,
        available: finalRevealReady
      }
    },
    gifts: resultGifts,
    progress: {
      completed: gifts.filter(gift => discoveryByGift.get(String(gift._id))?.status === 'discovered').length,
      total: gifts.length
    },
    waitingForManualUnlock,
    completed: allComplete
  };
}

async function getRecipientGiftHuntContextForPreview(hunt, gift) {
  const mediaIds = [gift.previewMedia, ...gift.notes.map(note => note.handwrittenMedia)].filter(Boolean);
  const media = mediaIds.length
    ? await MediaAsset.find({ _id: { $in: mediaIds }, journey: hunt.journey })
    : [];
  const mediaById = new Map(media.map(asset => [String(asset._id), asset]));
  const preview = mediaById.get(String(gift.previewMedia));
  const previewImageUrl = preview
    && String(preview.giftItem) === String(gift._id)
    && String(preview.owner) === String(hunt.admin)
    && preview.purpose === 'gift-preview'
    ? getDeliveryUrl(preview)
    : null;
  const notes = gift.notes
    .filter(note => note.revealCondition === 'on_unlock')
    .sort((left, right) => left.order - right.order)
    .map(note => {
      const image = mediaById.get(String(note.handwrittenMedia));
      const imageIsAuthorized = image
        && String(image.giftItem) === String(gift._id)
        && String(image.giftNote) === String(note._id)
        && String(image.owner) === String(hunt.admin)
        && image.purpose === 'gift-note';
      return {
        _id: note._id,
        heading: note.heading,
        message: note.message,
        signature: note.signature,
        handwrittenImageUrl: imageIsAuthorized ? getDeliveryUrl(image) : null
      };
    });
  return {
    _id: gift._id,
    number: gift.number,
    name: gift.name,
    clue: gift.clue,
    hint: gift.hint,
    photoProofRequired: Boolean(gift.photoProofRequired),
    ownerApprovalRequired: Boolean(gift.ownerApprovalRequired),
    previewImageUrl,
    notes
  };
}

function isGeneratedPublicId(publicId) {
  return typeof publicId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(publicId);
}

function validateGiftImageUpload(asset) {
  if (!['jpg', 'jpeg', 'png', 'webp'].includes(String(asset.format || '').toLowerCase())) {
    return { status: 415, message: 'Gift images must be JPEG, PNG, or WebP files' };
  }
  const bytes = Number(asset.bytes);
  if (!Number.isSafeInteger(bytes) || bytes < 0) {
    return { status: 502, message: 'Cloudinary returned invalid image metadata' };
  }
  if (bytes > 10 * 1024 * 1024) {
    return { status: 413, message: 'Gift images must be 10 MB or smaller' };
  }
  return null;
}

async function findVerifiedCloudinaryAsset(publicId, resourceType, expectedFolder) {
  const expectedPublicId = `${expectedFolder}/${publicId}`;
  for (const candidate of [publicId, expectedPublicId]) {
    let asset;
    try {
      asset = await cloudinary.api.resource(candidate, {
        resource_type: resourceType,
        type: 'authenticated',
        media_metadata: resourceType === 'video'
      });
    } catch (error) {
      if (error.http_code === 404 || error.error?.http_code === 404) continue;
      throw error;
    }
    const publicIdMatches = asset.public_id === publicId || asset.public_id === expectedPublicId;
    const folderMatches = asset.asset_folder === expectedFolder || asset.folder === expectedFolder || asset.public_id === expectedPublicId;
    if (asset.resource_type === resourceType && publicIdMatches && folderMatches) return asset;
  }
  return null;
}

function getDeviceCategory(userAgent = '') {
  const browser = /edg\//i.test(userAgent) ? 'edge'
    : /firefox\//i.test(userAgent) ? 'firefox'
      : /chrome\//i.test(userAgent) ? 'chrome'
        : /safari\//i.test(userAgent) ? 'safari' : 'other';
  const device = /ipad|tablet/i.test(userAgent) ? 'tablet'
    : /mobile|iphone|android/i.test(userAgent) ? 'mobile' : 'desktop';
  return `${device}/${browser}`;
}

function stageForResponse(stage, hideAnswers = false, includeMediaIds = false) {
  const result = stage.toObject();
  if (hideAnswers) {
    if (result.quiz) result.quiz = quizWithGradingModes(result.quiz);
    return stripStageMedia(removeQuizAnswers(result), includeMediaIds);
  }
  return stripStageMedia(result, includeMediaIds);
}

function stripStageMedia(result, includeMediaIds) {
  if (result.instructionMedia) {
    result.instructionVideoUrl = getDeliveryUrl(result.instructionMedia);
    if (includeMediaIds) result.instructionMediaId = result.instructionMedia._id;
    delete result.instructionMedia;
  }
  if (result.coverMedia) {
    result.coverImageUrl = getDeliveryUrl(result.coverMedia);
    if (includeMediaIds) result.coverMediaId = result.coverMedia._id;
    delete result.coverMedia;
  }
  if (result.flyerMedia) {
    result.flyerUrl = getDeliveryUrl(result.flyerMedia);
    if (includeMediaIds) result.flyerMediaId = result.flyerMedia._id;
    delete result.flyerMedia;
  }
  if (result.letter?.imageMedia) {
    result.letter.imageUrl = getDeliveryUrl(result.letter.imageMedia);
    if (includeMediaIds) result.letter.imageMediaId = result.letter.imageMedia._id;
    delete result.letter.imageMedia;
  }
  delete result.instructionMedia;
  delete result.coverMedia;
  delete result.flyerMedia;
  if (result.letter) delete result.letter.imageMedia;
  return result;
}

app.get('/api/health', (_req, res) => res.json({
  status: 'ok',
  database: mongoose.connection.readyState === 1 ? 'connected' : process.env.MONGODB_URI ? 'configured' : 'not_configured'
}));

app.get('/', (_req, res) => res.json({ status: 'ok', message: 'The Secret Journey API is running' }));

function normalizeEmail(email) {
  if (typeof email !== 'string') return null;
  const normalized = email.trim().toLowerCase();
  return normalized.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) ? normalized : null;
}

app.post('/api/auth/login', loginRateLimit, async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const password = req.body?.password;
  if (!email || typeof password !== 'string' || password.length === 0 || Buffer.byteLength(password, 'utf8') > 72) {
    return res.status(400).json({ message: 'Enter a valid email and password' });
  }
  if (process.env.MONGODB_URI) {
    const user = await User.findOne({ email, isActive: true }).select('+authVersion');
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) return res.status(401).json({ message: 'Invalid email or password' });
    return establishSession(res, user).json({ user: { id: user._id, name: user.name, email: user.email, role: user.role } });
  }
  if (process.env.NODE_ENV === 'production') {
    return res.status(503).json({ message: 'Configure MongoDB before enabling authentication' });
  }
  if (email === 'admin@example.com' && password === 'admin123') {
    return establishSession(res, { _id: 'demo-admin', name: 'Journey Creator', email, role: 'admin' }).json({ user: { id: 'demo-admin', name: 'Journey Creator', email, role: 'admin' } });
  }
  if (email === 'recipient@example.com' && password === 'recipient123') {
    return establishSession(res, { _id: 'demo-recipient', name: 'My Favorite Person', email, role: 'recipient' }).json({ user: { id: 'demo-recipient', name: 'My Favorite Person', email, role: 'recipient' } });
  }
  return res.status(401).json({ message: 'For demo access use admin@example.com / admin123 or recipient@example.com / recipient123' });
});

app.get('/api/internal/process-reset-mail-jobs', async (req, res) => {
  const expectedSecret = process.env.CRON_SECRET;
  if (!expectedSecret || Buffer.byteLength(expectedSecret) < 32) {
    return res.status(503).json({ message: 'Scheduled mail worker is not configured' });
  }

  const authorization = req.get('authorization') || '';
  const suppliedSecret = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  const supplied = Buffer.from(suppliedSecret);
  const expected = Buffer.from(expectedSecret);
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
    return res.status(401).json({ message: 'Unauthorized' });
  }
  if (!process.env.MONGODB_URI) {
    return res.status(503).json({ message: 'Scheduled mail worker requires MongoDB' });
  }

  try {
    const processed = await processNextPasswordResetJob() ? 1 : 0;
    return res.status(200).json({ processed });
  } catch (error) {
    const errorCode = typeof error.code === 'string' && /^[A-Z0-9_-]{1,80}$/i.test(error.code)
      ? error.code
      : 'WORKER_ERROR';
    console.error('Scheduled password reset worker failed', errorCode);
    return res.status(503).json({ message: 'Scheduled mail worker could not process queued email' });
  }
});

app.post('/api/auth/forgot-password', async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  if (!email) return res.status(400).json({ message: 'Enter a valid email address' });
  const requestStartedAt = Date.now();
  const neutralMessage = 'Password reset request received. Check your email if an account exists and delivery is available.';
  const respondGenerically = async (status = 202) => {
    const remainingDelay = 750 - (Date.now() - requestStartedAt);
    if (remainingDelay > 0) await new Promise(resolve => setTimeout(resolve, remainingDelay));
    return res.status(status).json({ message: neutralMessage });
  };
  if (!process.env.MONGODB_URI) return respondGenerically(503);
  try {
    await enqueuePasswordReset(email);
  } catch (error) {
    console.error('Password reset request queue unavailable', error.code || 'QUEUE_ERROR');
    return respondGenerically(503);
  }
  return respondGenerically();
});

app.post('/api/auth/reset-password', async (req, res) => {
  const { token, password } = req.body || {};
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/i.test(token)) {
    return res.status(400).json({ message: 'This password reset link is invalid or expired' });
  }
  if (typeof password !== 'string' || password.length < 12 || Buffer.byteLength(password, 'utf8') > 72) {
    return res.status(400).json({ message: 'Choose a password with at least 12 characters and no more than 72 bytes' });
  }
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Password recovery requires MongoDB' });

  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const passwordHash = await bcrypt.hash(password, 12);
  const user = await User.findOneAndUpdate({
    passwordResetTokenHash: tokenHash,
    passwordResetExpiresAt: { $gt: new Date() },
    isActive: true
  }, {
    $set: { passwordHash },
    $unset: { passwordResetTokenHash: 1, passwordResetExpiresAt: 1, passwordResetRequestedAt: 1 },
    $inc: { authVersion: 1 }
  }, { returnDocument: 'before' }).select('_id');

  if (!user) {
    await User.updateOne({
      passwordResetTokenHash: tokenHash,
      passwordResetExpiresAt: { $lte: new Date() }
    }, {
      $unset: { passwordResetTokenHash: 1, passwordResetExpiresAt: 1, passwordResetRequestedAt: 1 }
    });
    return res.status(400).json({ message: 'This password reset link is invalid or expired' });
  }
  res.clearCookie('sj_session', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
    path: '/'
  });
  return res.json({ message: 'Password updated. Sign in with your new password.' });
});

app.post('/api/auth/register-admin', async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Configure MONGODB_URI to create an admin account' });
  const expectedToken = process.env.ADMIN_SETUP_TOKEN;
  const receivedToken = req.get('x-admin-setup-token') || '';
  if (!expectedToken || receivedToken.length !== expectedToken.length || !crypto.timingSafeEqual(Buffer.from(receivedToken), Buffer.from(expectedToken))) {
    return res.status(403).json({ message: 'A valid one-time admin setup token is required' });
  }
  if (await User.exists({ role: 'admin' })) return res.status(409).json({ message: 'An admin account already exists; use the login page' });
  const { name, email, password } = req.body || {};
  if (!name || !email || !password || password.length < 12 || Buffer.byteLength(password, 'utf8') > 72) return res.status(400).json({ message: 'Name, email and a password of 12–72 bytes are required' });
  if (await User.exists({ email: email.toLowerCase() })) return res.status(409).json({ message: 'Email already registered' });
  try {
    const user = await User.create({ name, email: email.toLowerCase(), passwordHash: await bcrypt.hash(password, 12), role: 'admin' });
    establishSession(res, user, 201).json({ user: { id: user._id, name: user.name, email: user.email, role: user.role } });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: 'Admin setup has already been completed or this email is registered' });
    throw error;
  }
});

app.get('/api/auth/me', auth(), (req, res) => res.json({ user: req.user }));
app.post('/api/auth/logout', (_req, res) => {
  res.clearCookie('sj_session', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
    path: '/'
  });
  res.status(204).end();
});

app.get('/api/admin/dashboard', auth('admin'), async (_req, res) => {
  const cloudinaryConfigured = Boolean(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET);
  const configuration = {
    cloudinaryConfigured,
    privateMediaDelivery: cloudinaryConfigured ? 'expiring-private-download' : 'unavailable',
    privateMediaUrlTtlSeconds: cloudinaryConfigured ? getPrivateMediaTtl() : null
  };
  if (!process.env.MONGODB_URI) return res.json({ journey: demo.journey, journeys: [demo.journey], stages: demo.stages, configuration, stats: { totalJourneys: 1, totalStages: 4, totalRecipients: 1, qrScans: 1, activeInvitations: 1, pendingApprovals: 2, approvedSubmissions: 8, rejectedSubmissions: 1, photos: 12, videos: 5, participants: 4, completedStages: 1, progress: 25 } });
  if (_req.query.journeyId && !validObjectId(_req.query.journeyId)) return res.status(400).json({ message: 'Journey ID is invalid' });
  const journeyQuery = { admin: _req.user.id, ...(_req.query.journeyId ? { _id: _req.query.journeyId } : {}) };
  const [journey, journeys, stats] = await Promise.all([
    Journey.findOne(journeyQuery).sort({ createdAt: -1 }).populate('settings.welcomeMedia'),
    Journey.find({ admin: _req.user.id }).sort({ createdAt: -1 }).select('_id title status createdAt').lean(),
    getAdminDashboardStats(_req.user.id)
  ]);
  if (_req.query.journeyId && !journey) return res.status(404).json({ message: 'Journey not found' });
  const stages = journey ? await Stage.find({ journey: journey._id }).sort({ number: 1 }) : [];
  if (!journey) return res.json({ journey: null, journeys, stages, stats, configuration });
  const journeyData = journey.toObject();
  if (journeyData.settings?.welcomeMedia) {
    journeyData.settings.welcomeVideoUrl = getDeliveryUrl(journeyData.settings.welcomeMedia);
    delete journeyData.settings.welcomeMedia;
  }
  if (journeyData.coverMedia) {
    journeyData.coverImageUrl = getDeliveryUrl(journeyData.coverMedia);
    delete journeyData.coverMedia;
  }
  res.json({ journey: journeyData, journeys, stages, stats, configuration });
});

app.get('/api/admin/journey', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.json({ journey: demo.journey, stages: demo.stages });
  const journey = await Journey.findOne({ admin: req.user.id }).sort({ createdAt: -1 }).populate('settings.welcomeMedia');
  if (!journey) return res.json({ journey: null, stages: [] });
  const stages = await Stage.find({ journey: journey._id }).sort({ number: 1 });
  const journeyData = journey.toObject();
  if (journeyData.settings?.welcomeMedia) {
    journeyData.settings.welcomeVideoUrl = getDeliveryUrl(journeyData.settings.welcomeMedia);
    delete journeyData.settings.welcomeMedia;
  }
  res.json({ journey: journeyData, stages });
});

app.get('/api/admin/journey/:journeyId/preview', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'A database-backed journey is required for recipient preview' });
  if (!validObjectId(req.params.journeyId)) return res.status(400).json({ message: 'Journey ID is invalid' });
  const journey = await Journey.findOne({ _id: req.params.journeyId, admin: req.user.id }).populate('settings.welcomeMedia');
  if (!journey) return res.status(404).json({ message: 'Journey not found' });
  const [stages, film, giftHunt] = await Promise.all([
    Stage.find({ journey: journey._id }).sort({ number: 1 })
      .populate('instructionMedia').populate('coverMedia').populate('flyerMedia').populate('letter.imageMedia'),
    FinalFilm.findOne({ journey: journey._id }).select('title openingMessage endingMessage publishedAt renderedAsset.mediaAsset'),
    GiftHunt.findOne({ journey: journey._id }).select('status finalReveal.target')
  ]);
  const journeyData = journey.toObject();
  delete journeyData.recipientEmail;
  if (journeyData.settings?.welcomeMedia) {
    journeyData.settings.welcomeVideoUrl = getDeliveryUrl(journeyData.settings.welcomeMedia);
    delete journeyData.settings.welcomeMedia;
  }
  const renderedMedia = film?.renderedAsset?.mediaAsset
    ? await MediaAsset.findOne({
      _id: film.renderedAsset.mediaAsset,
      journey: journey._id,
      purpose: 'final-film',
      resourceType: 'video',
      approvalStatus: 'approved'
    })
    : null;
  const finalRevealPublished = Boolean(film?.publishedAt && renderedMedia);
  const giftHuntAllowsFinalFilm = giftHunt?.finalReveal?.target !== 'final-film' || giftHunt.status === 'completed';
  const finalRevealAvailable = Boolean(
    stages.length && stages.every(stage => stage.status === 'completed')
    && finalRevealPublished && giftHuntAllowsFinalFilm
  );
  res.json({
    journey: journeyData,
    stages: stages.map(stage => stageForResponse(stage, true)),
    finalReveal: {
      available: finalRevealAvailable,
      published: finalRevealPublished,
      title: film?.title || '',
      openingMessage: film?.openingMessage || '',
      endingMessage: film?.endingMessage || '',
      video: renderedMedia ? mediaForResponse(renderedMedia) : null
    }
  });
});

app.get('/api/invitations/:token/preview', async (req, res) => {
  const { token } = req.params;
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return res.status(400).json({ message: 'Invalid invitation' });
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Invitation preview requires MongoDB' });
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const invitation = await QRInvitation.findOne({ tokenHash }).populate('journey', 'title recipientName status publicationStatus');
  if (!invitation) return res.status(404).json({ message: 'Invitation is invalid, expired or revoked' });
  const invitationStatus = getInvitationStatus(invitation);
  if (invitationStatus === 'cancelled') return res.status(410).json({ error: 'INVITATION_CANCELLED', message: 'This QR was cancelled by admin.' });
  if (invitationStatus === 'expired') return res.status(410).json({ error: 'INVITATION_EXPIRED', message: 'This QR invitation has expired.' });
  if (invitationStatus === 'used') return res.status(409).json({ message: 'This invitation has already been claimed' });
  if (!isPublishedJourney(invitation.journey)) return res.status(403).json({ error: 'JOURNEY_NOT_PUBLISHED', message: 'This journey is not published yet.' });
  const chapter = invitation.chapterId
    ? await Stage.findOne({ _id: invitation.chapterId, journey: invitation.journey._id }).select('title number')
    : null;
  if (invitation.level === 'chapter' && !chapter) return res.status(410).json({ message: 'This chapter invitation is no longer available.' });
  res.json({
    journeyTitle: invitation.journey.title,
    recipientName: invitation.journey.recipientName,
    level: invitation.level || 'journey',
    chapterId: chapter?._id || null,
    chapterTitle: chapter?.title || null,
    requiresVerification: true,
    readOnlyPreview: true
  });
});

app.get('/api/admin/gift-hunt/:journeyId', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Gift hunt management requires MongoDB' });
  if (!validObjectId(req.params.journeyId)) return res.status(400).json({ message: 'Journey ID is invalid' });
  const journey = await Journey.findOne({ _id: req.params.journeyId, admin: req.user.id }).select('_id title status');
  if (!journey) return res.status(404).json({ message: 'Journey not found' });
  const hunt = await GiftHunt.findOne({ journey: journey._id });
  if (!hunt) return res.json({ hunt: null, journey });
  res.json({ ...(await serializeAdminGiftHunt(hunt)), journey });
});

app.post('/api/admin/gift-hunt/:journeyId', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Gift hunt management requires MongoDB' });
  if (!validObjectId(req.params.journeyId)) return res.status(400).json({ message: 'Journey ID is invalid' });
  const journey = await Journey.findOne({ _id: req.params.journeyId, admin: req.user.id }).select('_id');
  if (!journey) return res.status(404).json({ message: 'Journey not found' });
  if (await GiftHunt.exists({ journey: journey._id })) return res.status(409).json({ message: 'A gift hunt already exists for this journey' });
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : 'THE SECRET GIFT MAP';
  if (!title || title.length > 120) return res.status(400).json({ message: 'Gift hunt title must be between 1 and 120 characters' });
  const hunt = await GiftHunt.create({ journey: journey._id, admin: req.user.id, title, gifts: defaultGiftItems() });
  res.status(201).json({ ...(await serializeAdminGiftHunt(hunt)), journey });
});

app.patch('/api/admin/gift-hunt/:journeyId', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Gift hunt management requires MongoDB' });
  if (!validObjectId(req.params.journeyId)) return res.status(400).json({ message: 'Journey ID is invalid' });
  const hunt = await GiftHunt.findOne({ journey: req.params.journeyId, admin: req.user.id });
  if (!hunt) return res.status(404).json({ message: 'Gift hunt not found' });
  const { title, finalMessage, finalReveal, status } = req.body || {};
  if (title !== undefined) {
    if (typeof title !== 'string' || !title.trim() || title.trim().length > 120) return res.status(400).json({ message: 'Gift hunt title must be between 1 and 120 characters' });
    hunt.title = title.trim();
  }
  if (finalMessage !== undefined) {
    if (typeof finalMessage !== 'string' || finalMessage.length > 2000) return res.status(400).json({ message: 'Final message must be 2000 characters or fewer' });
    hunt.finalMessage = finalMessage.trim();
  }
  if (finalReveal !== undefined) {
    if (!finalReveal || typeof finalReveal !== 'object' || Array.isArray(finalReveal)) return res.status(400).json({ message: 'Final reveal settings are invalid' });
    if (finalReveal.title !== undefined && (typeof finalReveal.title !== 'string' || finalReveal.title.trim().length > 120)) return res.status(400).json({ message: 'Final reveal title must be 120 characters or fewer' });
    if (finalReveal.message !== undefined && (typeof finalReveal.message !== 'string' || finalReveal.message.length > 1000)) return res.status(400).json({ message: 'Final reveal message must be 1000 characters or fewer' });
    if (finalReveal.target !== undefined && !['message', 'final-film'].includes(finalReveal.target)) return res.status(400).json({ message: 'Final reveal target is invalid' });
    hunt.finalReveal = { ...hunt.finalReveal.toObject(), ...finalReveal };
  }
  if (status !== undefined) {
    if (!['draft', 'published', 'paused'].includes(status)) return res.status(400).json({ message: 'Gift hunt status is invalid' });
    if (status === 'published') {
      const activeGifts = hunt.gifts.filter(gift => gift.active).sort((left, right) => left.number - right.number);
      if (activeGifts.length < 6) return res.status(409).json({ message: 'Add at least six active gifts before publishing' });
      const incomplete = activeGifts.find((gift, index) => !gift.name.trim()
        || !gift.privateLocation.trim()
        || !gift.clue.trim()
        || !gift.notes.some(note => note.message.trim())
        || (index < activeGifts.length - 1 && !gift.nextClue.trim()));
      if (incomplete) return res.status(409).json({ message: `Complete the location, clue, personal note, and next clue for gift ${incomplete.number}` });
      if (!hunt.finalMessage.trim()) return res.status(409).json({ message: 'Add a final completion message before publishing' });
    }
    hunt.status = status;
  }
  await hunt.save();
  res.json(await serializeAdminGiftHunt(hunt));
});

app.post('/api/admin/gift-hunt/:journeyId/gifts', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Gift hunt management requires MongoDB' });
  if (!validObjectId(req.params.journeyId)) return res.status(400).json({ message: 'Journey ID is invalid' });
  const hunt = await GiftHunt.findOne({ journey: req.params.journeyId, admin: req.user.id });
  if (!hunt) return res.status(404).json({ message: 'Gift hunt not found' });
  if (hunt.gifts.length >= 50) return res.status(409).json({ message: 'A hunt can contain up to 50 gift entries' });
  const gift = {
    number: hunt.gifts.length + 1,
    name: `Gift ${hunt.gifts.length + 1}`,
    notes: [{ heading: 'A little note', message: '', signature: '', order: 0, revealCondition: 'on_unlock' }]
  };
  hunt.gifts.push(gift);
  await hunt.save();
  res.status(201).json(await serializeAdminGiftHunt(hunt));
});

app.patch('/api/admin/gift-hunt/:journeyId/gifts/:giftId', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Gift hunt management requires MongoDB' });
  if (!validObjectId(req.params.journeyId) || !validObjectId(req.params.giftId)) return res.status(400).json({ message: 'Gift hunt or gift ID is invalid' });
  const hunt = await GiftHunt.findOne({ journey: req.params.journeyId, admin: req.user.id });
  if (!hunt) return res.status(404).json({ message: 'Gift hunt not found' });
  const gift = hunt.gifts.id(req.params.giftId);
  if (!gift) return res.status(404).json({ message: 'Gift not found' });
  const input = req.body || {};
  const stringFields = { name: 120, privateLocation: 500, clue: 1200, hint: 500, nextClue: 1200 };
  for (const [field, maximum] of Object.entries(stringFields)) {
    if (input[field] === undefined) continue;
    if (typeof input[field] !== 'string' || input[field].length > maximum || (field === 'name' && !input[field].trim())) {
      return res.status(400).json({ message: `${field} is invalid` });
    }
    gift[field] = input[field].trim();
  }
  for (const field of ['photoProofRequired', 'ownerApprovalRequired', 'active']) {
    if (input[field] === undefined) continue;
    if (typeof input[field] !== 'boolean') return res.status(400).json({ message: `${field} must be true or false` });
    gift[field] = input[field];
  }
  if (input.unlockMode !== undefined) {
    if (!['automatic', 'manual'].includes(input.unlockMode)) return res.status(400).json({ message: 'Unlock mode is invalid' });
    gift.unlockMode = input.unlockMode;
    if (input.unlockMode === 'automatic') {
      gift.manuallyUnlockedAt = undefined;
      gift.manuallyUnlockedBy = undefined;
    }
  }
  if (input.previewMediaId !== undefined) {
    if (input.previewMediaId === null || input.previewMediaId === '') gift.previewMedia = undefined;
    else {
      if (!validObjectId(input.previewMediaId)) return res.status(400).json({ message: 'Preview media ID is invalid' });
      const media = await MediaAsset.exists({
        _id: input.previewMediaId, journey: hunt.journey, giftItem: gift._id, owner: req.user.id, purpose: 'gift-preview', resourceType: 'image'
      });
      if (!media) return res.status(400).json({ message: 'Preview image must be uploaded to this gift' });
      gift.previewMedia = input.previewMediaId;
    }
  }
  if (input.notes !== undefined) {
    if (!Array.isArray(input.notes) || input.notes.length > 20) return res.status(400).json({ message: 'A gift can have up to 20 personal notes' });
    const notes = [];
    for (const [index, note] of input.notes.entries()) {
      if (!note || typeof note !== 'object' || Array.isArray(note)) return res.status(400).json({ message: 'A personal note is invalid' });
      const noteFields = { heading: 120, message: 2000, signature: 120 };
      for (const [field, maximum] of Object.entries(noteFields)) {
        if (note[field] !== undefined && (typeof note[field] !== 'string' || note[field].length > maximum)) {
          return res.status(400).json({ message: `Personal note ${field} is invalid` });
        }
      }
      const revealCondition = note.revealCondition === undefined ? 'on_unlock' : note.revealCondition;
      if (!['on_unlock', 'on_discovery'].includes(revealCondition)) return res.status(400).json({ message: 'Personal note reveal condition is invalid' });
      let handwrittenMedia;
      if (note.handwrittenMediaId) {
        if (!validObjectId(note.handwrittenMediaId)) return res.status(400).json({ message: 'Handwritten note image ID is invalid' });
        const media = await MediaAsset.exists({
          _id: note.handwrittenMediaId,
          journey: hunt.journey,
          giftItem: gift._id,
          giftNote: note._id,
          owner: req.user.id,
          purpose: 'gift-note',
          resourceType: 'image'
        });
        if (!media) return res.status(400).json({ message: 'Handwritten image must be uploaded to this personal note' });
        handwrittenMedia = note.handwrittenMediaId;
      }
      notes.push({
        _id: note._id && validObjectId(String(note._id)) ? note._id : undefined,
        heading: typeof note.heading === 'string' ? note.heading.trim() : '',
        message: typeof note.message === 'string' ? note.message.trim() : '',
        signature: typeof note.signature === 'string' ? note.signature.trim() : '',
        handwrittenMedia,
        order: index,
        revealCondition
      });
    }
    gift.notes = notes;
  }
  await hunt.save();
  res.json(await serializeAdminGiftHunt(hunt));
});

app.post('/api/admin/gift-hunt/:journeyId/reorder', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Gift hunt management requires MongoDB' });
  if (!validObjectId(req.params.journeyId)) return res.status(400).json({ message: 'Journey ID is invalid' });
  const hunt = await GiftHunt.findOne({ journey: req.params.journeyId, admin: req.user.id });
  if (!hunt) return res.status(404).json({ message: 'Gift hunt not found' });
  if (await GiftDiscovery.exists({ hunt: hunt._id })) return res.status(409).json({ message: 'Gift order cannot change after discovery history exists' });
  const ids = req.body?.giftIds;
  const currentIds = hunt.gifts.map(gift => String(gift._id));
  if (!Array.isArray(ids) || ids.length !== currentIds.length || new Set(ids).size !== ids.length
    || ids.some(id => !validObjectId(id) || !currentIds.includes(id))) {
    return res.status(400).json({ message: 'Gift order must include each gift exactly once' });
  }
  const byId = new Map(hunt.gifts.map(gift => [String(gift._id), gift]));
  hunt.gifts = ids.map((id, index) => ({ ...byId.get(id).toObject(), number: index + 1 }));
  await hunt.save();
  res.json(await serializeAdminGiftHunt(hunt));
});

app.delete('/api/admin/gift-hunt/:journeyId/gifts/:giftId', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Gift hunt management requires MongoDB' });
  if (!validObjectId(req.params.journeyId) || !validObjectId(req.params.giftId)) return res.status(400).json({ message: 'Gift hunt or gift ID is invalid' });
  const hunt = await GiftHunt.findOne({ journey: req.params.journeyId, admin: req.user.id });
  if (!hunt) return res.status(404).json({ message: 'Gift hunt not found' });
  const gift = hunt.gifts.id(req.params.giftId);
  if (!gift) return res.status(404).json({ message: 'Gift not found' });
  if (await GiftDiscovery.exists({ hunt: hunt._id, giftId: gift._id })) gift.active = false;
  else hunt.gifts.pull({ _id: gift._id });
  hunt.gifts.filter(item => item.active).sort((left, right) => left.number - right.number).forEach((item, index) => { item.number = index + 1; });
  await hunt.save();
  res.json(await serializeAdminGiftHunt(hunt));
});

app.post('/api/admin/gift-hunt/:journeyId/gifts/:giftId/unlock', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Gift hunt management requires MongoDB' });
  if (!validObjectId(req.params.journeyId) || !validObjectId(req.params.giftId)) return res.status(400).json({ message: 'Gift hunt or gift ID is invalid' });
  const hunt = await GiftHunt.findOne({ journey: req.params.journeyId, admin: req.user.id });
  if (!hunt || hunt.status !== 'published') return res.status(404).json({ message: 'Published gift hunt not found' });
  const gifts = hunt.gifts.filter(gift => gift.active).sort((left, right) => left.number - right.number);
  const index = gifts.findIndex(gift => String(gift._id) === req.params.giftId);
  if (index <= 0 || gifts[index].unlockMode !== 'manual') return res.status(400).json({ message: 'Only the next manually gated gift can be unlocked' });
  const previous = await GiftDiscovery.findOne({ hunt: hunt._id, giftId: gifts[index - 1]._id, status: 'discovered' });
  if (!previous) return res.status(409).json({ message: 'The previous gift must be confirmed before unlocking this gift' });
  gifts[index].manuallyUnlockedAt = new Date();
  gifts[index].manuallyUnlockedBy = req.user.id;
  await hunt.save();
  res.json(await serializeAdminGiftHunt(hunt));
});

app.get('/api/admin/gift-hunt/:journeyId/gifts/:giftId/preview', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI || !validObjectId(req.params.journeyId) || !validObjectId(req.params.giftId)) {
    return res.status(400).json({ message: 'Journey or gift ID is invalid' });
  }
  const hunt = await GiftHunt.findOne({ journey: req.params.journeyId, admin: req.user.id });
  const gift = hunt?.gifts.id(req.params.giftId);
  if (!gift) return res.status(404).json({ message: 'Gift not found' });
  const context = await getRecipientGiftHuntContextForPreview(hunt, gift);
  res.json({ gift: context });
});

app.get('/api/admin/gift-hunt/:journeyId/history', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI || !validObjectId(req.params.journeyId)) return res.status(400).json({ message: 'Journey ID is invalid' });
  const hunt = await GiftHunt.findOne({ journey: req.params.journeyId, admin: req.user.id });
  if (!hunt) return res.status(404).json({ message: 'Gift hunt not found' });
  const payload = await serializeAdminGiftHunt(hunt);
  res.json({ discoveries: payload.discoveries });
});

app.post('/api/admin/gift-hunt/:journeyId/upload-signature', auth('admin'), async (req, res) => {
  const { giftId, noteId, purpose } = req.body || {};
  if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
    return res.status(503).json({ message: 'Cloudinary credentials are required for private gift images' });
  }
  if (!validObjectId(req.params.journeyId) || !validObjectId(giftId) || !['gift-preview', 'gift-note'].includes(purpose)) {
    return res.status(400).json({ message: 'Gift image upload details are invalid' });
  }
  const hunt = await GiftHunt.findOne({ journey: req.params.journeyId, admin: req.user.id });
  const gift = hunt?.gifts.id(giftId);
  if (!gift) return res.status(404).json({ message: 'Gift not found' });
  let note;
  if (purpose === 'gift-note') {
    note = gift.notes.id(noteId);
    if (!note) return res.status(404).json({ message: 'Personal note not found' });
  }
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET
  });
  const timestamp = Math.round(Date.now() / 1000);
  const publicId = crypto.randomUUID();
  const folder = `secret-journey/journey-${hunt.journey}/admin-${req.user.id}/gift-hunt/gift-${gift._id}/${purpose}${note ? `/note-${note._id}` : ''}`;
  const allowedFormats = 'jpg,jpeg,png,webp';
  const signature = cloudinary.utils.api_sign_request({
    timestamp, folder, public_id: publicId, type: 'authenticated', allowed_formats: allowedFormats
  }, process.env.CLOUDINARY_API_SECRET);
  res.json({
    timestamp, signature, folder, publicId, allowedFormats,
    cloudName: process.env.CLOUDINARY_CLOUD_NAME, apiKey: process.env.CLOUDINARY_API_KEY, uploadType: 'authenticated'
  });
});

app.post('/api/admin/gift-hunt/:journeyId/media/confirm', auth('admin'), async (req, res) => {
  const { giftId, noteId, purpose, publicId, resourceType = 'image', title } = req.body || {};
  if (!validObjectId(req.params.journeyId) || !validObjectId(giftId) || !['gift-preview', 'gift-note'].includes(purpose)
    || resourceType !== 'image' || !isGeneratedPublicId(publicId)) {
    return res.status(400).json({ message: 'Gift image details are invalid' });
  }
  const hunt = await GiftHunt.findOne({ journey: req.params.journeyId, admin: req.user.id });
  const gift = hunt?.gifts.id(giftId);
  if (!gift) return res.status(404).json({ message: 'Gift not found' });
  let note;
  if (purpose === 'gift-note') {
    note = gift.notes.id(noteId);
    if (!note) return res.status(404).json({ message: 'Personal note not found' });
  }
  if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
    return res.status(503).json({ message: 'Cloudinary credentials are required to confirm private gift images' });
  }
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET
  });
  const folder = `secret-journey/journey-${hunt.journey}/admin-${req.user.id}/gift-hunt/gift-${gift._id}/${purpose}${note ? `/note-${note._id}` : ''}`;
  const cloudAsset = await findVerifiedCloudinaryAsset(publicId, 'image', folder);
  if (!cloudAsset) return res.status(403).json({ message: 'Image does not belong to this gift and upload purpose' });
  const validationError = validateGiftImageUpload(cloudAsset);
  if (validationError) return res.status(validationError.status).json({ message: validationError.message });
  const asset = await MediaAsset.create({
    journey: hunt.journey,
    giftItem: gift._id,
    giftNote: note?._id,
    owner: req.user.id,
    purpose,
    cloudinaryPublicId: cloudAsset.public_id,
    format: cloudAsset.format,
    resourceType: 'image',
    title: typeof title === 'string' ? title.slice(0, 120) : undefined,
    approvalStatus: 'approved'
  });
  if (purpose === 'gift-preview') gift.previewMedia = asset._id;
  else note.handwrittenMedia = asset._id;
  await hunt.save();
  res.status(201).json({ media: mediaForResponse(asset) });
});

app.post('/api/admin/gift-hunt/:journeyId/discoveries/:discoveryId/review', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI || !validObjectId(req.params.journeyId) || !validObjectId(req.params.discoveryId)) {
    return res.status(400).json({ message: 'Journey or discovery ID is invalid' });
  }
  const { status, message = '' } = req.body || {};
  if (!['approved', 'rejected'].includes(status) || typeof message !== 'string' || message.length > 500) {
    return res.status(400).json({ message: 'Review status or message is invalid' });
  }
  const hunt = await GiftHunt.findOne({ journey: req.params.journeyId, admin: req.user.id });
  if (!hunt) return res.status(404).json({ message: 'Gift hunt not found' });
  const discovery = await GiftDiscovery.findOne({ _id: req.params.discoveryId, hunt: hunt._id, journey: hunt.journey });
  if (!discovery || discovery.status !== 'pending_review') return res.status(404).json({ message: 'Pending discovery not found' });
  discovery.status = status === 'approved' ? 'discovered' : 'rejected';
  discovery.reviewedAt = new Date();
  discovery.reviewedBy = req.user.id;
  discovery.reviewMessage = message.trim();
  discovery.history.push({ status: discovery.status, message: discovery.reviewMessage, actor: req.user.id });
  await discovery.save();
  const activeGifts = hunt.gifts.filter(gift => gift.active);
  const completed = activeGifts.length > 0 && await Promise.all(activeGifts.map(gift => GiftDiscovery.exists({
    hunt: hunt._id, giftId: gift._id, status: 'discovered'
  }))).then(results => results.every(Boolean));
  if (completed) {
    hunt.status = 'completed';
    await hunt.save();
  }
  await createNotification({
    user: discovery.recipient,
    title: status === 'approved' ? 'A gift discovery was approved' : 'A gift discovery needs another try',
    message: discovery.reviewMessage || (status === 'approved' ? 'Your gift discovery is approved. The next clue is ready.' : 'Your gift discovery was not approved yet. You can try again.'),
    type: 'gift_discovery_result',
    relatedRecordId: discovery._id,
    relatedUser: discovery.recipient,
    journey: discovery.journey,
    path: '/recipient',
    section: 'gift-hunt',
    query: { journeyId: discovery.journey, recordId: discovery._id, giftId: discovery.giftId, recipientId: discovery.recipient }
  });
  res.json({ discovery: { _id: discovery._id, status: discovery.status, reviewMessage: discovery.reviewMessage }, completed });
});

app.post('/api/recipient/gift-hunt/:giftId/upload-signature', auth('recipient'), giftUploadRateLimit, async (req, res) => {
  if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
    return res.status(503).json({ message: 'Cloudinary credentials are required for private proof uploads' });
  }
  if (!validObjectId(req.params.giftId)) return res.status(400).json({ message: 'Gift ID is invalid' });
  const context = await getRecipientGiftHuntContext(req.user.id);
  if (context.error) return res.status(403).json({ message: context.error });
  const gift = context.gifts[context.visibleThrough];
  if (!gift || context.waitingForManualUnlock || String(gift._id) !== req.params.giftId
    || context.discoveryByGift.get(String(gift._id))?.status === 'discovered') {
    return res.status(403).json({ message: 'Proof can only be uploaded for the currently unlocked gift' });
  }
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET
  });
  const timestamp = Math.round(Date.now() / 1000);
  const publicId = crypto.randomUUID();
  const folder = `secret-journey/journey-${context.session.journey}/recipient-${req.user.id}/gift-hunt/gift-${gift._id}/gift-proof`;
  const allowedFormats = 'jpg,jpeg,png,webp';
  const signature = cloudinary.utils.api_sign_request({
    timestamp, folder, public_id: publicId, type: 'authenticated', allowed_formats: allowedFormats
  }, process.env.CLOUDINARY_API_SECRET);
  res.json({
    timestamp, signature, folder, publicId, allowedFormats,
    cloudName: process.env.CLOUDINARY_CLOUD_NAME, apiKey: process.env.CLOUDINARY_API_KEY, uploadType: 'authenticated'
  });
});

app.post('/api/recipient/gift-hunt/:giftId/media/confirm', auth('recipient'), giftUploadRateLimit, async (req, res) => {
  const { publicId, resourceType = 'image' } = req.body || {};
  if (!validObjectId(req.params.giftId) || resourceType !== 'image' || !isGeneratedPublicId(publicId)) {
    return res.status(400).json({ message: 'Proof image details are invalid' });
  }
  const context = await getRecipientGiftHuntContext(req.user.id);
  if (context.error) return res.status(403).json({ message: context.error });
  const gift = context.gifts[context.visibleThrough];
  if (!gift || context.waitingForManualUnlock || String(gift._id) !== req.params.giftId
    || context.discoveryByGift.get(String(gift._id))?.status === 'discovered') {
    return res.status(403).json({ message: 'Proof can only be confirmed for the currently unlocked gift' });
  }
  if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
    return res.status(503).json({ message: 'Cloudinary credentials are required to confirm private proof images' });
  }
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET
  });
  const folder = `secret-journey/journey-${context.session.journey}/recipient-${req.user.id}/gift-hunt/gift-${gift._id}/gift-proof`;
  const cloudAsset = await findVerifiedCloudinaryAsset(publicId, 'image', folder);
  if (!cloudAsset) return res.status(403).json({ message: 'Proof image does not belong to this gift and recipient' });
  const validationError = validateGiftImageUpload(cloudAsset);
  if (validationError) {
    return res.status(validationError.status).json({
      message: validationError.status === 413 ? 'Proof images must be 10 MB or smaller' : validationError.message
    });
  }
  const asset = await MediaAsset.create({
    journey: context.session.journey,
    giftItem: gift._id,
    owner: req.user.id,
    purpose: 'gift-proof',
    cloudinaryPublicId: cloudAsset.public_id,
    format: cloudAsset.format,
    resourceType: 'image',
    approvalStatus: 'pending'
  });
  res.status(201).json({ mediaId: asset._id });
});

app.get('/api/recipient/gift-hunt', auth('recipient'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'The gift hunt requires a verified database-backed journey' });
  const context = await getRecipientGiftHuntContext(req.user.id);
  if (context.error) return res.status(403).json({ message: context.error });
  res.json(await serializeRecipientGiftHunt(context));
});

app.post('/api/recipient/gift-hunt/:giftId/confirm', auth('recipient'), giftDiscoveryRateLimit, async (req, res) => {
  if (!process.env.MONGODB_URI || !validObjectId(req.params.giftId)) return res.status(400).json({ message: 'Gift ID is invalid' });
  const context = await getRecipientGiftHuntContext(req.user.id);
  if (context.error) return res.status(403).json({ message: context.error });
  if (context.hunt.status !== 'published') return res.status(409).json({ message: 'The gift hunt is not accepting discoveries' });
  const gift = context.gifts[context.visibleThrough];
  if (!gift || context.waitingForManualUnlock || String(gift._id) !== req.params.giftId
    || context.discoveryByGift.get(String(gift._id))?.status === 'discovered') {
    return res.status(403).json({ message: 'This gift is not currently unlocked' });
  }
  const proofMediaId = req.body?.proofMediaId;
  let proofMedia;
  if (proofMediaId) {
    if (!validObjectId(proofMediaId)) return res.status(400).json({ message: 'Proof media ID is invalid' });
    proofMedia = await MediaAsset.findOne({
      _id: proofMediaId, journey: context.session.journey, giftItem: gift._id,
      owner: req.user.id, purpose: 'gift-proof', resourceType: 'image'
    }).select('_id');
    if (!proofMedia) return res.status(400).json({ message: 'Proof must be uploaded for the currently unlocked gift' });
  }
  if (gift.photoProofRequired && !proofMedia) return res.status(400).json({ message: 'A photo of the found gift is required' });
  const nextStatus = gift.ownerApprovalRequired ? 'pending_review' : 'discovered';
  let discovery = context.discoveryByGift.get(String(gift._id));
  if (discovery && discovery.status !== 'rejected') return res.status(409).json({ message: 'This gift discovery was already submitted' });
  if (discovery) {
    discovery.status = nextStatus;
    discovery.proofMedia = proofMedia?._id;
    discovery.confirmedAt = new Date();
    discovery.reviewedAt = undefined;
    discovery.reviewedBy = undefined;
    discovery.reviewMessage = '';
    discovery.history.push({ status: nextStatus, actor: req.user.id });
  } else {
    discovery = new GiftDiscovery({
      hunt: context.hunt._id, journey: context.session.journey, giftId: gift._id,
      recipient: req.user.id, status: nextStatus, proofMedia: proofMedia?._id,
      confirmedAt: new Date(), history: [{ status: nextStatus, actor: req.user.id }]
    });
  }
  try {
    await discovery.save();
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: 'This gift discovery was already submitted' });
    throw error;
  }
  if (nextStatus === 'pending_review') {
    await createNotification({
      user: context.hunt.admin,
      title: 'A gift discovery needs review',
      message: `Gift ${gift.number} is ready for your approval.`,
      type: 'gift_discovery_review',
      relatedRecordId: discovery._id,
      relatedUser: req.user.id,
      journey: context.journey._id,
      path: '/admin',
      section: 'gift-map',
      query: { journeyId: context.journey._id, recordId: discovery._id, giftId: gift._id, recipientId: req.user.id }
    });
  } else {
    const allDiscovered = context.gifts.every(item =>
      String(item._id) === String(gift._id) || context.discoveryByGift.get(String(item._id))?.status === 'discovered'
    );
    if (allDiscovered) {
      context.hunt.status = 'completed';
      await context.hunt.save();
    }
  }
  res.status(201).json({ discovery: { _id: discovery._id, status: discovery.status, confirmedAt: discovery.confirmedAt } });
});

app.get('/api/admin/stage-templates', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Stage templates require MongoDB' });
  const filter = { owner: req.user.id };
  if (req.query.includeArchived !== 'true') filter.archived = false;
  const templates = await StageTemplate.find(filter).sort({ updatedAt: -1 });
  res.json({ templates: templates.map(stageTemplateForResponse) });
});

app.post('/api/admin/stage-templates', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Stage templates require MongoDB' });
  const { name, type, config = {} } = req.body || {};
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 120) {
    return res.status(400).json({ message: 'Template name is required and must be 120 characters or fewer' });
  }
  if (!stageTypes.includes(type)) return res.status(400).json({ message: 'Stage type must be story, quiz, memory, or mixed' });
  if (!isRecord(config) || Object.keys(config).some(key => !stageConfigFields.includes(key))) {
    return res.status(400).json({ message: 'Template config must contain only supported stage configuration fields' });
  }
  const cleanConfig = templateConfigFromInput(config);
  if (await validateStageConfig(configForStage(cleanConfig))) return res.status(400).json({ message: 'Stage configuration is invalid' });
  const template = await StageTemplate.create({
    owner: req.user.id, name: name.trim(), type, ...cleanConfig
  });
  res.status(201).json({ template: stageTemplateForResponse(template) });
});

app.patch('/api/admin/stage-templates/:templateId', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Stage templates require MongoDB' });
  if (!validObjectId(req.params.templateId)) return res.status(400).json({ message: 'Template ID is invalid' });
  const template = await StageTemplate.findOne({ _id: req.params.templateId, owner: req.user.id });
  if (!template) return res.status(404).json({ message: 'Stage template not found' });
  const { name, type, config, archived } = req.body || {};
  if (name !== undefined) {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 120) return res.status(400).json({ message: 'Template name is required and must be 120 characters or fewer' });
    template.name = name.trim();
  }
  if (type !== undefined) {
    if (!stageTypes.includes(type)) return res.status(400).json({ message: 'Stage type must be story, quiz, memory, or mixed' });
    template.type = type;
  }
  if (config !== undefined) {
    if (!isRecord(config) || Object.keys(config).some(key => !stageConfigFields.includes(key))) {
      return res.status(400).json({ message: 'Template config must contain only supported stage configuration fields' });
    }
    const cleanConfig = templateConfigFromInput(config);
    if (await validateStageConfig(configForStage(cleanConfig))) return res.status(400).json({ message: 'Stage configuration is invalid' });
    for (const field of stageConfigFields) {
      if (Object.prototype.hasOwnProperty.call(cleanConfig, field)) template[field] = cleanConfig[field];
    }
  }
  if (archived !== undefined) {
    if (typeof archived !== 'boolean') return res.status(400).json({ message: 'Archived must be a boolean' });
    template.archived = archived;
    template.archivedAt = archived ? template.archivedAt || new Date() : undefined;
  }
  await template.save();
  res.json({ template: stageTemplateForResponse(template) });
});

app.delete('/api/admin/stage-templates/:templateId', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Stage templates require MongoDB' });
  if (!validObjectId(req.params.templateId)) return res.status(400).json({ message: 'Template ID is invalid' });
  const template = await StageTemplate.findOne({ _id: req.params.templateId, owner: req.user.id });
  if (!template) return res.status(404).json({ message: 'Stage template not found' });
  template.archived = true;
  template.archivedAt = template.archivedAt || new Date();
  await template.save();
  res.json({ template: stageTemplateForResponse(template) });
});

app.post('/api/admin/stage-templates/:templateId/duplicate', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Stage templates require MongoDB' });
  if (!validObjectId(req.params.templateId)) return res.status(400).json({ message: 'Template ID is invalid' });
  const source = await StageTemplate.findOne({ _id: req.params.templateId, owner: req.user.id });
  if (!source) return res.status(404).json({ message: 'Stage template not found' });
  const data = source.toObject();
  delete data._id;
  delete data.__v;
  delete data.createdAt;
  delete data.updatedAt;
  const template = await StageTemplate.create({
    ...data, name: `${source.name} (copy)`, archived: false, archivedAt: undefined
  });
  res.status(201).json({ template: stageTemplateForResponse(template) });
});

app.post('/api/admin/stage-templates/:templateId/apply', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Stage templates require MongoDB' });
  if (!validObjectId(req.params.templateId) || !validObjectId(req.body?.stageId)) {
    return res.status(400).json({ message: 'A valid template ID and stage ID are required' });
  }
  const template = await StageTemplate.findOne({ _id: req.params.templateId, owner: req.user.id });
  if (!template) return res.status(404).json({ message: 'Stage template not found' });
  if (template.archived) return res.status(409).json({ message: 'Archived templates cannot be applied' });
  const stage = await Stage.findById(req.body.stageId);
  if (!stage) return res.status(404).json({ message: 'Stage not found' });
  const journey = await Journey.findOne({ _id: stage.journey, admin: req.user.id });
  if (!journey) return res.status(403).json({ message: 'Not authorized to edit this stage' });
  stage.type = template.type;
  for (const field of ['experience', 'memory', 'completionRules', 'quiz']) {
    if (template[field] !== undefined) stage[field] = template[field];
  }
  if (template.letter !== undefined) {
    const existingLetter = stage.letter?.toObject?.() || {};
    const templateLetter = template.letter.toObject?.() || template.letter;
    delete templateLetter.imageMedia;
    stage.letter = { ...existingLetter, ...templateLetter };
  }
  const config = Object.fromEntries(stageConfigFields.map(field => [field, stage[field]?.toObject?.() || stage[field]]));
  if (await validateStageConfig(configForStage(config))) return res.status(400).json({ message: 'Stage configuration is invalid' });
  await stage.save();
  res.json({ stage: stage.toObject() });
});

app.get('/api/admin/stages/:stageId', auth('admin'), async (req, res) => {
  const stage = await Stage.findById(req.params.stageId)
    .populate('instructionMedia')
    .populate('coverMedia')
    .populate('flyerMedia')
    .populate('letter.imageMedia');
  if (!stage) return res.status(404).json({ message: 'Stage not found' });
  const journey = await Journey.findOne({ _id: stage.journey, admin: req.user.id });
  if (!journey) return res.status(403).json({ message: 'Not authorized to view this stage' });
  res.json({ stage: stageForResponse(stage, false, true) });
});

app.post('/api/admin/journey', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Configure MONGODB_URI before creating a production journey' });
  const { title, recipientName, recipientEmail, subtitle, description, coverImage, theme, recipientAssignments } = req.body || {};
  if (!title?.trim() || !recipientName?.trim()) return res.status(400).json({ message: 'Journey title and recipient name are required' });
  const assignments = Array.isArray(recipientAssignments) ? recipientAssignments.filter(validObjectId) : [];
  const journey = await Journey.create({
    title: title.trim(),
    recipientName: recipientName.trim(),
    recipientEmail: recipientEmail?.toLowerCase(),
    subtitle,
    description,
    coverImage,
    theme: isRecord(theme) ? theme : {},
    recipientAssignments: assignments,
    admin: req.user.id,
    status: 'draft',
    publicationStatus: 'draft'
  });
  res.status(201).json(journey);
});

app.patch('/api/admin/journey/:journeyId/status', auth('admin'), async (req, res) => {
  const { status } = req.body || {};
  if (!['draft', 'active', 'paused', 'completed', 'published', 'unpublished', 'archived'].includes(status)) return res.status(400).json({ message: 'Journey status is invalid' });
  const update = { status };
  if (status === 'published') {
    update.status = 'active';
    update.publicationStatus = 'published';
    update.publishedAt = new Date();
  } else if (status === 'active') {
    update.publicationStatus = 'published';
    update.publishedAt = new Date();
  } else if (status === 'draft') {
    update.publicationStatus = 'draft';
  } else if (status === 'unpublished') {
    update.status = 'paused';
    update.publicationStatus = 'unpublished';
  } else if (status === 'archived') {
    update.status = 'archived';
    update.publicationStatus = 'archived';
  }
  const journey = await Journey.findOneAndUpdate({ _id: req.params.journeyId, admin: req.user.id }, { $set: update }, { returnDocument: 'after' });
  if (!journey) return res.status(404).json({ message: 'Journey not found' });
  res.json(journey);
});

app.delete('/api/admin/journeys/:journeyId', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Journey deletion requires MongoDB' });
  if (!validObjectId(req.params.journeyId)) return res.status(400).json({ message: 'Journey ID is invalid' });
  const journey = await Journey.findOne({ _id: req.params.journeyId, admin: req.user.id });
  if (!journey) return res.status(404).json({ message: 'Journey not found' });

  const mediaAssets = await MediaAsset.find({ journey: journey._id }).select('cloudinaryPublicId resourceType').lean();
  if (mediaAssets.length) {
    if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
      return res.status(503).json({ message: 'Cloudinary credentials are required to safely delete this journey and its media' });
    }
    cloudinary.config({
      cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
      api_key: process.env.CLOUDINARY_API_KEY,
      api_secret: process.env.CLOUDINARY_API_SECRET
    });
    const cleanupFailures = [];
    for (const asset of mediaAssets) {
      try {
        const result = await cloudinary.uploader.destroy(asset.cloudinaryPublicId, {
          resource_type: asset.resourceType,
          type: 'authenticated',
          invalidate: true
        });
        if (!['ok', 'not found'].includes(result?.result)) cleanupFailures.push(asset._id);
      } catch {
        cleanupFailures.push(asset._id);
      }
    }
    if (cleanupFailures.length) {
      return res.status(502).json({
        message: 'Some private media could not be deleted. No journey records were removed; retry after checking Cloudinary.',
        failedMediaCount: cleanupFailures.length
      });
    }
  }

  const session = await mongoose.startSession();
  let journeyStillOwned = false;
  try {
    await session.withTransaction(async () => {
      const currentJourney = await Journey.findOne({ _id: journey._id, admin: req.user.id }).session(session);
      if (!currentJourney) return;
      journeyStillOwned = true;
      await GiftDiscovery.deleteMany({ journey: journey._id }).session(session);
      await GiftHunt.deleteMany({ journey: journey._id }).session(session);
      await ChapterUnlockException.deleteMany({ journeyId: journey._id }).session(session);
      await HelpConversation.deleteMany({ journey: journey._id }).session(session);
      await JourneySession.deleteMany({ journey: journey._id }).session(session);
      await JourneyProgress.deleteMany({ journey: journey._id }).session(session);
      await ChapterProgress.deleteMany({ journey: journey._id }).session(session);
      await LetterProgress.deleteMany({ journey: journey._id }).session(session);
      await QuizAttempt.deleteMany({ journey: journey._id }).session(session);
      await FamilyParticipant.deleteMany({ journey: journey._id }).session(session);
      await MediaAsset.deleteMany({ journey: journey._id }).session(session);
      await Submission.deleteMany({ journey: journey._id }).session(session);
      await QRInvitation.deleteMany({ journey: journey._id }).session(session);
      await Notification.deleteMany({ journey: journey._id }).session(session);
      await FinalFilm.deleteMany({ journey: journey._id }).session(session);
      await Stage.deleteMany({ journey: journey._id }).session(session);
      await Journey.deleteOne({ _id: journey._id, admin: req.user.id }).session(session);
    });
  } finally {
    await session.endSession();
  }
  if (!journeyStillOwned) return res.status(404).json({ message: 'Journey not found' });
  return res.json({ deleted: true, journeyId: String(journey._id), mediaDeleted: mediaAssets.length });
});

app.patch('/api/admin/journey/:journeyId', auth('admin'), async (req, res) => {
  const { title, recipientName, recipientEmail, minimumParticipants, welcomeVideo, subtitle, description, coverImage, theme, recipientAssignments, estimatedMinutes } = req.body || {};
  const journey = await Journey.findOne({ _id: req.params.journeyId, admin: req.user.id });
  if (!journey) return res.status(404).json({ message: 'Journey not found' });
  if (title !== undefined) {
    if (!title.trim()) return res.status(400).json({ message: 'Journey title cannot be empty' });
    journey.title = title.trim();
  }
  if (recipientName !== undefined) {
    if (!recipientName.trim()) return res.status(400).json({ message: 'Recipient name cannot be empty' });
    journey.recipientName = recipientName.trim();
  }
  if (recipientEmail !== undefined) {
    journey.recipientEmail = recipientEmail ? recipientEmail.toLowerCase() : undefined;
  }
  if (subtitle !== undefined) journey.subtitle = subtitle;
  if (description !== undefined) journey.description = description;
  if (coverImage !== undefined) journey.coverImage = coverImage;
  if (isRecord(theme)) journey.theme = theme;
  if (Array.isArray(recipientAssignments)) journey.recipientAssignments = recipientAssignments.filter(validObjectId);
  if (estimatedMinutes !== undefined) journey.settings.estimatedMinutes = Math.max(0, Number(estimatedMinutes) || 0);
  if (minimumParticipants !== undefined) journey.settings.minimumParticipants = Math.max(1, Number(minimumParticipants) || 4);
  if (welcomeVideo !== undefined) journey.settings.welcomeVideo = welcomeVideo;
  await journey.save();
  res.json(journey);
});

app.post('/api/admin/stages', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Configure MONGODB_URI before creating stages' });
  const { journeyId, title, type, subtitle, description, instructions, completionMessage, participantRequirement, requiredUploads, status } = req.body || {};
  if (!validObjectId(journeyId)) return res.status(400).json({ message: 'A valid journey ID is required to create a stage' });
  if (typeof title !== 'string' || !title.trim()) return res.status(400).json({ message: 'Stage title is required' });
  if (type !== undefined && !['story', 'quiz', 'memory', 'mixed'].includes(type)) return res.status(400).json({ message: 'Stage type must be story, quiz, memory, or mixed' });
  if (instructions !== undefined && (typeof instructions !== 'string' || instructions.length > 5000)) return res.status(400).json({ message: 'Recipient instructions must be 5,000 characters or fewer' });
  if (completionMessage !== undefined && (typeof completionMessage !== 'string' || completionMessage.length > 2000)) return res.status(400).json({ message: 'Completion message must be 2,000 characters or fewer' });
  if (status !== undefined && !['draft', 'active', 'locked'].includes(status)) return res.status(400).json({ message: 'Stage status is invalid' });
  if (requiredUploads !== undefined && (!Number.isInteger(Number(requiredUploads)) || Number(requiredUploads) < 0 || Number(requiredUploads) > 20)) return res.status(400).json({ message: 'Required uploads must be a whole number between 0 and 20' });
  if (participantRequirement !== undefined && (!Number.isInteger(Number(participantRequirement)) || Number(participantRequirement) < 0 || Number(participantRequirement) > 20)) return res.status(400).json({ message: 'Required participants must be a whole number between 0 and 20' });
  const stageConfig = {};
  for (const field of stageConfigFields) if (req.body?.[field] !== undefined) stageConfig[field] = req.body[field];
  if (stageConfig.quiz !== undefined && (!isRecord(stageConfig.quiz) || !Array.isArray(stageConfig.quiz.questions))) {
    return res.status(400).json({ message: 'Quiz configuration must include a questions list' });
  }
  const cleanStageConfig = configForStage(stageConfig);
  if (await validateStageConfig(cleanStageConfig)) return res.status(400).json({ message: 'Stage configuration is invalid' });
  const journey = await Journey.findOne({ _id: journeyId, admin: req.user.id });
  if (!journey) return res.status(404).json({ message: 'Journey not found' });
  if (status === 'active' && await Stage.exists({ journey: journey._id, status: 'active' })) {
    return res.status(409).json({ message: 'A stage is already published. Save this stage as a draft, then use Publish to replace the currently active stage.' });
  }
  const lastStage = await Stage.findOne({ journey: journey._id }).sort({ number: -1 }).select('number').lean();
  const number = (lastStage?.number || 0) + 1;
  const stage = await Stage.create({
    journey: journey._id, number, title: title.trim(), type: type || 'mixed', subtitle, description,
    instructions, completionMessage,
    participantRequirement: Number(participantRequirement) || 0,
    requiredUploads: Number(requiredUploads) || 0,
    ...cleanStageConfig,
    status: status || (number === 1 ? 'active' : 'locked')
  });
  res.status(201).json(stage);
});

app.post('/api/admin/stages/:stageId/duplicate', auth('admin'), async (req, res) => {
  const source = await Stage.findById(req.params.stageId);
  if (!source) return res.status(404).json({ message: 'Stage not found' });
  const journey = await Journey.findOne({ _id: source.journey, admin: req.user.id });
  if (!journey) return res.status(403).json({ message: 'Not authorized to duplicate this stage' });
  const number = await Stage.countDocuments({ journey: journey._id }) + 1;
  const sourceData = source.toObject();
  delete sourceData._id;
  delete sourceData.__v;
  delete sourceData.createdAt;
  delete sourceData.updatedAt;
  delete sourceData.coverMedia;
  delete sourceData.flyerMedia;
  delete sourceData.instructionMedia;
  if (sourceData.letter) delete sourceData.letter.imageMedia;
  const duplicate = await Stage.create({
    ...sourceData,
    number,
    title: `${source.title} (copy)`,
    status: 'draft'
  });
  res.status(201).json(duplicate);
});

app.patch('/api/admin/stages/:stageId/status', auth('admin'), async (req, res) => {
  const { status } = req.body || {};
  if (!['draft', 'active', 'locked'].includes(status)) return res.status(400).json({ message: 'Stage status must be draft, active, or locked' });
  const stage = await Stage.findById(req.params.stageId);
  if (!stage) return res.status(404).json({ message: 'Stage not found' });
  const journey = await Journey.findOne({ _id: stage.journey, admin: req.user.id });
  if (!journey) return res.status(403).json({ message: 'Not authorized to update this stage' });
  if (stage.status === 'completed') return res.status(409).json({ message: 'Completed stages cannot be relocked or republished' });
  if (status === 'active') {
    await Stage.updateMany({ journey: journey._id, status: 'active', _id: { $ne: stage._id } }, { $set: { status: 'locked' } });
  }
  stage.status = status;
  await stage.save();
  res.json({ id: stage._id, status: stage.status });
});

app.patch('/api/admin/stages/:stageId', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'MongoDB is required to edit stages' });
  const stage = await Stage.findById(req.params.stageId);
  if (!stage) return res.status(404).json({ message: 'Stage not found' });
  const journey = await Journey.findOne({ _id: stage.journey, admin: req.user.id });
  if (!journey) return res.status(403).json({ message: 'Not authorized to edit this stage' });
  const { title, type, subtitle, description, instructions, completionMessage, coverImage, instructionVideo, participantRequirement, requiredUploads, unlockRequirements, letter, quiz } = req.body || {};
  if (title !== undefined) {
    if (typeof title !== 'string' || !title.trim()) return res.status(400).json({ message: 'Stage title cannot be empty' });
    stage.title = title.trim();
  }
  if (type !== undefined) {
    if (!['story', 'quiz', 'memory', 'mixed'].includes(type)) return res.status(400).json({ message: 'Stage type must be story, quiz, memory, or mixed' });
    stage.type = type;
  }
  if (subtitle !== undefined) stage.subtitle = subtitle;
  if (description !== undefined) stage.description = description;
  if (instructions !== undefined) {
    if (typeof instructions !== 'string' || instructions.length > 5000) return res.status(400).json({ message: 'Recipient instructions must be 5,000 characters or fewer' });
    stage.instructions = instructions;
  }
  if (completionMessage !== undefined) {
    if (typeof completionMessage !== 'string' || completionMessage.length > 2000) return res.status(400).json({ message: 'Completion message must be 2,000 characters or fewer' });
    stage.completionMessage = completionMessage;
  }
  if (coverImage !== undefined) stage.coverImage = coverImage;
  if (instructionVideo !== undefined) stage.instructionVideo = instructionVideo;
  if (participantRequirement !== undefined) stage.participantRequirement = Math.max(0, Number(participantRequirement) || 0);
  if (requiredUploads !== undefined) {
    if (!Number.isInteger(Number(requiredUploads)) || Number(requiredUploads) < 0 || Number(requiredUploads) > 20) return res.status(400).json({ message: 'Required uploads must be a whole number between 0 and 20' });
    stage.requiredUploads = Number(requiredUploads);
  }
  if (unlockRequirements !== undefined) stage.unlockRequirements = unlockRequirements;
  const stageConfig = {};
  for (const field of ['experience', 'memory', 'completionRules']) {
    if (req.body?.[field] !== undefined) stageConfig[field] = req.body[field];
  }
  if (quiz !== undefined) {
    if (!isRecord(quiz) || !Array.isArray(quiz.questions)) return res.status(400).json({ message: 'Quiz configuration must include a questions list' });
    stageConfig.quiz = quiz;
  }
  if (letter !== undefined) {
    if (!isRecord(letter)) return res.status(400).json({ message: 'Letter configuration must be an object' });
    const nextLetter = { ...(stage.letter?.toObject?.() || {}), ...letter };
    if (letter.imageMedia !== undefined) {
      const imageMedia = await MediaAsset.findOne({ _id: letter.imageMedia, journey: journey._id, stage: stage._id, owner: req.user.id, purpose: 'letter' });
      if (!imageMedia) return res.status(400).json({ message: 'Letter image must be uploaded to this chapter by this admin' });
      nextLetter.imageMedia = imageMedia._id;
    }
    stage.letter = nextLetter;
    stageConfig.letter = nextLetter;
  }
  const cleanStageConfig = configForStage(stageConfig);
  if (await validateStageConfig(cleanStageConfig)) return res.status(400).json({ message: 'Stage configuration is invalid' });
  for (const field of ['experience', 'memory', 'completionRules', 'quiz']) {
    if (cleanStageConfig[field] !== undefined) stage[field] = cleanStageConfig[field];
  }
  if (req.body.coverMedia !== undefined) {
    const coverMedia = await MediaAsset.findOne({ _id: req.body.coverMedia, journey: journey._id, stage: stage._id, owner: req.user.id, purpose: 'cover' });
    if (!coverMedia) return res.status(400).json({ message: 'Cover image must be uploaded to this chapter by this admin' });
    stage.coverMedia = coverMedia._id;
  }
  if (req.body.instructionMedia !== undefined) {
    const instructionMedia = await MediaAsset.findOne({ _id: req.body.instructionMedia, journey: journey._id, stage: stage._id, owner: req.user.id, purpose: 'instruction' });
    if (!instructionMedia) return res.status(400).json({ message: 'Instruction video must be uploaded to this chapter by this admin' });
    stage.instructionMedia = instructionMedia._id;
  }
  await stage.save();
  const safeStage = stage.toObject();
  if (safeStage.quiz?.questions) safeStage.quiz.questions = safeStage.quiz.questions.map(({ answer, ...question }) => question);
  res.json(safeStage);
});

app.delete('/api/admin/stages/:stageId', auth('admin'), async (req, res) => {
  const stage = await Stage.findById(req.params.stageId);
  if (!stage) return res.status(404).json({ message: 'Stage not found' });
  const journey = await Journey.findOne({ _id: stage.journey, admin: req.user.id });
  if (!journey) return res.status(403).json({ message: 'Not authorized to delete this chapter' });
  const used = await Promise.all([
    Submission.exists({ stage: stage._id }),
    FamilyParticipant.exists({ stage: stage._id }),
    LetterProgress.exists({ stage: stage._id }),
    QuizAttempt.exists({ stage: stage._id }),
    MediaAsset.exists({ stage: stage._id })
  ]);
  if (used.some(Boolean)) return res.status(409).json({ message: 'This chapter already has activity or media and cannot be deleted. Keep it locked instead.' });
  await stage.deleteOne();
  const laterStages = await Stage.find({ journey: journey._id, number: { $gt: stage.number } }).sort({ number: 1 });
  await Promise.all(laterStages.map((laterStage, index) => Stage.updateOne({ _id: laterStage._id }, { $set: { number: stage.number + index } })));
  if (stage.status === 'active' && stage.number === 1) {
    await Stage.updateOne({ journey: journey._id, number: 1 }, { $set: { status: 'active' } });
  }
  res.status(204).end();
});

app.post('/api/admin/upload/signature', auth('admin'), async (req, res) => {
  const { journeyId, stageId, purpose } = req.body || {};
  if (!['instruction', 'letter', 'cover', 'flyer', 'welcome', 'final-film'].includes(purpose)) return res.status(400).json({ message: 'Upload purpose is invalid' });
  if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
    return res.status(503).json({ message: 'Cloudinary credentials are required for uploads' });
  }
  const journey = await Journey.findOne({ _id: journeyId, admin: req.user.id });
  if (!journey) return res.status(404).json({ message: 'Journey not found' });
  let stage;
  if (purpose !== 'welcome' && purpose !== 'final-film') {
    stage = await Stage.findOne({ _id: stageId, journey: journey._id });
    if (!stage) return res.status(404).json({ message: 'Stage not found' });
  }
  if (purpose === 'final-film' && !await FinalFilm.exists({ journey: journey._id })) {
    return res.status(409).json({ message: 'Save the final-film manifest before uploading the rendered video' });
  }
  cloudinary.config({ cloud_name: process.env.CLOUDINARY_CLOUD_NAME, api_key: process.env.CLOUDINARY_API_KEY, api_secret: process.env.CLOUDINARY_API_SECRET });
  const timestamp = Math.round(Date.now() / 1000);
  const folder = `secret-journey/journey-${journey._id}/admin-${req.user.id}/${purpose}${stage ? `/stage-${stage._id}` : ''}`;
  const publicId = crypto.randomUUID();
  const allowedFormats = purpose === 'instruction' || purpose === 'welcome' || purpose === 'final-film' ? 'mp4,mov,webm' : 'jpg,jpeg,png,webp';
  const signature = cloudinary.utils.api_sign_request({ timestamp, folder, public_id: publicId, type: 'authenticated', allowed_formats: allowedFormats }, process.env.CLOUDINARY_API_SECRET);
  res.json({ timestamp, signature, folder, publicId, allowedFormats, cloudName: process.env.CLOUDINARY_CLOUD_NAME, apiKey: process.env.CLOUDINARY_API_KEY, uploadType: 'authenticated' });
});

app.post('/api/admin/media/confirm', auth('admin'), async (req, res) => {
  const { journeyId, stageId, purpose, publicId, resourceType, title } = req.body || {};
  if (!['instruction', 'letter', 'cover', 'flyer', 'welcome', 'final-film'].includes(purpose)) return res.status(400).json({ message: 'Upload purpose is invalid' });
  const expectedResourceType = purpose === 'instruction' || purpose === 'welcome' || purpose === 'final-film' ? 'video' : 'image';
  if (!isGeneratedPublicId(publicId) || resourceType !== expectedResourceType) return res.status(400).json({ message: 'The asset identifier or type does not match the selected upload purpose' });
  if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
    return res.status(503).json({ message: 'Cloudinary credentials are required to confirm uploads' });
  }
  const journey = await Journey.findOne({ _id: journeyId, admin: req.user.id });
  if (!journey) return res.status(404).json({ message: 'Journey not found' });
  let stage;
  if (purpose !== 'welcome' && purpose !== 'final-film') {
    stage = await Stage.findOne({ _id: stageId, journey: journey._id });
    if (!stage) return res.status(404).json({ message: 'Stage not found' });
  }
  if (purpose === 'final-film' && !await FinalFilm.exists({ journey: journey._id })) {
    return res.status(409).json({ message: 'Save the final-film manifest before confirming the rendered video' });
  }
  cloudinary.config({ cloud_name: process.env.CLOUDINARY_CLOUD_NAME, api_key: process.env.CLOUDINARY_API_KEY, api_secret: process.env.CLOUDINARY_API_SECRET });
  const expectedFolder = `secret-journey/journey-${journey._id}/admin-${req.user.id}/${purpose}${stage ? `/stage-${stage._id}` : ''}`;
  const cloudAsset = await findVerifiedCloudinaryAsset(publicId, resourceType, expectedFolder);
  if (!cloudAsset) {
    return res.status(403).json({ message: 'Asset does not belong to this journey and upload purpose' });
  }
  if (Number(cloudAsset.bytes) > 100 * 1024 * 1024) return res.status(413).json({ message: 'Media must be 100 MB or smaller' });
  const asset = await MediaAsset.create({
    journey: journey._id, stage: stage?._id, owner: req.user.id, purpose,
    cloudinaryPublicId: cloudAsset.public_id, format: cloudAsset.format,
    resourceType, durationSeconds: resourceType === 'video' ? Number(cloudAsset.duration) || undefined : undefined,
    title, approvalStatus: 'approved'
  });
  if (stage && purpose === 'instruction') stage.instructionMedia = asset._id;
  if (stage && purpose === 'cover') stage.coverMedia = asset._id;
  if (stage && purpose === 'flyer') stage.flyerMedia = asset._id;
  if (stage && purpose === 'letter') stage.letter.imageMedia = asset._id;
  if (stage) await stage.save();
  if (purpose === 'welcome') {
    journey.settings.welcomeMedia = asset._id;
    await journey.save();
  }
  res.status(201).json(mediaForResponse(asset));
});

async function createQrInvitation(req, res, { level, journeyId, chapterId, legacy = false }) {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Invitation management requires MongoDB' });
  if (!['journey', 'chapter'].includes(level)) return res.status(400).json({ message: 'Invitation level must be journey or chapter' });
  if (!validObjectId(journeyId)) return res.status(400).json({ message: 'A valid journey ID is required to generate an invitation' });
  if (level === 'chapter' && !validObjectId(chapterId)) return res.status(400).json({ message: 'A valid chapter ID is required for a chapter invitation' });

  const journey = await Journey.findOne({ _id: journeyId, admin: req.user.id });
  if (!journey) return res.status(404).json({ message: 'Journey not found' });
  const chapter = level === 'chapter'
    ? await Stage.findOne({ _id: chapterId, journey: journey._id })
    : null;
  if (level === 'chapter' && !chapter) return res.status(404).json({ message: 'Chapter not found in this journey' });

  const { label, verificationCode: providedCode, expiresAt, expiresInDays, maxScans, bypassSequentialUnlock } = req.body || {};
  if (label !== undefined && (typeof label !== 'string' || label.trim().length > 100)) {
    return res.status(400).json({ message: 'Invitation label must be 100 characters or fewer' });
  }
  if (providedCode !== undefined && (typeof providedCode !== 'string' || providedCode.length < 10 || providedCode.length > 128)) {
    return res.status(400).json({ message: 'Private verification code must be 10–128 characters' });
  }
  if (expiresAt !== undefined && expiresInDays !== undefined) {
    return res.status(400).json({ message: 'Provide either expiresAt or expiresInDays, not both' });
  }
  let expirationDate;
  if (expiresAt !== undefined && expiresAt !== null && expiresAt !== '') {
    expirationDate = new Date(expiresAt);
    if (Number.isNaN(expirationDate.getTime()) || expirationDate <= new Date()) {
      return res.status(400).json({ message: 'Expiry must be a valid future date' });
    }
  } else if (expiresInDays !== undefined && expiresInDays !== null) {
    if (![1, 7, 30].includes(Number(expiresInDays))) {
      return res.status(400).json({ message: 'Expiry must be 1, 7, 30 days, or never' });
    }
    expirationDate = new Date(Date.now() + Number(expiresInDays) * 24 * 60 * 60 * 1000);
  }
  if (maxScans !== undefined && maxScans !== null && maxScans !== 'unlimited' && ![1, 5].includes(Number(maxScans))) {
    return res.status(400).json({ message: 'Maximum scans must be 1, 5, or unlimited' });
  }
  if (level === 'journey' && bypassSequentialUnlock === true) {
    return res.status(400).json({ message: 'Sequential unlock bypass is only available for chapter invitations' });
  }
  if (bypassSequentialUnlock !== undefined && typeof bypassSequentialUnlock !== 'boolean') {
    return res.status(400).json({ message: 'Chapter unlock bypass must be true or false' });
  }
  if (legacy && journey.status !== 'active') {
    return res.status(409).json({ message: 'Activate the journey before generating an invitation' });
  }
  if (legacy && !await Stage.exists({ journey: journey._id, status: 'active' })) {
    return res.status(409).json({ message: 'Publish an available stage before generating an invitation' });
  }

  const token = crypto.randomBytes(32).toString('base64url');
  const verificationCode = providedCode || crypto.randomBytes(18).toString('base64url');
  const recipientUrl = `${process.env.CLIENT_ORIGIN || 'http://localhost:5173'}/invite/${token}`;
  const [svg, png] = await Promise.all([
    qrcode.toString(recipientUrl, { type: 'svg', width: 480, margin: 2 }),
    qrcode.toDataURL(recipientUrl, { width: 480, margin: 2 })
  ]);
  const invitation = await QRInvitation.create({
    journey: journey._id,
    level,
    chapterId: chapter?._id || null,
    bypassSequentialUnlock: level === 'chapter' && bypassSequentialUnlock === true,
    label: label?.trim() || undefined,
    tokenHash: crypto.createHash('sha256').update(token).digest('hex'),
    tokenCiphertext: encryptInvitationToken(token),
    verificationCodeHash: crypto.createHash('sha256').update(verificationCode).digest('hex'),
    expiresAt: expirationDate,
    maxScans: maxScans === undefined || maxScans === null || maxScans === 'unlimited' ? null : Number(maxScans)
  });
  const response = {
    invitationId: invitation._id,
    label: invitation.label || '',
    journeyId: String(journey._id),
    chapterId: chapter ? String(chapter._id) : null,
    level,
    bypassSequentialUnlock: invitation.bypassSequentialUnlock,
    qrUrl: recipientUrl,
    qrDataUrl: png,
    verificationCode,
    recipientUrl,
    svg,
    png,
    expiresAt: expirationDate || null
  };
  return res.status(201).json(response);
}

app.post('/api/admin/qr', auth('admin'), async (req, res) => {
  return createQrInvitation(req, res, { level: 'journey', journeyId: req.body?.journeyId, legacy: true });
});

app.post('/api/admin/journeys/:jid/invitations', auth('admin'), async (req, res) => {
  return createQrInvitation(req, res, { level: 'journey', journeyId: req.params.jid });
});

app.post('/api/admin/journeys/:jid/chapters/:cid/invitations', auth('admin'), async (req, res) => {
  return createQrInvitation(req, res, { level: 'chapter', journeyId: req.params.jid, chapterId: req.params.cid });
});

app.get('/api/admin/invitations', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.json({ invitations: [] });
  const validStatuses = ['active', 'cancelled', 'used', 'expired'];
  const { journeyId, status, level } = req.query;
  if (journeyId && !validObjectId(journeyId)) return res.status(400).json({ message: 'Journey ID is invalid' });
  if (status && !validStatuses.includes(status)) return res.status(400).json({ message: 'Invitation status filter is invalid' });
  if (level && !['journey', 'chapter'].includes(level)) return res.status(400).json({ message: 'Invitation level filter is invalid' });
  const journeys = await Journey.find({
    admin: req.user.id,
    ...(journeyId ? { _id: journeyId } : {})
  }).select('_id').lean();
  if (journeyId && !journeys.length) return res.status(404).json({ message: 'Journey not found' });
  const invitationQuery = {
    journey: { $in: journeys.map(journey => journey._id) },
    ...(level ? { level } : {})
  };
  const invitations = await QRInvitation.find(invitationQuery)
    .select('-tokenHash -verificationCodeHash +tokenCiphertext')
    .sort({ createdAt: -1 })
    .populate('journey', 'title recipientName')
    .populate('chapterId', 'title number')
    .populate('verifiedRecipient', 'name');
  const now = new Date();
  const filtered = invitations.filter(invitation => !status || getInvitationStatus(invitation, now) === status);
  const records = await Promise.all(filtered.map(async invitation => {
    if (getInvitationStatus(invitation, now) !== 'active' || !invitation.tokenCiphertext) {
      return getInvitationPublicRecord(invitation, null, null);
    }
    const token = decryptInvitationToken(invitation.tokenCiphertext);
    const qrDataUrl = await qrcode.toDataURL(`${process.env.CLIENT_ORIGIN || 'http://localhost:5173'}/invite/${token}`, { width: 360, margin: 2 });
    return getInvitationPublicRecord(invitation, token, qrDataUrl);
  }));
  res.json({ invitations: records });
});

app.get('/api/admin/qr', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.json({ invitations: [] });
  const journeys = await Journey.find({ admin: req.user.id }).select('_id');
  const invitations = await QRInvitation.find({ journey: { $in: journeys.map(journey => journey._id) } })
    .select('-tokenHash -tokenCiphertext -verificationCodeHash')
    .sort({ createdAt: -1 }).populate('journey', 'title');
  res.json({ invitations: invitations.map(invitation => ({
    ...invitation.toObject(),
    status: getInvitationStatus(invitation),
    scanCount: invitation.scans?.length || 0
  })) });
});

app.get('/api/admin/delivery-status', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.json({ journeys: [], summary: { total: 0, published: 0, drafts: 0, activeQrs: 0, cancelledQrs: 0, verifiedRecipients: 0 } });
  const journeys = await Journey.find({ admin: req.user.id })
    .select('_id title recipientName status publicationStatus publishedAt journeyOrder createdAt')
    .sort({ journeyOrder: 1, createdAt: -1 }).lean();
  const journeyIds = journeys.map(journey => journey._id);
  const [stages, invitations, sessions, progress] = await Promise.all([
    Stage.find({ journey: { $in: journeyIds } }).select('_id journey status').lean(),
    QRInvitation.find({ journey: { $in: journeyIds } }).select('journey status revokedAt usedAt expiresAt scans').lean(),
    JourneySession.find({ journey: { $in: journeyIds }, verifiedAt: { $exists: true }, recipient: { $exists: true } })
      .select('journey recipient verifiedAt').lean(),
    JourneyProgress.find({ journey: { $in: journeyIds } }).select('journey recipient status completedAt').lean()
  ]);
  const now = new Date();
  const deliveryJourneys = journeys.map(journey => {
    const journeyStages = stages.filter(stage => String(stage.journey) === String(journey._id));
    const journeyInvitations = invitations.filter(invitation => String(invitation.journey) === String(journey._id));
    const journeySessions = sessions.filter(session => String(session.journey) === String(journey._id));
    const journeyProgress = progress.filter(row => String(row.journey) === String(journey._id));
    const isPublished = isPublishedJourney(journey);
    const hasActiveQr = journeyInvitations.some(invitation => getInvitationStatus(invitation, now) === 'active');
    const hasQr = journeyInvitations.some(invitation => ['active', 'used'].includes(getInvitationStatus(invitation, now)));
    const completed = journeyProgress.some(row => row.status === 'completed');
    const inProgress = journeyProgress.some(row => ['in_progress', 'completed'].includes(row.status))
      || journeyStages.some(stage => stage.status === 'completed');
    const pipeline = [
      { key: 'created', label: 'Created', complete: true, reason: null },
      { key: 'published', label: 'Published', complete: isPublished, reason: isPublished ? null : journey.status === 'paused' ? 'Paused — activate to deliver' : 'Draft — publish first' },
      { key: 'qrReady', label: 'QR ready', complete: hasQr, reason: hasQr ? null : 'No active QR — generate one' },
      { key: 'verified', label: 'Recipient verified', complete: journeySessions.length > 0, reason: journeySessions.length ? null : 'Waiting for recipient to scan and verify' },
      { key: 'inProgress', label: 'In progress', complete: inProgress, reason: inProgress ? null : 'Recipient has not started yet' }
    ];
    return {
      ...journey,
      published: isPublished,
      hasActiveQr,
      hasQr,
      completed,
      verifiedRecipientCount: new Set(journeySessions.map(session => String(session.recipient))).size,
      invitationCounts: journeyInvitations.reduce((counts, invitation) => {
        const state = getInvitationStatus(invitation, now);
        counts[state] = (counts[state] || 0) + 1;
        return counts;
      }, {}),
      chapterCount: journeyStages.length,
      completedChapterCount: journeyStages.filter(stage => stage.status === 'completed').length,
      inProgress,
      pipeline
    };
  });
  const invitationCounts = invitations.reduce((counts, invitation) => {
    const state = getInvitationStatus(invitation, now);
    counts[state] = (counts[state] || 0) + 1;
    return counts;
  }, {});
  res.json({
    journeys: deliveryJourneys,
    summary: {
      total: journeys.length,
      published: deliveryJourneys.filter(journey => journey.published).length,
      drafts: deliveryJourneys.filter(journey => !journey.published
        && (journey.publicationStatus === 'draft' || (!journey.publicationStatus && journey.status === 'draft'))).length,
      activeQrs: invitationCounts.active || 0,
      cancelledQrs: invitationCounts.cancelled || 0,
      verifiedRecipients: new Set(sessions.map(session => String(session.recipient))).size
    }
  });
});

app.post('/api/admin/journeys/publish-drafts', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Journey publishing requires MongoDB' });
  const drafts = await Journey.find({
    admin: req.user.id,
    $or: [
      { publicationStatus: 'draft' },
      { publicationStatus: { $exists: false }, status: 'draft' }
    ]
  }).select('_id title').lean();
  const published = [];
  for (const journey of drafts) {
    if (!await Stage.exists({ journey: journey._id })) continue;
    const result = await Journey.updateOne(
      { _id: journey._id, admin: req.user.id },
      { $set: { status: 'active', publicationStatus: 'published', publishedAt: new Date() } }
    );
    if (result.modifiedCount) published.push({ _id: journey._id, title: journey.title });
  }
  res.json({ published, publishedCount: published.length, skippedWithoutChapters: drafts.length - published.length });
});

app.get('/api/admin/audit/chapter-unlocks', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.json({ unlocks: [] });
  const { journeyId } = req.query;
  if (journeyId && !validObjectId(journeyId)) return res.status(400).json({ message: 'Journey ID is invalid' });
  const journeys = await Journey.find({
    admin: req.user.id,
    ...(journeyId ? { _id: journeyId } : {})
  }).select('_id').lean();
  if (journeyId && !journeys.length) return res.status(404).json({ message: 'Journey not found' });
  const unlocks = await ChapterUnlockException.find({ journeyId: { $in: journeys.map(journey => journey._id) } })
    .sort({ unlockedAt: -1 })
    .populate('recipientId', 'name email')
    .populate('journeyId', 'title')
    .populate('chapterId', 'title number')
    .populate('invitationId', 'label level')
    .lean();
  res.json({ unlocks });
});

app.post('/api/invitations/:token/scan', async (req, res) => {
  const token = req.params.token;
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return res.status(400).json({ message: 'Invalid invitation' });
  if (process.env.MONGODB_URI) {
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const invitation = await QRInvitation.findOne({ tokenHash }).populate('journey');
    if (!invitation) return res.status(404).json({ message: 'Invitation is invalid, expired or revoked' });
    const invitationStatus = getInvitationStatus(invitation);
    if (invitationStatus === 'cancelled') return res.status(410).json({ error: 'INVITATION_CANCELLED', message: 'This QR was cancelled by admin.' });
    if (invitationStatus === 'expired') return res.status(410).json({ error: 'INVITATION_EXPIRED', message: 'This QR invitation has expired.' });
    if (invitationStatus === 'used') return res.status(409).json({ message: 'This invitation has already been claimed. Sign in to continue.' });
    if (!isPublishedJourney(invitation.journey)) return res.status(403).json({ error: 'JOURNEY_NOT_PUBLISHED', message: 'This journey is not published yet.' });
    const chapter = invitation.chapterId
      ? await Stage.findOne({ _id: invitation.chapterId, journey: invitation.journey._id }).select('title number')
      : null;
    if (invitation.level === 'chapter' && !chapter) return res.status(410).json({ message: 'This chapter invitation is no longer available.' });
    const now = new Date();
    const device = getDeviceCategory(req.headers['user-agent'] || '');
    const alreadyScanned = invitation.scans?.some(scan => scan.device === device);
    let newlyRecordedScan = false;
    if (!alreadyScanned) {
      const scanFilter = { _id: invitation._id, 'scans.device': { $ne: device } };
      if (invitation.maxScans !== null && invitation.maxScans !== undefined) {
        scanFilter.$expr = { $lt: [{ $size: { $ifNull: ['$scans', []] } }, invitation.maxScans] };
      }
      const scanRecorded = await QRInvitation.updateOne(
        scanFilter,
        { $push: { scans: { $each: [{ at: now, device }], $slice: -100 } } }
      );
      newlyRecordedScan = scanRecorded.modifiedCount > 0;
      if (!scanRecorded.modifiedCount) {
        const latestInvitation = await QRInvitation.findById(invitation._id).select('scans maxScans');
        if (!latestInvitation?.scans?.some(scan => scan.device === device)) {
          return res.status(409).json({ error: 'INVITATION_SCAN_LIMIT', message: 'This QR has reached its scan limit.' });
        }
      }
    }
    const pendingSession = await JourneySession.findOne({
      journey: invitation.journey._id, qrInvitation: invitation._id, device,
      verifiedAt: { $exists: false }, scanStatus: 'scanned'
    }).sort({ createdAt: -1 });
    if (!pendingSession) {
      const scanSessionId = new mongoose.Types.ObjectId(
        crypto.createHash('sha256').update(`${invitation._id}:${device}`).digest('hex').slice(0, 24)
      );
      try {
        await JourneySession.create({
          _id: scanSessionId,
          journey: invitation.journey._id, qrInvitation: invitation._id, device,
          scanStatus: 'scanned'
        });
      } catch (error) {
        if (error.code !== 11000) throw error;
      }
    }
    if (newlyRecordedScan) {
      await createNotification({
        user: invitation.journey.admin,
        title: 'Invitation scanned',
        message: `A recipient opened a private ${invitation.level === 'chapter' ? 'chapter' : 'journey'} invitation.`,
        type: 'invitation_scanned',
        relatedRecordId: invitation._id,
        journey: invitation.journey._id,
        path: '/admin',
        section: 'qr',
        query: { journeyId: invitation.journey._id, recordId: invitation._id, invitationId: invitation._id }
      });
    }
    return res.json({
      requiresVerification: true,
      journeyTitle: invitation.journey.title,
      recipientName: invitation.journey.recipientName,
      level: invitation.level || 'journey',
      chapterId: chapter?._id || null,
      chapterTitle: chapter?.title || null
    });
  }
  return res.json({ requiresVerification: true });
});

app.post('/api/invitations/:token/verify', async (req, res) => {
  const { email, invitationCode, password } = req.body || {};
  if (!email) return res.status(400).json({ message: 'Verification email is required' });
  if (!invitationCode || typeof invitationCode !== 'string') return res.status(400).json({ message: 'Private invitation code is required' });
  if (process.env.MONGODB_URI) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(req.params.token)) return res.status(400).json({ message: 'Invalid invitation' });
    const tokenHash = crypto.createHash('sha256').update(req.params.token).digest('hex');
    const invitation = await QRInvitation.findOne({ tokenHash }).populate('journey');
    if (!invitation) return res.status(404).json({ message: 'Invitation is invalid, expired or revoked' });
    const invitationStatus = getInvitationStatus(invitation);
    if (invitationStatus === 'cancelled') return res.status(410).json({ error: 'INVITATION_CANCELLED', message: 'This QR was cancelled by admin.' });
    if (invitationStatus === 'expired') return res.status(410).json({ error: 'INVITATION_EXPIRED', message: 'This QR invitation has expired.' });
    if (invitationStatus === 'used') return res.status(409).json({ message: 'This invitation has already been claimed. Sign in to continue.' });
    if (invitation.journey.recipientEmail && invitation.journey.recipientEmail.toLowerCase() !== email.toLowerCase()) {
      return res.status(403).json({ message: 'This invitation was issued to a different email address' });
    }
    if (!isPublishedJourney(invitation.journey)) return res.status(403).json({ error: 'JOURNEY_NOT_PUBLISHED', message: 'This journey is not published yet.' });
    if (!invitation.verificationCodeHash) return res.status(403).json({ message: 'This invitation has no verification code configured' });
    const submittedHash = crypto.createHash('sha256').update(invitationCode).digest();
    const expectedHash = Buffer.from(invitation.verificationCodeHash, 'hex');
    if (submittedHash.length !== expectedHash.length || !crypto.timingSafeEqual(submittedHash, expectedHash)) {
      return res.status(403).json({ message: 'Invalid private invitation code' });
    }
    const pendingSession = await JourneySession.findOne({
      journey: invitation.journey._id, qrInvitation: invitation._id,
      verifiedAt: { $exists: false }, scanStatus: 'scanned'
    }).sort({ createdAt: -1 });
    if (!pendingSession) return res.status(403).json({ message: 'Scan this invitation before verifying it' });
    let user = await User.findOne({ email: email.toLowerCase() }).select('+authVersion');
    if (user && user.role !== 'recipient') return res.status(409).json({ message: 'This email is already registered for another account role' });
    const assignedRecipientIds = (invitation.journey.recipientAssignments || []).map(id => String(id));
    if (!user && assignedRecipientIds.length) {
      return res.status(403).json({ message: 'This invitation is assigned to another recipient' });
    }
    if (user && assignedRecipientIds.length && !assignedRecipientIds.includes(String(user._id))) {
      return res.status(403).json({ message: 'This invitation is assigned to another recipient' });
    }
    if (!user && (!password || password.length < 12 || Buffer.byteLength(password, 'utf8') > 72)) return res.status(400).json({ message: 'Choose a recipient password of 12–72 bytes' });
    if (!user) user = await User.create({ name: invitation.journey.recipientName, email: email.toLowerCase(), passwordHash: await bcrypt.hash(password, 12), role: 'recipient' });
    if (assignedRecipientIds.length && !assignedRecipientIds.includes(String(user._id))) {
      return res.status(403).json({ message: 'This invitation is assigned to another recipient' });
    }
    if (invitation.level === 'chapter' && !await Stage.exists({ _id: invitation.chapterId, journey: invitation.journey._id })) {
      return res.status(410).json({ message: 'This chapter invitation is no longer available.' });
    }
    const claimedInvitation = await QRInvitation.findOneAndUpdate(
      {
        _id: invitation._id,
        usedAt: { $exists: false },
        revokedAt: { $exists: false },
        status: { $nin: ['cancelled', 'revoked'] }
      },
      { $set: { usedAt: new Date(), status: 'used', verifiedRecipient: user._id } },
      { returnDocument: 'after' }
    );
    if (!claimedInvitation) return res.status(409).json({ message: 'This invitation has already been claimed. Sign in to continue.' });
    const session = await JourneySession.findOneAndUpdate(
      { _id: pendingSession._id, verifiedAt: { $exists: false } },
      { $set: { recipient: user._id, verifiedEmail: email.toLowerCase(), verifiedAt: new Date(), scanStatus: 'verified' } },
      { sort: { createdAt: -1 }, returnDocument: 'after' }
    );
    if (!session) return res.status(403).json({ message: 'Scan this invitation before verifying it' });
    if (!assignedRecipientIds.length) {
      await Journey.updateOne({ _id: invitation.journey._id }, { $addToSet: { recipientAssignments: user._id } });
    }
    if (invitation.level === 'chapter' && invitation.bypassSequentialUnlock) {
      const unlockedAt = new Date();
      const exceptionExpiry = getExceptionExpiry(invitation.expiresAt, unlockedAt);
      await ChapterUnlockException.updateOne(
        {
          recipientId: user._id,
          journeyId: invitation.journey._id,
          chapterId: invitation.chapterId,
          invitationId: invitation._id
        },
        {
          $setOnInsert: {
            recipientId: user._id,
            journeyId: invitation.journey._id,
            chapterId: invitation.chapterId,
            invitationId: invitation._id,
            reason: 'special_qr',
            unlockedAt,
            expiresAt: exceptionExpiry
          }
        },
        { upsert: true }
      );
    }
    await createNotification({
      user: invitation.journey.admin,
      title: 'Recipient verified',
      message: `The invitation for ${invitation.journey.recipientName} was claimed.`,
      type: 'recipient_verified',
      relatedRecordId: user._id,
      relatedUser: user._id,
      journey: invitation.journey._id,
      path: '/admin',
      section: 'recipients',
      query: { journeyId: invitation.journey._id, recordId: user._id, recipientId: user._id, invitationId: invitation._id }
    });
    establishSession(res, user);
    const redirectTo = invitation.level === 'chapter' && invitation.chapterId
      ? `/recipient/journey/${invitation.journey._id}/chapter/${invitation.chapterId}`
      : `/recipient?journeyId=${invitation.journey._id}`;
    return res.json({
      user: { id: user._id, name: user.name, email: user.email, role: 'recipient' },
      journeyId: String(invitation.journey._id),
      chapterId: invitation.chapterId ? String(invitation.chapterId) : null,
      level: invitation.level || 'journey',
      redirectTo
    });
  }
  const user = { _id: 'demo-recipient', name: 'My Favorite Person', email, role: 'recipient' };
  establishSession(res, user);
  res.json({ user: { id: user._id, name: user.name, email, role: 'recipient' } });
});

app.get('/api/recipient/journeys', auth('recipient'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.json({ journeys: [demo.journey], progress: {} });

  const sessions = await JourneySession.find({
    recipient: req.user.id,
    verifiedAt: { $exists: true }
  }).select('journey verifiedAt').lean();
  const journeyIds = [...new Set(sessions.map(session => String(session.journey)).filter(Boolean))];
  if (!journeyIds.length) return res.status(404).json({ message: 'No verified journeys are associated with this recipient account' });

  const journeys = await Journey.find({
    _id: { $in: journeyIds },
    $or: [
      { publicationStatus: 'published', status: { $in: ['active', 'completed'] } },
      { publicationStatus: { $exists: false }, status: { $in: ['active', 'completed'] } },
      { publicationStatus: null, status: { $in: ['active', 'completed'] } }
    ]
  }).sort({ journeyOrder: 1, publishedAt: -1, createdAt: -1 }).lean();
  const progressRows = await JourneyProgress.find({
    recipient: req.user.id,
    journey: { $in: journeys.map(journey => journey._id) }
  }).lean();
  const progressByJourney = new Map(progressRows.map(row => [String(row.journey), row]));

  const cards = await Promise.all(journeys.map(async journey => {
    const [stageCount, completedCount] = await Promise.all([
      Stage.countDocuments({ journey: journey._id, status: { $ne: 'draft' } }),
      Stage.countDocuments({ journey: journey._id, status: 'completed' })
    ]);
    const progress = progressByJourney.get(String(journey._id));
    const percent = progress?.progressPercentage
      ?? (stageCount ? Math.round(completedCount / stageCount * 100) : 0);
    return {
      _id: journey._id,
      title: journey.title,
      subtitle: journey.subtitle || '',
      description: journey.description || '',
      coverImage: journey.coverImage || '',
      theme: journey.theme || {},
      status: progress?.status || 'not_started',
      currentChapterId: progress?.currentChapterId || null,
      stageCount,
      completedChapterCount: completedCount,
      progressPercentage: percent,
      lastVisitedAt: progress?.lastVisitedAt || null,
      completedAt: progress?.completedAt || null,
      averageRating: progress?.averageRating || 0,
      allowRevisit: journey.completionExperience?.allowRevisit !== false,
      newChapterAvailable: progress?.status === 'completed' && stageCount > (progress?.completedChapterIds?.length || 0),
      estimatedMinutes: journey.settings?.estimatedMinutes || 0
    };
  }));
  res.json({ journeys: cards });
});

function chapterBlocksForStage(stage) {
  return getChapterBlocks(stage).map(block => ({
    id: block.id,
    type: block.type,
    title: block.title || '',
    body: block.body || '',
    required: Boolean(block.required || !block.optional),
    optional: block.optional,
    config: removeQuizAnswers(block.config || {}),
    ratingSettings: block.ratingSettings || {}
  }));
}

async function chapterBlocksForRecipient(stage, journeyId) {
  return Promise.all(chapterBlocksForStage(stage).map(async block => {
    const mediaAssetId = block.config.mediaAssetId;
    if (!validObjectId(mediaAssetId)) return block;
    const asset = await MediaAsset.findOne({
      _id: mediaAssetId,
      journey: journeyId,
      stage: stage._id,
      purpose: { $in: ['cover', 'flyer', 'gift-preview'] },
      approvalStatus: 'approved'
    });
    const config = { ...block.config };
    delete config.mediaAssetId;
    if (asset) {
      config.imageUrl = getDeliveryUrl(asset);
    }
    return { ...block, config };
  }));
}

function isCorrectChapterQuizAnswer(question, draft) {
  const normalize = value => String(value ?? '').trim().toLocaleLowerCase();
  const expected = (Array.isArray(question?.answer) ? question.answer : [question?.answer])
    .map(normalize).filter(Boolean).sort();
  const submitted = Array.isArray(draft?.selected)
    ? draft.selected.map(normalize).filter(Boolean).sort()
    : [normalize(draft?.answer)].filter(Boolean);
  return expected.length > 0
    && expected.length === submitted.length
    && expected.every((answer, index) => answer === submitted[index]);
}

function chapterBlockRequiresResponse(block) {
  if (['letter', 'romantic_letter'].includes(block.type)) return !Boolean(block.body?.trim());
  return [
    'family_photo_upload', 'personal_video_upload', 'memory',
    'quiz', 'interactive_quiz', 'question_answer', 'puzzle_challenge', 'riddle',
    'secret_message', 'hidden_clue', 'hidden_envelope', 'chapter_rating'
  ].includes(block.type);
}

async function authorizeChapterRequest(req, res) {
  if (!process.env.MONGODB_URI) {
    res.status(503).json({ message: 'Chapter progress requires MongoDB' });
    return null;
  }
  const access = await requireChapterUnlocked(req.user.id, req.params.journeyId, req.params.chapterId);
  if (access.status) {
    res.status(access.status).json(access.body);
    return null;
  }
  if (req.method !== 'GET') {
    const readOnlyRequested = req.query.readOnly === 'true';
    const journeyProgress = await JourneyProgress.findOne({
      journey: req.params.journeyId,
      recipient: req.user.id
    }).select('revisitMode');
    if (readOnlyRequested || journeyProgress?.revisitMode) {
      res.status(403).json({
        error: 'JOURNEY_READ_ONLY',
        message: 'A sweet memory — this journey is open only for looking in revisit mode.'
      });
      return null;
    }
  }
  return { session: access.session, stage: access.chapter };
}

app.get('/api/recipient/journeys/:journeyId/chapters/:chapterId', auth('recipient'), async (req, res) => {
  const access = await authorizeChapterRequest(req, res);
  if (!access) return;
  const { stage, session } = access;
  const blocks = await chapterBlocksForRecipient(stage, session.journey);
  const now = new Date();
  let progress = await ChapterProgress.findOne({
    journey: session.journey, chapter: stage._id, recipient: req.user.id
  });
  if (!progress) {
    progress = await ChapterProgress.create({
      journey: session.journey,
      chapter: stage._id,
      recipient: req.user.id,
      status: 'available',
      currentBlockId: blocks[0]?.id || null,
      completedBlockIds: [],
      draftResponses: {},
      uploadRefs: {},
      lastSavedAt: now
    });
  }
  res.json({
    chapter: {
      _id: stage._id,
      title: stage.title,
      subtitle: stage.subtitle,
      description: stage.description,
      experienceType: stage.type,
      experience: stage.experience,
      completionRules: stage.completionRules,
      blocks
    },
    progress: {
      status: progress.status,
      currentBlockId: progress.currentBlockId || blocks[0]?.id || null,
      completedBlockIds: progress.completedBlockIds || [],
      draftResponses: progress.draftResponses || {},
      uploadRefs: progress.uploadRefs || {},
      rating: progress.rating || null,
      emoji: progress.emoji || null,
      favoritePart: progress.favoritePart || '',
      feedback: progress.feedback || '',
      lastSavedAt: progress.lastSavedAt || null
    }
  });
});

app.post('/api/recipient/journeys/:journeyId/chapters/:chapterId/start', auth('recipient'), async (req, res) => {
  const access = await authorizeChapterRequest(req, res);
  if (!access) return;
  const { stage, session } = access;
  const blocks = chapterBlocksForStage(stage);
  const now = new Date();
  const previous = await ChapterProgress.findOne({
    journey: session.journey,
    chapter: stage._id,
    recipient: req.user.id
  });
  const resumeBlockId = previous?.currentBlockId
    && blocks.some(block => block.id === previous.currentBlockId)
    ? previous.currentBlockId
    : blocks[0]?.id || null;
  const progress = await ChapterProgress.findOneAndUpdate(
    { journey: session.journey, chapter: stage._id, recipient: req.user.id },
    {
      $set: {
        status: 'in_progress',
        currentBlockId: resumeBlockId,
        lastSavedAt: now
      },
      $setOnInsert: {
        journey: session.journey,
        chapter: stage._id,
        recipient: req.user.id,
        completedBlockIds: [],
        draftResponses: {},
        uploadRefs: {},
        startedAt: now
      }
    },
    { upsert: true, returnDocument: 'after', runValidators: true }
  );
  if (!progress.startedAt) {
    await ChapterProgress.updateOne({ _id: progress._id }, { $set: { startedAt: now } });
  }
  await JourneyProgress.findOneAndUpdate(
    { journey: session.journey, recipient: req.user.id },
    { $set: { status: 'in_progress', currentChapterId: stage._id, currentBlockId: resumeBlockId, lastVisitedAt: now }, $setOnInsert: { startedAt: now } },
    { upsert: true, returnDocument: 'after', runValidators: true }
  );
  res.json({ progress: { status: progress.status, currentBlockId: progress.currentBlockId, draftResponses: progress.draftResponses || {}, uploadRefs: progress.uploadRefs || {} }, currentBlockId: progress.currentBlockId });
});

app.patch('/api/recipient/journeys/:journeyId/chapters/:chapterId/blocks/:blockId', auth('recipient'), async (req, res) => {
  const access = await authorizeChapterRequest(req, res);
  if (!access) return;
  const { stage, session } = access;
  const blocks = chapterBlocksForStage(stage);
  if (!blocks.some(block => block.id === req.params.blockId)) return res.status(404).json({ message: 'Block not found in this chapter' });
  const draft = req.body?.draft ?? {};
  const answers = req.body?.answers;
  const uploadRefs = req.body?.uploadRefs;
  const now = new Date();
  const previous = await ChapterProgress.findOne({ journey: session.journey, chapter: stage._id, recipient: req.user.id });
  const draftResponses = { ...(previous?.draftResponses || {}) };
  draftResponses[req.params.blockId] = draft;
  const answersValue = answers === undefined ? (previous?.answers || {}) : answers;
  const progress = await ChapterProgress.findOneAndUpdate(
    { journey: session.journey, chapter: stage._id, recipient: req.user.id },
    {
      $set: {
        status: 'in_progress',
        currentBlockId: req.params.blockId,
        draftResponses,
        answers: answersValue,
        ...(Array.isArray(uploadRefs) ? { uploadRefs: { ...(previous?.uploadRefs || {}), [req.params.blockId]: uploadRefs } } : {}),
        lastSavedAt: now
      },
      $setOnInsert: { journey: session.journey, chapter: stage._id, recipient: req.user.id, completedBlockIds: [] }
    },
    { upsert: true, returnDocument: 'after', runValidators: true }
  );
  await JourneyProgress.findOneAndUpdate(
    { journey: session.journey, recipient: req.user.id },
    { $set: { status: 'in_progress', currentChapterId: stage._id, currentBlockId: req.params.blockId, lastVisitedAt: now } },
    { upsert: true, setDefaultsOnInsert: true }
  );
  res.json({ saved: true, savedAt: now.toISOString(), progress: { currentBlockId: progress.currentBlockId, draftResponses: progress.draftResponses || {} } });
});

app.post('/api/recipient/journeys/:journeyId/chapters/:chapterId/blocks/:blockId/complete', auth('recipient'), async (req, res) => {
  const access = await authorizeChapterRequest(req, res);
  if (!access) return;
  const { stage, session } = access;
  const blocks = chapterBlocksForStage(stage);
  const block = blocks.find(item => item.id === req.params.blockId);
  if (!block) return res.status(404).json({ message: 'Block not found in this chapter' });
  const progress = await ChapterProgress.findOne({ journey: session.journey, chapter: stage._id, recipient: req.user.id });
  const index = blocks.findIndex(item => item.id === req.params.blockId);
  if (block.config?.requiresPreviousBlock !== false) {
    const missingPrevious = blocks
      .slice(0, index)
      .filter(previousBlock => previousBlock.required || previousBlock.config?.required)
      .map(previousBlock => previousBlock.id)
      .filter(id => !(progress?.completedBlockIds || []).includes(id));
    if (missingPrevious.length) {
      return res.status(400).json({
        error: 'PREVIOUS_BLOCK_REQUIRED',
        message: 'Complete the previous block before this moment.',
        missing: missingPrevious
      });
    }
  }
  const draft = req.body?.draft ?? progress?.draftResponses?.[req.params.blockId] ?? {};
  const questionIndex = block.config?.questionIndex;
  if (Number.isInteger(questionIndex) && ['quiz', 'interactive_quiz'].includes(block.type)) {
    const question = stage.quiz?.questions?.[questionIndex];
    if (!question || !isCorrectChapterQuizAnswer(question, draft)) {
      return res.status(400).json({ message: 'Not quite—try this little clue again ❤️' });
    }
  }
  if ((block.required || block.config?.required) && chapterBlockRequiresResponse(block) && typeof draft === 'object' && Object.keys(draft).length === 0) {
    return res.status(400).json({ message: 'Complete this little moment before continuing.' });
  }
  if ((block.required || block.config?.required) && chapterBlockRequiresResponse(block) && typeof draft === 'string' && !draft.trim()) {
    return res.status(400).json({ message: 'Add a little response before continuing.' });
  }
  const now = new Date();
  const completedBlockIds = [...new Set([...(progress?.completedBlockIds || []), req.params.blockId])];
  const nextBlockId = blocks[index + 1]?.id || null;
  await ChapterProgress.findOneAndUpdate(
    { journey: session.journey, chapter: stage._id, recipient: req.user.id },
    { $set: { status: nextBlockId ? 'in_progress' : 'in_progress', completedBlockIds, currentBlockId: nextBlockId || req.params.blockId, lastSavedAt: now } },
    { upsert: true, setDefaultsOnInsert: true }
  );
  await JourneyProgress.findOneAndUpdate(
    { journey: session.journey, recipient: req.user.id },
    { $set: { status: 'in_progress', currentChapterId: stage._id, currentBlockId: nextBlockId || req.params.blockId, lastVisitedAt: now } },
    { upsert: true, setDefaultsOnInsert: true }
  );
  const requiredIds = (stage.completionRules?.requiredBlockIds || []).concat(block.required ? [block.id] : []);
  const chapterComplete = requiredIds.length
    ? requiredIds.every(id => completedBlockIds.includes(id))
    : !nextBlockId;
  res.json({ nextBlockId, chapterComplete });
});

app.post('/api/recipient/journeys/:journeyId/chapters/:chapterId/upload', auth('recipient'), async (req, res) => {
  const access = await authorizeChapterRequest(req, res);
  if (!access) return;
  const { stage, session } = access;
  const blockId = typeof req.body?.blockId === 'string' ? req.body.blockId : '';
  const blocks = chapterBlocksForStage(stage);
  if (!blockId || !blocks.some(block => block.id === blockId)) return res.status(400).json({ message: 'A valid block ID is required' });
  if (!validObjectId(req.body?.uploadId || '')) return res.status(400).json({ message: 'A valid upload ID is required' });
  const publicId = typeof req.body?.cloudinaryId === 'string' ? req.body.cloudinaryId.trim() : '';
  if (!publicId) return res.status(400).json({ message: 'Cloudinary upload reference is required' });
  let media = null;
  if (process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_SECRET) {
    media = await MediaAsset.findById(req.body.uploadId);
  }
  const approvalRequired = Boolean(stage.completionRules?.requireCreatorApproval ?? stage.memory?.approvalRequired);
  const uploadRef = {
    blockId,
    uploadId: req.body.uploadId,
    cloudinaryId: publicId,
    status: approvalRequired ? 'pending' : 'approved',
    uploadedAt: new Date().toISOString()
  };
  const previous = await ChapterProgress.findOne({ journey: session.journey, chapter: stage._id, recipient: req.user.id });
  const uploadRefs = { ...(previous?.uploadRefs || {}) };
  uploadRefs[blockId] = { ...(Array.isArray(uploadRefs[blockId]) ? {} : uploadRefs[blockId] || {}), ...uploadRef };
  await ChapterProgress.findOneAndUpdate(
    { journey: session.journey, chapter: stage._id, recipient: req.user.id },
    { $set: { status: 'in_progress', currentBlockId: blockId, uploadRefs, lastSavedAt: new Date() }, $setOnInsert: { journey: session.journey, chapter: stage._id, recipient: req.user.id, completedBlockIds: [], draftResponses: {} } },
    { upsert: true, setDefaultsOnInsert: true }
  );
  const previewUrl = media?.secureUrl ? createPrivateMediaUrl(media, { attachment: false }).url : null;
  res.status(201).json({ uploadId: req.body.uploadId, previewUrl, status: uploadRef.status });
});

app.get('/api/recipient/journeys/:journeyId/chapters/:chapterId/rating', auth('recipient'), async (req, res) => {
  const access = await authorizeChapterRequest(req, res);
  if (!access) return;
  const progress = await ChapterProgress.findOne({
    journey: access.session.journey,
    chapter: access.stage._id,
    recipient: req.user.id
  }).select('rating emoji favoritePart feedback ratedAt');
  if (!progress?.rating) return res.json({ rating: null });
  res.json({
    rating: formatRating(progress)
  });
});

app.post('/api/recipient/journeys/:journeyId/chapters/:chapterId/rate', auth('recipient'), async (req, res) => {
  const access = await authorizeChapterRequest(req, res);
  if (!access) return;
  const validation = validateRating(req.body);
  if (!validation.valid) return res.status(400).json({ message: validation.message });
  const now = new Date();
  const progress = await ChapterProgress.findOneAndUpdate(
    { journey: access.session.journey, chapter: access.stage._id, recipient: req.user.id },
    { $set: {
      rating: validation.stars,
      emoji: typeof req.body?.emoji === 'string' ? req.body.emoji.slice(0, 40) : undefined,
      feedback: typeof req.body?.feedback === 'string' ? req.body.feedback.slice(0, 2000) : undefined,
      favoritePart: typeof req.body?.favoritePart === 'string' ? req.body.favoritePart.slice(0, 200) : undefined,
      ratedAt: now,
      lastSavedAt: now
    } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );
  res.json({
    saved: true,
    rating: formatRating(progress, now),
    savedAt: now.toISOString()
  });
});

app.post('/api/recipient/journeys/:journeyId/chapters/:chapterId/complete', auth('recipient'), async (req, res) => {
  const access = await authorizeChapterRequest(req, res);
  if (!access) return;
  const { stage, session } = access;
  const blocks = chapterBlocksForStage(stage);
  const progress = await ChapterProgress.findOne({ journey: session.journey, chapter: stage._id, recipient: req.user.id });
  const evaluation = evaluateChapterCompletion(stage, progress);
  if (!evaluation.complete) {
    return res.status(400).json({
      error: 'CHAPTER_INCOMPLETE',
      message: 'A few required moments still need to be completed.',
      missing: evaluation.missing
    });
  }
  const now = new Date();
  const chapters = await Stage.find({ journey: session.journey, status: { $ne: 'draft' } }).sort({ number: 1 }).select('_id number status title experience completionRules');
  const index = chapters.findIndex(chapter => String(chapter._id) === String(stage._id));
  const nextChapterId = chapters[index + 1]?._id || null;

  if (!nextChapterId) {
    const chapterProgressRows = await ChapterProgress.find({
      journey: session.journey,
      recipient: req.user.id
    });
    const progressByChapter = new Map(chapterProgressRows.map(row => [String(row.chapter), row]));
    const missingFinal = [];
    for (const chapter of chapters) {
      const chapterProgress = chapter._id.toString() === stage._id.toString()
        ? { ...evaluation, status: 'completed', completedBlockIds: progress?.completedBlockIds || [], rating: progress?.rating, uploadRefs: progress?.uploadRefs || {} }
        : progressByChapter.get(String(chapter._id));
      if (chapterProgress?.status !== 'completed') {
        missingFinal.push(String(chapter._id));
        continue;
      }
      const chapterEvaluation = evaluateChapterCompletion(chapter, chapterProgress);
      if (!chapterEvaluation.complete) missingFinal.push(...chapterEvaluation.missing);
    }
    if (missingFinal.length) {
      return res.status(400).json({
        error: 'CHAPTER_INCOMPLETE',
        message: 'A few required moments in the journey still need to be completed.',
        missing: [...new Set(missingFinal)]
      });
    }
  }
  await Stage.updateOne({ _id: stage._id, journey: session.journey }, { $set: { status: 'completed' } });
  if (nextChapterId) {
    await Stage.updateOne(
      { _id: nextChapterId, journey: session.journey, status: 'locked' },
      { $set: { status: 'active' } }
    );
  }
  await ChapterProgress.findOneAndUpdate(
    { journey: session.journey, chapter: stage._id, recipient: req.user.id },
    { $set: { status: 'completed', completedAt: now, lastSavedAt: now } },
    { upsert: true, setDefaultsOnInsert: true }
  );
  const existingJourneyProgress = await JourneyProgress.findOne({ journey: session.journey, recipient: req.user.id });
  const completedChapterIds = [...new Set([...(existingJourneyProgress?.completedChapterIds || []).map(String), String(stage._id)])];
  const journeyComplete = nextChapterId === null && chapters.length > 0 && completedChapterIds.length >= chapters.length;
  await JourneyProgress.findOneAndUpdate(
    { journey: session.journey, recipient: req.user.id },
    { $set: {
      status: journeyComplete ? 'completed' : 'in_progress',
      currentChapterId: nextChapterId || stage._id,
      currentBlockId: nextChapterId ? null : stage.experience?.blocks?.[0]?.id || null,
      completedChapterIds,
      progressPercentage: chapters.length ? Math.round(completedChapterIds.length / chapters.length * 100) : 100,
      lastVisitedAt: now,
      ...(journeyComplete ? { completedAt: now } : {})
    } },
    { upsert: true, setDefaultsOnInsert: true }
  );
  let celebration = null;
  if (journeyComplete) {
    const journey = await Journey.findById(session.journey);
    const finalChapterProgressRows = await ChapterProgress.find({
      journey: session.journey,
      recipient: req.user.id
    }).sort({ completedAt: 1 }).lean();
    const chapterMap = new Map(chapters.map(chapter => [String(chapter._id), chapter]));
    const recapRows = finalChapterProgressRows
      .filter(row => chapterMap.has(String(row.chapter)))
      .map(row => {
        const chapter = chapterMap.get(String(row.chapter));
        return {
          chapterId: String(row.chapter),
          title: chapter.title,
          completedAt: row.completedAt || null,
          rating: formatRating(row)
        };
      });
    const finalJourneyProgress = await JourneyProgress.findOne({ journey: session.journey, recipient: req.user.id });
    const avg = averageRating(finalChapterProgressRows);
    await JourneyProgress.updateOne(
      { journey: session.journey, recipient: req.user.id },
      { $set: { averageRating: avg } }
    );
    if (journey.completionExperience?.mediaAssetId) {
      const media = await MediaAsset.findById(journey.completionExperience.mediaAssetId);
      if (media) journey.completionExperience.mediaUrl = createPrivateMediaUrl(media, { attachment: false }).url;
    }
    if (journey.completionExperience?.certificateAssetId) {
      const certificate = await MediaAsset.findById(journey.completionExperience.certificateAssetId);
      if (certificate) journey.completionExperience.certificateUrl = createPrivateMediaUrl(certificate, { attachment: true }).url;
    }
    celebration = buildCelebration(journey, finalJourneyProgress, recapRows);

    const adminJourney = await Journey.findById(session.journey).select('title admin');
    await createNotification({
      user: adminJourney.admin,
      title: 'Arisha completed a journey',
      message: `${adminJourney.title} is complete ❤️`,
      type: 'journey_completed',
      relatedRecordId: adminJourney._id,
      relatedUser: req.user.id,
      journey: adminJourney._id,
      path: '/admin',
      section: 'journeys',
      query: { journeyId: adminJourney._id, recipientId: req.user.id }
    });
    await createNotification({
      user: req.user.id,
      title: 'Journey completed — open your celebration',
      message: 'Every little moment is now safely kept.',
      type: 'journey_completed',
      relatedRecordId: adminJourney._id,
      journey: adminJourney._id,
      path: '/recipient',
      section: 'journey-progress',
      query: { journeyId: adminJourney._id }
    });
  }
  res.json({
    chapterComplete: true,
    journeyComplete,
    nextChapterId,
    ...(journeyComplete && celebration ? { completedAt: celebration.recap.completedAt, celebration } : {})
  });
});

app.get('/api/recipient/journeys/:journeyId/celebration', auth('recipient'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Journey celebration requires MongoDB' });
  if (!validObjectId(req.params.journeyId)) return res.status(400).json({ message: 'Journey ID is invalid' });
  const session = await JourneySession.findOne({
    recipient: req.user.id,
    journey: req.params.journeyId,
    verifiedAt: { $exists: true }
  });
  if (!session) return res.status(403).json({ error: 'JOURNEY_NOT_ASSIGNED', message: 'This journey is not assigned to your account.' });
  const journey = await Journey.findById(req.params.journeyId);
  if (!journey || !isPublishedJourney(journey)) return res.status(403).json({ error: 'JOURNEY_UNAVAILABLE', message: 'This journey is not available.' });
  const progress = await JourneyProgress.findOne({ journey: journey._id, recipient: req.user.id });
  if (!progress || progress.status !== 'completed') {
    return res.status(403).json({ error: 'JOURNEY_INCOMPLETE', message: 'Finish every little chapter before opening the celebration.' });
  }
  const stages = await Stage.find({ journey: journey._id, status: { $ne: 'draft' } }).sort({ number: 1 }).select('_id title');
  const rows = await ChapterProgress.find({ journey: journey._id, recipient: req.user.id }).sort({ completedAt: 1 }).lean();
  const stageMap = new Map(stages.map(stage => [String(stage._id), stage]));
  const chapters = rows
    .filter(row => stageMap.has(String(row.chapter)))
    .map(row => ({
      chapterId: String(row.chapter),
      title: stageMap.get(String(row.chapter)).title,
      completedAt: row.completedAt || null,
      rating: formatRating(row)
    }));
  if (journey.completionExperience?.mediaAssetId) {
    const media = await MediaAsset.findById(journey.completionExperience.mediaAssetId);
    if (media) journey.completionExperience.mediaUrl = createPrivateMediaUrl(media, { attachment: false }).url;
  }
  if (journey.completionExperience?.certificateAssetId) {
    const certificate = await MediaAsset.findById(journey.completionExperience.certificateAssetId);
    if (certificate) journey.completionExperience.certificateUrl = createPrivateMediaUrl(certificate, { attachment: true }).url;
  }
  res.json(buildCelebration(journey, progress, chapters));
});

app.post('/api/recipient/journeys/:journeyId/revisit', auth('recipient'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Journey revisit requires MongoDB' });
  if (!validObjectId(req.params.journeyId)) return res.status(400).json({ message: 'Journey ID is invalid' });
  const session = await JourneySession.findOne({
    recipient: req.user.id,
    journey: req.params.journeyId,
    verifiedAt: { $exists: true }
  });
  if (!session) return res.status(403).json({ error: 'JOURNEY_NOT_ASSIGNED', message: 'This journey is not assigned to your account.' });
  const journey = await Journey.findById(req.params.journeyId);
  if (!journey || !isPublishedJourney(journey)) return res.status(403).json({ error: 'JOURNEY_UNAVAILABLE', message: 'This journey is not available.' });
  if (journey.completionExperience?.allowRevisit === false) {
    return res.status(403).json({ error: 'REVISIT_DISABLED', message: 'This journey is kept as a completed memory.' });
  }
  const progress = await JourneyProgress.findOne({ journey: journey._id, recipient: req.user.id });
  if (!progress || progress.status !== 'completed') {
    return res.status(403).json({ error: 'JOURNEY_INCOMPLETE', message: 'Complete the journey before revisiting it.' });
  }
  await JourneyProgress.updateOne(
    { journey: journey._id, recipient: req.user.id },
    { $set: { revisitMode: true } }
  );
  const chapters = await Stage.find({ journey: journey._id, status: { $ne: 'draft' } }).sort({ number: 1 }).select('_id');
  res.json({ readOnly: true, chapterIds: chapters.map(chapter => String(chapter._id)) });
});

app.post('/api/recipient/journeys/:journeyId/resume', auth('recipient'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Journey resume requires MongoDB' });
  if (!validObjectId(req.params.journeyId)) return res.status(400).json({ message: 'Journey ID is invalid' });
  const session = await JourneySession.findOne({
    recipient: req.user.id,
    journey: req.params.journeyId,
    verifiedAt: { $exists: true }
  });
  if (!session) return res.status(403).json({ error: 'JOURNEY_NOT_ASSIGNED', message: 'This journey is not assigned to your account.' });
  await JourneyProgress.updateOne(
    { journey: req.params.journeyId, recipient: req.user.id },
    { $set: { revisitMode: false } }
  );
  const chapters = await Stage.find({ journey: req.params.journeyId, status: { $ne: 'draft' } }).sort({ number: 1 }).select('_id');
  res.json({ readOnly: false, chapterIds: chapters.map(chapter => String(chapter._id)) });
});

app.post('/api/recipient/journeys/:journeyId/progress', auth('recipient'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Journey progress requires MongoDB' });
  if (!validObjectId(req.params.journeyId)) return res.status(400).json({ message: 'Journey ID is invalid' });
  const session = await JourneySession.findOne({
    recipient: req.user.id,
    journey: req.params.journeyId,
    verifiedAt: { $exists: true }
  });
  if (!session) return res.status(403).json({ message: 'You are not authorized to access this journey' });
  const journey = await Journey.findById(req.params.journeyId);
  if (!journey || !isJourneyPublished(journey)) return res.status(403).json({ message: 'This journey is not currently available' });

  const body = req.body || {};
  const currentChapterId = validObjectId(body.currentChapterId) ? body.currentChapterId : undefined;
  const completedIds = Array.isArray(body.completedChapterIds)
    ? body.completedChapterIds.filter(validObjectId)
    : undefined;
  const now = new Date();
  const progress = await JourneyProgress.findOneAndUpdate(
    { journey: journey._id, recipient: req.user.id },
    {
      $set: {
        status: body.status === 'completed' ? 'completed' : body.status === 'not_started' ? 'not_started' : 'in_progress',
        ...(currentChapterId ? { currentChapterId } : {}),
        currentBlockId: typeof body.currentBlockId === 'string' ? body.currentBlockId : undefined,
        ...(completedIds ? { completedChapterIds: completedIds } : {}),
        progressPercentage: Math.max(0, Math.min(100, Number(body.progressPercentage) || 0)),
        startedAt: body.status === 'not_started' ? undefined : now,
        lastVisitedAt: now,
        ...(body.status === 'completed' ? { completedAt: now } : {})
      },
      $setOnInsert: { journey: journey._id, recipient: req.user.id }
    },
    { upsert: true, returnDocument: 'after', runValidators: true }
  );

  if (validObjectId(body.chapterId)) {
    await ChapterProgress.findOneAndUpdate(
      { journey: journey._id, chapter: body.chapterId, recipient: req.user.id },
      {
        $set: {
          status: body.chapterStatus || 'in_progress',
          currentBlockId: typeof body.currentBlockId === 'string' ? body.currentBlockId : undefined,
          ...(Array.isArray(body.completedBlockIds) ? { completedBlockIds: body.completedBlockIds.filter(item => typeof item === 'string') } : {}),
          ...(body.answers !== undefined ? { answers: body.answers } : {}),
          ...(body.draftResponses !== undefined ? { draftResponses: body.draftResponses } : {}),
          ...(Array.isArray(body.uploadReferences) ? { uploadReferences: body.uploadReferences } : {}),
          ...(body.rating !== undefined ? { rating: body.rating } : {}),
          ...(typeof body.feedback === 'string' ? { feedback: body.feedback } : {}),
          startedAt: body.chapterStatus === 'in_progress' ? now : undefined,
          ...(body.chapterStatus === 'completed' ? { completedAt: now } : {})
        }
      },
      { upsert: true, returnDocument: 'after', runValidators: true }
    );
  }
  res.json({ progress });
});

app.get('/api/recipient/journey', auth('recipient'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.json({ journey: demo.journey, stages: demo.stages });
  const sessionQuery = {
    recipient: req.user.id,
    verifiedAt: { $exists: true }
  };
  if (validObjectId(req.query.journeyId)) sessionQuery.journey = req.query.journeyId;
  const session = await JourneySession.findOne(sessionQuery).sort({ verifiedAt: -1 });
  if (!session) return res.status(404).json({ message: 'No verified journey is associated with this recipient account' });
  const [journey, stages, finalFilm, giftHunt] = await Promise.all([
    Journey.findById(session.journey).select('title subtitle description coverImage coverMedia recipientName status publicationStatus settings theme completionExperience').populate('settings.welcomeMedia').populate('coverMedia'),
    Stage.find({ journey: session.journey }).sort({ number: 1 }).select('-quiz.questions.answer').populate('instructionMedia').populate('coverMedia').populate('flyerMedia').populate('letter.imageMedia'),
    FinalFilm.findOne({ journey: session.journey }).select('publishedAt renderedAsset.mediaAsset'),
    GiftHunt.findOne({ journey: session.journey }).select('status finalReveal.target')
  ]);
  if (!journey) return res.status(404).json({ message: 'Journey not found' });
  if (!isJourneyPublished(journey)) return res.status(403).json({ message: 'This journey is currently unavailable' });
  const stageMedia = stages
    .filter(stage => !['locked', 'draft'].includes(stage.status))
    .flatMap(stage => [stage.instructionMedia, stage.coverMedia, stage.flyerMedia, stage.letter?.imageMedia]);
  await ensurePrivateMediaFormats([journey.settings?.welcomeMedia, ...stageMedia]);
  const journeyData = journey.toObject();
  if (journeyData.settings?.welcomeMedia) {
    journeyData.settings.welcomeVideoUrl = getDeliveryUrl(journeyData.settings.welcomeMedia);
    delete journeyData.settings.welcomeMedia;
  }
  if (journeyData.coverMedia) {
    journeyData.coverImageUrl = getDeliveryUrl(journeyData.coverMedia);
    delete journeyData.coverMedia;
  }
  journeyData.giftHuntStatus = giftHunt?.status || null;
  const decoratedStages = await Promise.all(stages.map(async stage => {
    if (stage.status === 'locked' || stage.status === 'draft') {
      return { _id: stage._id, number: stage.number, status: 'locked' };
    }
    const [letterProgress, latestAttempt, approvedParticipants, latestSubmission] = await Promise.all([
      LetterProgress.findOne({ journey: session.journey, stage: stage._id, recipient: req.user.id }).select('scrollProgress markedRead secondsSpent'),
      QuizAttempt.findOne({ journey: session.journey, stage: stage._id, recipient: req.user.id }).sort({ createdAt: -1 }).select('earnedMarks totalMarks passed reviewStatus attemptNumber'),
      FamilyParticipant.countDocuments({ journey: session.journey, stage: stage._id, status: 'approved' }),
      Submission.findOne({ journey: session.journey, stage: stage._id, recipient: req.user.id }).sort({ createdAt: -1 }).select('status history')
    ]);
    const result = stageForResponse(stage, true);
    return { ...result, letterProgress, latestAttempt, approvedParticipants, latestSubmission };
  }));
  const renderedAssetExists = finalFilm?.publishedAt && finalFilm.renderedAsset?.mediaAsset
    ? await MediaAsset.exists({
      _id: finalFilm.renderedAsset.mediaAsset,
      journey: session.journey,
      purpose: 'final-film',
      resourceType: 'video',
      approvalStatus: 'approved'
    })
    : false;
  const giftHuntAllowsFinalFilm = giftHunt?.finalReveal?.target !== 'final-film' || giftHunt.status === 'completed';
  journeyData.finalRevealAvailable = Boolean(stages.length && stages.every(stage => stage.status === 'completed') && renderedAssetExists && giftHuntAllowsFinalFilm);
  res.json({ journey: journeyData, stages: decoratedStages });
});

app.post('/api/recipient/welcome-progress', auth('recipient'), async (req, res) => {
  const { currentTime, duration } = req.body || {};
  if (!Number.isFinite(Number(currentTime)) || !Number.isFinite(Number(duration)) || Number(currentTime) < 0 || Number(duration) <= 0 || Number(currentTime) > Number(duration) + 1) {
    return res.status(400).json({ message: 'Valid welcome video playback progress is required' });
  }
  const session = await getRecipientJourneySession(req.user.id);
  if (!session) return res.status(404).json({ message: 'No verified journey is associated with this recipient account' });
  const journey = await Journey.findById(session.journey).select('admin settings.welcomeMedia');
  if (!journey?.settings?.welcomeMedia) return res.status(404).json({ message: 'No welcome video is configured for this journey' });
  const welcomeMedia = await MediaAsset.findOne({ _id: journey.settings.welcomeMedia, journey: journey._id, purpose: 'welcome' }).select('durationSeconds');
  if (!welcomeMedia?.durationSeconds) return res.status(503).json({ message: 'The welcome video needs valid duration metadata before progress can be recorded' });
  const now = new Date();
  const previousProgress = Number(session.welcomeVideoProgressSeconds || 0);
  const elapsed = session.welcomeVideoLastUpdateAt
    ? Math.min(15, Math.max(0, Math.floor((now.getTime() - session.welcomeVideoLastUpdateAt.getTime()) / 1000)))
    : 0;
  const currentPlayback = Number(currentTime);
  const durationSeconds = Number(welcomeMedia.durationSeconds);
  if (Math.abs(Number(duration) - durationSeconds) > 2) return res.status(400).json({ message: 'Playback duration does not match the configured welcome video' });
  const playedContinuously = currentPlayback <= previousProgress + elapsed + 2;
  session.welcomeVideoProgressSeconds = Math.max(previousProgress, Math.min(currentPlayback, durationSeconds));
  session.welcomeVideoDurationSeconds = durationSeconds;
  session.welcomeVideoWatchedSeconds = Number(session.welcomeVideoWatchedSeconds || 0) + (playedContinuously ? elapsed : 0);
  session.welcomeVideoLastUpdateAt = now;
  const completed = Boolean(session.welcomeVideoCompletedAt)
    || (session.welcomeVideoProgressSeconds >= durationSeconds - 1 && session.welcomeVideoWatchedSeconds >= durationSeconds * 0.8);
  if (completed && !session.welcomeVideoCompletedAt) {
    session.welcomeVideoCompletedAt = now;
    await createNotification({
      user: journey.admin,
      title: 'Welcome video completed',
      message: `${req.user.name} finished the welcome video.`,
      type: 'welcome_video_completed',
      relatedRecordId: session._id,
      relatedUser: req.user.id,
      journey: journey._id,
      path: '/admin',
      section: 'recipients',
      query: { journeyId: journey._id, recipientId: req.user.id }
    });
  }
  await session.save();
  res.json({
    progressSeconds: session.welcomeVideoProgressSeconds,
    watchedSeconds: session.welcomeVideoWatchedSeconds,
    durationSeconds,
    completed,
    completedAt: session.welcomeVideoCompletedAt || null
  });
});

app.get('/api/recipient/stages/:stageId', auth('recipient'), async (req, res) => {
  if (!process.env.MONGODB_URI) {
    const stage = demo.stages.find(item => item._id === req.params.stageId);
    return stage ? res.json({ stage }) : res.status(404).json({ message: 'Stage not found' });
  }
  const access = await getRecipientStage(req.user.id, req.params.stageId, false, { populateMedia: true });
  if (access.error) return res.status(403).json({ message: access.error });
  const { stage, session } = access;
  if (!['active', 'completed'].includes(stage.status)) return res.status(403).json({ message: 'This chapter is still locked' });
  if ((req.query.submissionId && !validObjectId(req.query.submissionId))
    || (req.query.attemptId && !validObjectId(req.query.attemptId))) {
    return res.status(400).json({ message: 'Notification record ID is invalid' });
  }
  await ensurePrivateMediaFormats([stage.instructionMedia, stage.coverMedia, stage.flyerMedia, stage.letter?.imageMedia]);
  const [letterProgress, participantCount, participants, submission, latestAttempt] = await Promise.all([
    LetterProgress.findOne({ journey: session.journey, stage: stage._id, recipient: req.user.id }),
    FamilyParticipant.countDocuments({ journey: session.journey, stage: stage._id, status: 'approved' }),
    FamilyParticipant.find({ journey: session.journey, stage: stage._id }).select('name nickname status personalMessage createdAt').sort({ createdAt: 1 }),
    Submission.findOne({
      journey: session.journey, stage: stage._id, recipient: req.user.id,
      ...(req.query.submissionId ? { _id: req.query.submissionId } : {})
    }).sort({ createdAt: -1 }),
    QuizAttempt.findOne({
      journey: session.journey, stage: stage._id, recipient: req.user.id,
      ...(req.query.attemptId ? { _id: req.query.attemptId } : {})
    }).sort({ createdAt: -1 }).select('earnedMarks totalMarks passed reviewStatus reviewReason attemptNumber')
  ]);
  if (req.query.submissionId && !submission) return res.status(404).json({ message: 'This chapter submission is unavailable' });
  if (req.query.attemptId && !latestAttempt) return res.status(404).json({ message: 'This quiz attempt is unavailable' });
  const safeStage = stageForResponse(stage, true);
  res.json({ stage: safeStage, letterProgress, participantCount, participants, submission, latestSubmission: submission, latestAttempt });
});

app.get('/api/recipient/quizzes/:stageId', auth('recipient'), async (req, res) => {
  const access = await getRecipientStage(req.user.id, req.params.stageId, true);
  if (access.error) return res.status(403).json({ message: access.error });
  const { stage, session } = access;
  if (!stage.quiz?.questions?.length) return res.status(404).json({ message: 'This chapter has no quiz' });
  const progress = await LetterProgress.findOne({ journey: session.journey, stage: stage._id, recipient: req.user.id });
  if (stage.letter?.paragraphs?.length && !progress?.markedRead) return res.status(403).json({ message: 'Read the letter before starting its quiz' });
  const attempts = await QuizAttempt.countDocuments({ journey: session.journey, stage: stage._id, recipient: req.user.id });
  const questions = stage.quiz.questions.map(({ _id, prompt, type, options, marks, hint, title, description, explanation, difficulty, timeLimit, feedback, gradingMode, requiresManualReview }) => ({
    id: _id, prompt, type, options, marks, hint, title, description, explanation, difficulty, timeLimit, feedback, gradingMode, requiresManualReview
  }));
  res.json({
    questions,
    settings: stage.quiz.settings,
    attemptsUsed: attempts,
    attemptsRemaining: Math.max(0, Number(stage.quiz.maxAttempts || 3) - attempts),
    passingMarks: stage.quiz.passingMarks
  });
});

app.post('/api/recipient/stages/:stageId/submit', auth('recipient'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.json({ status: 'submitted', stageId: req.params.stageId, media: req.body.media || [] });
  const access = await getRecipientStage(req.user.id, req.params.stageId, true);
  if (access.error) return res.status(403).json({ message: access.error });
  const { stage, session } = access;
  const stageRules = stage.completionRules || {};
  const requireLetterRead = stageRules.requireLetterRead ?? Boolean(stage.letter?.paragraphs?.length);
  if (requireLetterRead) {
    const progress = await LetterProgress.findOne({ journey: session.journey, stage: stage._id, recipient: req.user.id });
    if (!progress?.markedRead) return res.status(400).json({ message: 'Mark the stage letter as read before submitting' });
  }
  const requireQuizPassed = stageRules.requireQuizPassed ?? Boolean(stage.quiz?.questions?.length);
  if (requireQuizPassed) {
    const passedAttempt = await QuizAttempt.exists({ journey: session.journey, stage: stage._id, recipient: req.user.id, passed: true });
    if (!passedAttempt) return res.status(400).json({ message: 'Pass the chapter quiz before submitting' });
  }
  const activeSubmission = await Submission.exists({
    journey: session.journey, stage: stage._id, recipient: req.user.id,
    status: { $in: ['submitted', 'pending_review'] }
  });
  if (activeSubmission) return res.status(409).json({ message: 'This chapter is already waiting for review' });
  const approvedParticipants = await FamilyParticipant.countDocuments({ journey: session.journey, stage: stage._id, status: 'approved' });
  const requiredParticipants = Math.max(
    Number(stage.participantRequirement || 0),
    Number(stageRules.minimumApprovedParticipants || 0)
  );
  if (approvedParticipants < requiredParticipants) return res.status(400).json({ message: `${approvedParticipants}/${requiredParticipants} approved participants collected` });
  if (req.body.media !== undefined && !Array.isArray(req.body.media)) {
    return res.status(400).json({ message: 'Submission media must be a list' });
  }
  const uploads = (req.body.media || []).map(item => {
    if (typeof item === 'string') return { mediaId: item };
    if (!isRecord(item) || Object.keys(item).some(key => !['mediaId', 'caption', 'description'].includes(key))) return null;
    return item;
  });
  if (uploads.some(upload => !upload || !validObjectId(upload.mediaId))) {
    return res.status(400).json({ message: 'Each memory must include a valid mediaId' });
  }
  for (const upload of uploads) {
    if ((upload.caption !== undefined && (typeof upload.caption !== 'string' || upload.caption.length > 1000))
      || (upload.description !== undefined && (typeof upload.description !== 'string' || upload.description.length > 2000))) {
      return res.status(400).json({ message: 'Memory captions must be 1,000 characters and descriptions 2,000 characters or fewer' });
    }
    if (typeof upload.caption === 'string') upload.caption = upload.caption.trim();
    if (typeof upload.description === 'string') upload.description = upload.description.trim();
  }
  const mediaIds = uploads.map(upload => upload.mediaId);
  if (new Set(mediaIds).size !== mediaIds.length) return res.status(400).json({ message: 'A memory can only be included once in a submission' });
  const ownedMedia = await MediaAsset.find({
    _id: { $in: mediaIds }, owner: req.user.id, journey: session.journey, stage: stage._id
  }).select('_id resourceType');
  if (ownedMedia.length !== mediaIds.length) return res.status(400).json({ message: 'Submission contains media not uploaded to this stage' });
  const memoryRules = stage.memory || {};
  const photoCount = ownedMedia.filter(asset => asset.resourceType === 'image').length;
  const videoCount = ownedMedia.filter(asset => asset.resourceType === 'video').length;
  if (photoCount < Number(memoryRules.minimumPhotos || 0)) {
    return res.status(400).json({ message: `${photoCount}/${memoryRules.minimumPhotos} required photos uploaded` });
  }
  if (videoCount < Number(memoryRules.minimumVideos || 0)) {
    return res.status(400).json({ message: `${videoCount}/${memoryRules.minimumVideos} required videos uploaded` });
  }
  if (memoryRules.captionsRequired && uploads.some(upload => !upload.caption)) {
    return res.status(400).json({ message: 'A caption is required for every submitted memory' });
  }
  if (memoryRules.descriptionsRequired && uploads.some(upload => !upload.description)) {
    return res.status(400).json({ message: 'A description is required for every submitted memory' });
  }
  const requiredUploads = Math.max(Number(stage.requiredUploads || 0), Number(stageRules.requiredUploads || 0));
  if (ownedMedia.length < requiredUploads) return res.status(400).json({ message: `${ownedMedia.length}/${requiredUploads} required memories uploaded` });
  const requireCreatorApproval = stageRules.requireCreatorApproval !== false;
  const submission = await Submission.create({
    journey: session.journey, stage: stage._id, recipient: req.user.id,
    status: 'submitted',
    media: mediaIds,
    mediaMetadata: uploads.filter(upload => upload.caption !== undefined || upload.description !== undefined),
    history: [{ status: 'submitted' }]
  });
  if (!requireCreatorApproval) {
    await approveSubmissionAndUnlock(submission);
    await createNotification({
      user: req.user.id,
      title: 'Your moment was approved',
      message: 'Your completed chapter is now part of the private gallery.',
      type: 'submission_approved',
      relatedRecordId: submission._id,
      relatedUser: req.user.id,
      journey: session.journey,
      stage: stage._id,
      path: '/recipient',
      section: 'journey-progress',
      query: { journeyId: session.journey, recordId: submission._id, stageId: stage._id, recipientId: req.user.id }
    });
    return res.status(201).json(submission);
  }
  const journey = await Journey.findById(session.journey).select('admin');
  if (journey) await createNotification({
    user: journey.admin,
    title: 'A chapter was submitted',
    message: `Stage ${stage.number}: ${stage.title} is ready for review.`,
    type: 'submission_submitted',
    relatedRecordId: submission._id,
    relatedUser: req.user.id,
    journey: session.journey,
    stage: stage._id,
    path: '/admin',
    section: 'submissions',
    query: { journeyId: session.journey, recordId: submission._id, stageId: stage._id, recipientId: req.user.id }
  });
  res.status(201).json(submission);
});

app.post('/api/recipient/upload/signature', auth('recipient'), async (req, res) => {
  if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
    return res.status(503).json({ message: 'Cloudinary credentials are required for uploads' });
  }
  const purpose = req.body?.purpose || 'memory';
  if (!['memory', 'help-attachment'].includes(purpose)) return res.status(400).json({ message: 'Upload purpose is invalid' });
  const access = await getRecipientStage(req.user.id, req.body.stageId, purpose === 'memory');
  if (access.error) return res.status(403).json({ message: access.error });
  if (purpose === 'help-attachment' && !['active', 'completed'].includes(access.stage.status)) {
    return res.status(403).json({ message: 'Help attachments require an available chapter' });
  }
  if (req.body.journeyId && String(req.body.journeyId) !== String(access.session.journey)) {
    return res.status(403).json({ message: 'Journey does not match the recipient invitation' });
  }
  cloudinary.config({ cloud_name: process.env.CLOUDINARY_CLOUD_NAME, api_key: process.env.CLOUDINARY_API_KEY, api_secret: process.env.CLOUDINARY_API_SECRET });
  const timestamp = Math.round(Date.now() / 1000);
  const folder = `secret-journey/journey-${access.session.journey}/recipient-${req.user.id}/stage-${access.stage._id}${purpose === 'help-attachment' ? '/help-attachment' : ''}`;
  const publicId = crypto.randomUUID();
  const allowedFormats = purpose === 'help-attachment' ? 'jpg,jpeg,png,webp' : 'jpg,jpeg,png,webp,mp4,mov,webm';
  const signature = cloudinary.utils.api_sign_request({ timestamp, folder, public_id: publicId, type: 'authenticated', allowed_formats: allowedFormats }, process.env.CLOUDINARY_API_SECRET);
  res.json({ timestamp, signature, folder, publicId, allowedFormats, cloudName: process.env.CLOUDINARY_CLOUD_NAME, apiKey: process.env.CLOUDINARY_API_KEY, uploadType: 'authenticated' });
});

app.post('/api/recipient/letters/:stageId/progress', auth('recipient'), async (req, res) => {
  const { scrollProgress = 0, markedRead = false } = req.body || {};
  if (!Number.isFinite(Number(scrollProgress)) || Number(scrollProgress) < 0 || Number(scrollProgress) > 100) {
    return res.status(400).json({ message: 'Invalid reading progress' });
  }
  if (process.env.MONGODB_URI) {
    const access = await getRecipientStage(req.user.id, req.params.stageId);
    if (access.error) return res.status(403).json({ message: access.error });
    const { stage, session } = access;
    const requiredSeconds = stage.letter?.requiredReadingSeconds || 20;
    const requiredScroll = 90;
    const previousProgress = await LetterProgress.findOne({ journey: session.journey, stage: stage._id, recipient: req.user.id });
    const now = new Date();
    const elapsed = previousProgress?.lastProgressAt
      ? Math.min(15, Math.max(0, Math.floor((now.getTime() - previousProgress.lastProgressAt.getTime()) / 1000)))
      : 0;
    const secondsSpent = Number(previousProgress?.secondsSpent || 0) + elapsed;
    const highestScroll = Math.max(Number(previousProgress?.scrollProgress || 0), Number(scrollProgress));
    const canMarkRead = Boolean(previousProgress?.markedRead || (markedRead && highestScroll >= requiredScroll && secondsSpent >= requiredSeconds));
    const progress = await LetterProgress.findOneAndUpdate(
      { journey: session.journey, stage: stage._id, recipient: req.user.id },
      { $set: {
        scrollProgress: highestScroll,
        secondsSpent,
        openedAt: previousProgress?.openedAt || now,
        lastProgressAt: now,
        markedRead: canMarkRead,
        markedReadAt: canMarkRead ? previousProgress?.markedReadAt || now : undefined
      } },
      { upsert: true, returnDocument: 'after', runValidators: true }
    );
    if (canMarkRead && !previousProgress?.markedRead) {
      const journey = await Journey.findById(session.journey).select('admin');
      if (journey) await createNotification({
        user: journey.admin,
        title: 'A letter was marked as read',
        message: `${req.user.name} finished the letter for stage ${stage.number}.`,
        type: 'letter_read',
        relatedRecordId: progress._id,
        relatedUser: req.user.id,
        journey: session.journey,
        stage: stage._id,
        path: '/admin',
        section: 'letters-quizzes',
        query: { journeyId: session.journey, recordId: stage._id, stageId: stage._id, recipientId: req.user.id }
      });
    }
    return res.json(progress);
  }
  res.json({ scrollProgress: Math.min(100, Number(scrollProgress)), secondsSpent: 0, markedRead: false });
});

app.post('/api/recipient/quizzes/:stageId/attempt', auth('recipient'), async (req, res) => {
  const answers = Array.isArray(req.body?.answers) ? req.body.answers : [];
  if (process.env.MONGODB_URI) {
    const access = await getRecipientStage(req.user.id, req.params.stageId, true);
    if (access.error) return res.status(403).json({ message: access.error });
    const { stage, session } = access;
    if (!stage?.quiz?.questions?.length) return res.status(404).json({ message: 'Quiz not found' });
    const previousCount = await QuizAttempt.countDocuments({ stage: stage._id, recipient: req.user.id });
    if (previousCount >= Number(stage.quiz.maxAttempts || 3)) return res.status(429).json({ message: 'No quiz attempts remain' });
    let earnedMarks = 0;
    let totalMarks = 0;
    if (answers.some(item => !item || typeof item.questionId !== 'string')) return res.status(400).json({ message: 'Each answer must include a question ID' });
    const answerMap = new Map(answers.map(item => [item.questionId, item.answer]));
    const questionIds = new Set(stage.quiz.questions.map(question => String(question._id)));
    if (answerMap.size !== answers.length || answers.some(item => !questionIds.has(String(item.questionId)))) {
      return res.status(400).json({ message: 'Quiz answers include duplicate or unknown question IDs' });
    }
    let needsReview = false;
    for (const question of stage.quiz.questions) {
      totalMarks += Number(question.marks || 1);
      const submitted = answerMap.get(String(question._id));
      if (question.gradingMode === 'manual' || question.requiresManualReview || !['multiple_choice', 'true_false'].includes(question.type)) {
        needsReview = true;
      } else {
        const correct = String(submitted ?? '').trim().toLowerCase() === String(question.answer).trim().toLowerCase();
        if (correct) earnedMarks += Number(question.marks || 1);
      }
    }
    const passed = !needsReview && earnedMarks >= Number(stage.quiz.passingMarks || totalMarks);
    const attempt = await QuizAttempt.create({
      journey: session.journey, stage: stage._id, recipient: req.user.id, answers,
      earnedMarks, totalMarks, attemptNumber: previousCount + 1, passed,
      reviewStatus: needsReview ? 'pending' : 'not_required'
    });
    const journey = await Journey.findById(session.journey).select('admin');
    if (journey) await createNotification({
      user: journey.admin,
      title: 'A quiz was submitted',
      message: needsReview ? 'A short-answer quiz needs manual review.' : `A quiz was graded: ${earnedMarks}/${totalMarks}.`,
      type: 'quiz_submitted',
      relatedRecordId: attempt._id,
      relatedUser: req.user.id,
      journey: session.journey,
      stage: stage._id,
      path: '/admin',
      section: 'submissions',
      query: { journeyId: session.journey, recordId: attempt._id, stageId: stage._id, recipientId: req.user.id }
    });
    return res.json({ attemptId: attempt._id, earnedMarks, totalMarks, passed, needsReview, attemptNumber: attempt.attemptNumber });
  }
  const totalMarks = 3;
  const earnedMarks = Math.min(totalMarks, answers.length);
  res.json({ earnedMarks, totalMarks, passed: earnedMarks >= 2, attemptNumber: 1 });
});

app.post('/api/recipient/participants', auth('recipient'), async (req, res) => {
  const { journeyId, stageId, name, nickname, personalMessage, consentConfirmed, mediaAssets = [] } = req.body || {};
  if (!name?.trim() || consentConfirmed !== true) {
    return res.status(400).json({ message: 'A participant name and explicit consent are required' });
  }
  if (!Array.isArray(mediaAssets)) return res.status(400).json({ message: 'Participant media must be a list of uploaded asset IDs' });
  if (mediaAssets.length === 0) return res.status(400).json({ message: 'Add at least one photo or video for this participant' });
  if (!process.env.MONGODB_URI) {
    return res.status(201).json({ id: crypto.randomUUID(), name: name.trim(), nickname, personalMessage, consentConfirmed: true, status: 'pending' });
  }
  const access = await getRecipientStage(req.user.id, stageId, true);
  if (access.error || String(access.session.journey) !== String(journeyId)) return res.status(403).json({ message: access.error || 'Journey does not match the recipient invitation' });
  const stage = access.stage;
  const memoryRules = stage.memory || {};
  if (memoryRules.deadline && new Date(memoryRules.deadline).getTime() <= Date.now()) {
    return res.status(400).json({ message: 'The memory submission deadline for this stage has passed' });
  }
  const maximumParticipants = Number(memoryRules.maximumParticipants || 0);
  if (maximumParticipants > 0) {
    const registeredParticipants = await FamilyParticipant.countDocuments({
      journey: journeyId,
      stage: stageId,
      status: { $in: ['pending', 'approved'] }
    });
    const normalizedName = name.trim().replace(/\s+/g, ' ').toLowerCase();
    const existing = await FamilyParticipant.findOne({ journey: journeyId, stage: stageId, normalizedName });
    if (!existing && registeredParticipants >= maximumParticipants) {
      return res.status(409).json({ message: `This stage accepts at most ${maximumParticipants} participants` });
    }
  }
  if (mediaAssets.length) {
    const assets = await MediaAsset.find({ _id: { $in: mediaAssets }, journey: journeyId, stage: stageId, owner: req.user.id }).select('_id');
    if (assets.length !== mediaAssets.length) return res.status(400).json({ message: 'Participant media must be uploaded to this stage by this recipient' });
  }
  const normalizedName = name.trim().replace(/\s+/g, ' ').toLowerCase();
  const duplicate = await FamilyParticipant.findOne({ journey: journeyId, stage: stageId, normalizedName });
  if (duplicate && duplicate.status !== 'rejected') return res.status(409).json({ message: 'This participant is already registered for this stage' });
  if (duplicate) {
    duplicate.history.push({ status: duplicate.status, mediaAssets: duplicate.mediaAssets, at: new Date() });
    duplicate.status = 'pending';
    duplicate.mediaAssets = mediaAssets;
    duplicate.nickname = nickname;
    duplicate.personalMessage = personalMessage;
    await duplicate.save();
    const journey = await Journey.findById(duplicate.journey).select('admin');
    if (journey) await createNotification({
      user: journey.admin,
      title: 'A family participant registered',
      message: `${duplicate.name} registered for chapter ${stage.number}.`,
      type: 'participant_registered',
      relatedRecordId: duplicate._id,
      relatedUser: req.user.id,
      journey: journey._id,
      stage: stage._id,
      path: '/admin',
      section: 'participants',
      query: { journeyId: journey._id, recordId: duplicate._id, stageId: stage._id, recipientId: req.user.id }
    });
    return res.json(duplicate);
  }
  try {
    const participant = await FamilyParticipant.create({ journey: journeyId, stage: stageId, name: name.trim(), normalizedName, nickname, personalMessage, consentConfirmed: true, mediaAssets, history: [{ status: 'pending', mediaAssets }] });
    const journey = await Journey.findById(journeyId).select('admin');
    if (journey) await createNotification({
      user: journey.admin,
      title: 'A family participant registered',
      message: `${participant.name} registered for chapter ${stage.number}.`,
      type: 'participant_registered',
      relatedRecordId: participant._id,
      relatedUser: req.user.id,
      journey: journey._id,
      stage: stage._id,
      path: '/admin',
      section: 'participants',
      query: { journeyId: journey._id, recordId: participant._id, stageId: stage._id, recipientId: req.user.id }
    });
    res.status(201).json(participant);
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: 'This participant is already registered for this stage' });
    throw error;
  }
});

app.post('/api/recipient/media/confirm', auth('recipient'), async (req, res) => {
  const { journeyId, stageId, publicId, secureUrl, resourceType, title, description, tags } = req.body || {};
  const purpose = req.body?.purpose || 'memory';
  if (!['memory', 'help-attachment'].includes(purpose)) return res.status(400).json({ message: 'Upload purpose is invalid' });
  if (!isGeneratedPublicId(publicId) || !secureUrl || !['image', 'video'].includes(resourceType)) {
    return res.status(400).json({ message: 'Verified asset publicId, secureUrl and resourceType are required' });
  }
  if (purpose === 'help-attachment' && resourceType !== 'image') return res.status(400).json({ message: 'Help attachments must be images' });
  if (!process.env.MONGODB_URI) {
    return res.status(201).json({ publicId, secureUrl, resourceType, purpose, approvalStatus: 'pending' });
  }
  const access = await getRecipientStage(req.user.id, stageId, purpose === 'memory');
  if (access.error || String(access.session.journey) !== String(journeyId)) return res.status(403).json({ message: access.error || 'Journey does not match the recipient invitation' });
  if (purpose === 'help-attachment' && !['active', 'completed'].includes(access.stage.status)) {
    return res.status(403).json({ message: 'Help attachments require an available chapter' });
  }
  if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
    return res.status(503).json({ message: 'Cloudinary credentials are required to confirm uploads' });
  }
  cloudinary.config({ cloud_name: process.env.CLOUDINARY_CLOUD_NAME, api_key: process.env.CLOUDINARY_API_KEY, api_secret: process.env.CLOUDINARY_API_SECRET });
  const expectedFolder = `secret-journey/journey-${access.session.journey}/recipient-${req.user.id}/stage-${access.stage._id}${purpose === 'help-attachment' ? '/help-attachment' : ''}`;
  const cloudAsset = await findVerifiedCloudinaryAsset(publicId, resourceType, expectedFolder);
  if (!cloudAsset) {
    return res.status(403).json({ message: 'Asset does not belong to this recipient session or media type' });
  }
  const maxBytes = purpose === 'help-attachment' ? 10 * 1024 * 1024 : 100 * 1024 * 1024;
  if (Number(cloudAsset.bytes) > maxBytes) return res.status(413).json({ message: `Media must be ${purpose === 'help-attachment' ? '10' : '100'} MB or smaller` });
  const asset = await MediaAsset.create({
    journey: journeyId, stage: stageId, owner: req.user.id, cloudinaryPublicId: cloudAsset.public_id,
    format: cloudAsset.format, resourceType, purpose,
    durationSeconds: resourceType === 'video' ? Number(cloudAsset.duration) || undefined : undefined,
    title, description, tags: Array.isArray(tags) ? tags : []
  });
  res.status(201).json(mediaForResponse(asset));
});

app.get('/api/recipient/gallery', auth('recipient'), async (req, res) => {
  if (!process.env.MONGODB_URI) {
    return res.json({ media: [{ id: 'demo-memory', title: 'A memory waiting to be seen', resourceType: 'image', approvalStatus: 'approved', secureUrl: '' }] });
  }
  const session = await getRecipientJourneySession(req.user.id);
  if (!session) return res.status(404).json({ message: 'No verified journey is associated with this recipient account' });
  const journey = await Journey.findById(session.journey).select('admin');
  if (!journey) return res.status(404).json({ message: 'Journey not found' });
  const [media, film, totalStages, completedStages] = await Promise.all([
    MediaAsset.find({
      journey: session.journey,
      approvalStatus: 'approved',
      $or: [
        { owner: req.user.id, purpose: 'memory' },
        { owner: journey.admin, purpose: 'letter' }
      ]
    }).sort({ createdAt: -1 }).populate('stage', 'number title'),
    FinalFilm.findOne({ journey: session.journey }).select('publishedAt renderedAsset.mediaAsset'),
    Stage.countDocuments({ journey: session.journey }),
    Stage.countDocuments({ journey: session.journey, status: 'completed' })
  ]);
  if (totalStages && completedStages === totalStages && film?.publishedAt && film.renderedAsset?.mediaAsset) {
    const finalVideo = await MediaAsset.findOne({
      _id: film.renderedAsset.mediaAsset,
      journey: session.journey,
      owner: journey.admin,
      purpose: 'final-film',
      resourceType: 'video',
      approvalStatus: 'approved'
    });
    if (finalVideo) media.push(finalVideo);
  }
  await ensurePrivateMediaFormats(media);
  res.json({ media: media.map(mediaForResponse) });
});

app.get('/api/recipient/media/:mediaId/download', auth('recipient'), async (req, res) => {
  if (!/^[a-f\d]{24}$/i.test(req.params.mediaId)) return res.status(400).json({ message: 'Media ID is invalid' });
  const session = await getRecipientJourneySession(req.user.id);
  if (!session) return res.status(404).json({ message: 'No verified journey is associated with this recipient account' });
  const journey = await Journey.findById(session.journey).select('admin');
  if (!journey) return res.status(404).json({ message: 'Journey not found' });
  const asset = await MediaAsset.findOne({
    _id: req.params.mediaId,
    journey: session.journey,
    approvalStatus: 'approved',
    downloadAllowed: true,
    $or: [
      { owner: req.user.id, purpose: 'memory' },
      { owner: journey.admin, purpose: 'letter' }
    ]
  });
  if (!asset) return res.status(403).json({ message: 'This approved memory is not available for download' });
  await ensurePrivateMediaFormats([asset]);
  res.redirect(302, getAttachmentDeliveryUrl(asset));
});

app.get('/api/recipient/submissions', auth('recipient'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.json({ submissions: [] });
  const session = await getRecipientJourneySession(req.user.id);
  if (!session) return res.status(404).json({ message: 'No verified journey is associated with this recipient account' });
  const submissions = await Submission.find({ journey: session.journey, recipient: req.user.id }).sort({ createdAt: -1 }).populate('stage', 'number title');
  res.json({ submissions });
});

app.get('/api/recipient/help', auth('recipient'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Private help conversations require MongoDB' });
  const session = await getRecipientJourneySession(req.user.id);
  if (!session) return res.status(404).json({ message: 'No verified journey is associated with this recipient account' });
  let conversation = await HelpConversation.findOne({ journey: session.journey, recipient: req.user.id });
  if (!conversation) return res.json({ conversation: null });
  await conversation.populate([
    { path: 'messages.sender', select: 'name role' },
    { path: 'messages.stage', select: 'number title' },
    { path: 'messages.attachment' },
    { path: 'resolvedBy', select: 'name' }
  ]);
  await ensurePrivateMediaFormats(conversation.messages.map(message => message.attachment));
  res.json({ conversation: helpConversationForResponse(conversation) });
});

app.post('/api/recipient/help', auth('recipient'), helpMessageRateLimit, async (req, res) => {
  const body = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  if (!body || body.length > 2000) return res.status(400).json({ message: 'A help message of 1–2000 characters is required' });
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Private help conversations require MongoDB' });
  const session = await getRecipientJourneySession(req.user.id);
  if (!session) return res.status(404).json({ message: 'No verified journey is associated with this recipient account' });
  const journey = await Journey.findById(session.journey).select('admin status');
  if (!journey || journey.status !== 'active') return res.status(403).json({ message: 'This journey is not currently active' });

  let stage;
  if (req.body.stageId) {
    if (!validObjectId(req.body.stageId)) return res.status(400).json({ message: 'Chapter reference is invalid' });
    stage = await Stage.findOne({ _id: req.body.stageId, journey: journey._id, status: { $in: ['active', 'completed'] } }).select('_id number title');
    if (!stage) return res.status(400).json({ message: 'That chapter is not available in this journey' });
  }

  let attachment;
  if (req.body.attachmentId) {
    if (!validObjectId(req.body.attachmentId) || !stage) return res.status(400).json({ message: 'A valid chapter is required for an attachment' });
    attachment = await MediaAsset.findOne({
      _id: req.body.attachmentId, journey: journey._id, stage: stage._id,
      owner: req.user.id, purpose: 'help-attachment', resourceType: 'image'
    }).select('_id');
    if (!attachment) return res.status(403).json({ message: 'Attachment is not available to this recipient' });
  }

  const message = {
    senderRole: 'recipient',
    sender: req.user.id,
    body,
    ...(stage ? { stage: stage._id } : {}),
    ...(attachment ? { attachment: attachment._id } : {})
  };
  let conversation;
  try {
    conversation = await HelpConversation.findOneAndUpdate(
      { journey: journey._id, recipient: req.user.id },
      { $set: { status: 'open' }, $unset: { resolvedAt: 1, resolvedBy: 1 }, $push: { messages: message } },
      { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    conversation = await HelpConversation.findOneAndUpdate(
      { journey: journey._id, recipient: req.user.id },
      { $set: { status: 'open' }, $unset: { resolvedAt: 1, resolvedBy: 1 }, $push: { messages: message } },
      { returnDocument: 'after', runValidators: true }
    );
  }
  const latestMessage = [...conversation.messages].reverse()
    .find(item => item.senderRole === 'recipient' && String(item.sender) === String(req.user.id));
  await createNotification({
    user: journey.admin,
    title: 'A recipient asked for help',
    message: stage ? `${req.user.name} needs help with chapter ${stage.number}.` : `${req.user.name} sent a private help message.`,
    type: 'help_request',
    relatedRecordId: conversation._id,
    relatedUser: req.user.id,
    journey: journey._id,
    stage: stage?._id,
    path: '/admin',
    section: 'help-requests',
    query: { journeyId: journey._id, recordId: conversation._id, stageId: stage?._id, recipientId: req.user.id, messageId: latestMessage?._id }
  });
  await conversation.populate([
    { path: 'messages.sender', select: 'name role' },
    { path: 'messages.stage', select: 'number title' },
    { path: 'messages.attachment' },
    { path: 'resolvedBy', select: 'name' }
  ]);
  await ensurePrivateMediaFormats(conversation.messages.map(item => item.attachment));
  res.status(201).json({ conversation: helpConversationForResponse(conversation) });
});

app.get('/api/admin/help', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Private help conversations require MongoDB' });
  const journeys = await Journey.find({ admin: req.user.id }).select('_id');
  const conversations = await HelpConversation.find({ journey: { $in: journeys.map(journey => journey._id) } })
    .sort({ updatedAt: -1 })
    .populate('journey', 'title')
    .populate('recipient', 'name email')
    .populate('messages.sender', 'name role')
    .populate('messages.stage', 'number title')
    .populate('messages.attachment')
    .populate('resolvedBy', 'name');
  res.json({ conversations: conversations.map(conversation => helpConversationForResponse(conversation, true)) });
});

app.post('/api/admin/help/:conversationId/messages', auth('admin'), helpMessageRateLimit, async (req, res) => {
  const body = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  if (!body || body.length > 2000) return res.status(400).json({ message: 'A reply of 1–2000 characters is required' });
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Private help conversations require MongoDB' });
  if (!validObjectId(req.params.conversationId)) return res.status(400).json({ message: 'Help conversation ID is invalid' });
  const conversation = await HelpConversation.findById(req.params.conversationId);
  if (!conversation) return res.status(404).json({ message: 'Help conversation not found' });
  const journey = await Journey.findOne({ _id: conversation.journey, admin: req.user.id }).select('title');
  if (!journey) return res.status(404).json({ message: 'Help conversation not found' });
  let stage;
  if (req.body.stageId) {
    if (!validObjectId(req.body.stageId)) return res.status(400).json({ message: 'Chapter reference is invalid' });
    stage = await Stage.findOne({ _id: req.body.stageId, journey: conversation.journey }).select('_id');
    if (!stage) return res.status(400).json({ message: 'That chapter is not part of this journey' });
  }
  conversation.messages.push({
    senderRole: 'admin',
    sender: req.user.id,
    body,
    ...(stage ? { stage: stage._id } : {})
  });
  conversation.status = 'open';
  conversation.resolvedAt = undefined;
  conversation.resolvedBy = undefined;
  await conversation.save();
  const latestMessage = [...conversation.messages].reverse()
    .find(item => item.senderRole === 'admin' && String(item.sender) === String(req.user.id));
  const relatedStage = stage?._id || [...conversation.messages].reverse().find(item => item.stage)?.stage;
  await createNotification({
    user: conversation.recipient,
    title: 'Your creator replied',
    message: 'There is a new reply in your private help conversation.',
    type: 'help_reply',
    relatedRecordId: conversation._id,
    relatedUser: conversation.recipient,
    journey: conversation.journey,
    stage: relatedStage,
    path: '/recipient',
    section: 'help-request',
    query: { journeyId: conversation.journey, recordId: conversation._id, stageId: relatedStage, recipientId: conversation.recipient, messageId: latestMessage?._id }
  });
  await conversation.populate([
    { path: 'messages.sender', select: 'name role' },
    { path: 'messages.stage', select: 'number title' },
    { path: 'messages.attachment' },
    { path: 'resolvedBy', select: 'name' }
  ]);
  res.json({ conversation: helpConversationForResponse(conversation) });
});

app.post('/api/admin/help/:conversationId/resolve', auth('admin'), async (req, res) => {
  if (!validObjectId(req.params.conversationId)) return res.status(400).json({ message: 'Help conversation ID is invalid' });
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Private help conversations require MongoDB' });
  const conversation = await HelpConversation.findById(req.params.conversationId);
  if (!conversation) return res.status(404).json({ message: 'Help conversation not found' });
  const journey = await Journey.findOne({ _id: conversation.journey, admin: req.user.id }).select('_id');
  if (!journey) return res.status(404).json({ message: 'Help conversation not found' });
  const changed = conversation.status !== 'resolved';
  const relatedStage = [...conversation.messages].reverse().find(item => item.stage)?.stage;
  conversation.status = 'resolved';
  conversation.resolvedAt = new Date();
  conversation.resolvedBy = req.user.id;
  await conversation.save();
  if (changed) {
    await createNotification({
      user: conversation.recipient,
      title: 'Your help request was resolved',
      message: 'Your creator marked the private help conversation as resolved.',
      type: 'help_resolved',
      relatedRecordId: conversation._id,
      relatedUser: conversation.recipient,
      journey: conversation.journey,
      stage: relatedStage,
      path: '/recipient',
      section: 'help-request',
      query: { journeyId: conversation.journey, recordId: conversation._id, stageId: relatedStage, recipientId: conversation.recipient }
    });
  }
  await conversation.populate([
    { path: 'messages.sender', select: 'name role' },
    { path: 'messages.stage', select: 'number title' },
    { path: 'messages.attachment' },
    { path: 'resolvedBy', select: 'name' }
  ]);
  res.json({ conversation: helpConversationForResponse(conversation) });
});

app.get('/api/admin/submissions', auth('admin'), async (_req, res) => {
  if (!process.env.MONGODB_URI) return res.json({ submissions: [] });
  const journeys = await Journey.find({ admin: _req.user.id }).select('_id');
  const submissions = await Submission.find({ journey: { $in: journeys.map(journey => journey._id) } }).sort({ updatedAt: -1 }).populate('stage', 'number title').populate('recipient', 'name email');
  const mediaIds = [...new Set(submissions.flatMap(submission => submission.media))];
  const mediaAssets = await MediaAsset.find({ _id: { $in: mediaIds }, journey: { $in: journeys.map(journey => journey._id) } }).select('title description format resourceType secureUrl cloudinaryPublicId approvalStatus stage');
  const mediaById = new Map(mediaAssets.map(asset => [String(asset._id), asset]));
  const result = submissions.map(submission => ({ ...submission.toObject(), media: submission.media.map(id => mediaById.get(String(id))).filter(Boolean).map(mediaForResponse) }));
  res.json({ submissions: result });
});

app.get('/api/admin/participants', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.json({ participants: [] });
  const journeys = await Journey.find({ admin: req.user.id }).select('_id');
  const participants = await FamilyParticipant.find({ journey: { $in: journeys.map(journey => journey._id) } }).sort({ createdAt: -1 }).populate('stage', 'number title').populate('journey', 'title').populate('mediaAssets', 'title format resourceType secureUrl cloudinaryPublicId approvalStatus');
  res.json({ participants: participants.map(participant => {
    const result = participant.toObject();
    result.mediaAssets = (result.mediaAssets || []).map(mediaForResponse);
    return result;
  }) });
});

app.get('/api/admin/recipients', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.json({ recipients: [] });
  const journeys = await Journey.find({ admin: req.user.id }).select('_id title status').lean();
  const journeyById = new Map(journeys.map(journey => [String(journey._id), journey]));
  const sessions = await JourneySession.find({
    journey: { $in: journeys.map(journey => journey._id) },
    verifiedAt: { $exists: true },
    recipient: { $exists: true }
  }).sort({ verifiedAt: -1 }).select('journey recipient verifiedEmail verifiedAt device scanStatus').lean();
  const latestSessionByRecipient = new Map();
  for (const session of sessions) {
    const key = String(session.recipient);
    if (!latestSessionByRecipient.has(key)) latestSessionByRecipient.set(key, session);
  }
  const recipients = await User.find({ _id: { $in: [...latestSessionByRecipient.keys()] }, role: 'recipient' }).select('name email isActive createdAt').lean();
  res.json({
    recipients: recipients.map(user => {
      const session = latestSessionByRecipient.get(String(user._id));
      return { ...user, journey: journeyById.get(String(session.journey)), verifiedAt: session.verifiedAt };
    })
  });
});

app.get('/api/admin/media', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.json({ media: [] });
  const journeys = await Journey.find({ admin: req.user.id }).select('_id').lean();
  const media = await MediaAsset.find({ journey: { $in: journeys.map(journey => journey._id) } })
    .sort({ createdAt: -1 }).limit(200).populate('stage', 'number title');
  res.json({ media: media.map(mediaForResponse) });
});

app.get('/api/admin/media/:mediaId/download', auth('admin'), async (req, res) => {
  if (!/^[a-f\d]{24}$/i.test(req.params.mediaId)) return res.status(400).json({ message: 'Media ID is invalid' });
  const asset = await MediaAsset.findOne({ _id: req.params.mediaId, approvalStatus: 'approved' });
  if (!asset || !await Journey.exists({ _id: asset.journey, admin: req.user.id })) {
    return res.status(404).json({ message: 'Approved media asset not found' });
  }
  res.redirect(302, getAttachmentDeliveryUrl(asset));
});

app.patch('/api/admin/media/:mediaId/download', auth('admin'), async (req, res) => {
  if (typeof req.body?.allowed !== 'boolean') return res.status(400).json({ message: 'Download permission must be true or false' });
  if (!/^[a-f\d]{24}$/i.test(req.params.mediaId)) return res.status(400).json({ message: 'Media ID is invalid' });
  const asset = await MediaAsset.findById(req.params.mediaId);
  if (!asset) return res.status(404).json({ message: 'Media asset not found' });
  const journey = await Journey.findOne({ _id: asset.journey, admin: req.user.id }).select('_id');
  if (!journey) return res.status(404).json({ message: 'Media asset not found' });
  asset.downloadAllowed = req.body.allowed;
  await asset.save();
  res.json(mediaForResponse(asset));
});

app.post('/api/admin/participants/:participantId/review', auth('admin'), async (req, res) => {
  const { status, reason } = req.body || {};
  if (!['approved', 'rejected'].includes(status)) return res.status(400).json({ message: 'Review status is invalid' });
  if (status === 'rejected' && !reason?.trim()) return res.status(400).json({ message: 'A reason is required when rejecting a participant entry' });
  if (!process.env.MONGODB_URI) return res.json({ id: req.params.participantId, status, reason });
  const participant = await FamilyParticipant.findById(req.params.participantId);
  if (!participant) return res.status(404).json({ message: 'Participant entry not found' });
  const journey = await Journey.findOne({ _id: participant.journey, admin: req.user.id });
  if (!journey) return res.status(403).json({ message: 'Not authorized to review this participant' });
  participant.history.push({ status, reason, reviewer: req.user.id, mediaAssets: participant.mediaAssets, at: new Date() });
  participant.status = status;
  await participant.save();
  await MediaAsset.updateMany({ _id: { $in: participant.mediaAssets }, journey: journey._id }, { $set: { approvalStatus: status } });
  const recipientSession = await JourneySession.findOne({ journey: journey._id, verifiedAt: { $exists: true } }).select('recipient');
  if (recipientSession?.recipient) await createNotification({
    user: recipientSession.recipient,
    title: status === 'approved' ? 'A family memory was approved' : 'A family memory needs another try',
    message: status === 'approved' ? `${participant.name}'s memory was added to the journey.` : reason.trim(),
    type: 'participant_review',
    relatedRecordId: participant._id,
    relatedUser: recipientSession.recipient,
    journey: journey._id,
    stage: participant.stage,
    path: '/recipient',
    section: 'journey-progress',
    query: { journeyId: journey._id, recordId: participant._id, stageId: participant.stage, recipientId: recipientSession.recipient }
  });
  res.json(participant);
});

app.get('/api/admin/quiz-attempts', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.json({ attempts: [] });
  const journeys = await Journey.find({ admin: req.user.id }).select('_id');
  const journeyIds = journeys.map(journey => journey._id);
  const attempts = await QuizAttempt.find({ journey: { $in: journeyIds }, reviewStatus: 'pending' })
    .sort({ createdAt: -1 }).populate('stage', 'number title').populate('recipient', 'name email');
  if (req.query.recordId && validObjectId(req.query.recordId)
    && !attempts.some(attempt => String(attempt._id) === String(req.query.recordId))) {
    const targetAttempt = await QuizAttempt.findOne({ _id: req.query.recordId, journey: { $in: journeyIds } })
      .populate('stage', 'number title').populate('recipient', 'name email');
    if (targetAttempt) attempts.push(targetAttempt);
  }
  res.json({ attempts });
});

app.post('/api/admin/quiz-attempts/:attemptId/review', auth('admin'), async (req, res) => {
  const { status, reason } = req.body || {};
  if (!['approved', 'rejected'].includes(status)) return res.status(400).json({ message: 'Review status is invalid' });
  if (status === 'rejected' && !reason?.trim()) return res.status(400).json({ message: 'A reason is required when rejecting a quiz answer' });
  if (!process.env.MONGODB_URI) return res.json({ id: req.params.attemptId, status });
  const attempt = await QuizAttempt.findById(req.params.attemptId);
  if (!attempt) return res.status(404).json({ message: 'Quiz attempt not found' });
  const journey = await Journey.findOne({ _id: attempt.journey, admin: req.user.id });
  if (!journey) return res.status(403).json({ message: 'Not authorized to review this quiz' });
  attempt.reviewStatus = status;
  attempt.reviewReason = reason;
  attempt.reviewedBy = req.user.id;
  attempt.reviewedAt = new Date();
  attempt.passed = status === 'approved';
  await attempt.save();
  await createNotification({
    user: attempt.recipient,
    title: status === 'approved' ? 'Quiz answer approved' : 'Quiz answer needs another try',
    message: reason || 'Your short-answer quiz has been reviewed.',
    type: 'quiz_review',
    relatedRecordId: attempt._id,
    relatedUser: attempt.recipient,
    journey: attempt.journey,
    stage: attempt.stage,
    path: '/recipient',
    section: 'journey-progress',
    query: { journeyId: attempt.journey, recordId: attempt._id, stageId: attempt.stage, recipientId: attempt.recipient }
  });
  res.json({ id: attempt._id, status, passed: attempt.passed, reviewReason: attempt.reviewReason });
});

app.post('/api/admin/final-film', auth('admin'), async (req, res) => {
  const { journeyId, title = 'OUR BEAUTIFUL SECRET JOURNEY', openingMessage, endingMessage, timeline = [] } = req.body || {};
  if (!journeyId) return res.status(400).json({ message: 'Journey is required' });
  if (!Array.isArray(timeline) || !timeline.length || timeline.length > 100) return res.status(400).json({ message: 'Timeline must contain between 1 and 100 clips' });
  if (!process.env.MONGODB_URI) {
    return res.status(201).json({ title, openingMessage, endingMessage, timeline, exportStatus: 'manifest_ready' });
  }
  const journey = await Journey.findOne({ _id: journeyId, admin: req.user.id });
  if (!journey) return res.status(404).json({ message: 'Journey not found' });
  if (timeline.some(item => !item || !mongoose.isValidObjectId(item.mediaAsset))) {
    return res.status(400).json({ message: 'Every timeline clip must reference a valid media asset' });
  }
  const mediaIds = timeline.map(item => item.mediaAsset).filter(Boolean);
  if (new Set(mediaIds.map(String)).size !== mediaIds.length) return res.status(400).json({ message: 'A media clip can appear only once in the film timeline' });
  if (mediaIds.length !== timeline.length) return res.status(400).json({ message: 'Every timeline clip must reference approved media' });
  const approvedMedia = await MediaAsset.find({ _id: { $in: mediaIds }, journey: journey._id, approvalStatus: 'approved', purpose: { $ne: 'final-film' } }).select('_id');
  if (approvedMedia.length !== mediaIds.length) return res.status(400).json({ message: 'Only approved media from this journey can be added to the film' });
  const normalizedTimeline = timeline.map((item, order) => ({
    mediaAsset: item.mediaAsset,
    title: typeof item.title === 'string' ? item.title.trim().slice(0, 120) : `Memory ${order + 1}`,
    caption: typeof item.caption === 'string' ? item.caption.trim().slice(0, 500) : '',
    stageNumber: Number.isFinite(Number(item.stageNumber)) ? Number(item.stageNumber) : 0,
    transition: item.transition === 'cut' ? 'cut' : 'fade',
    durationSeconds: Number.isFinite(Number(item.durationSeconds)) ? Math.max(1, Math.min(120, Number(item.durationSeconds))) : 6,
    order
  }));
  const film = await FinalFilm.findOneAndUpdate(
    { journey: journey._id },
    {
      $set: {
        title: typeof title === 'string' ? title.trim().slice(0, 120) : 'OUR BEAUTIFUL SECRET JOURNEY',
        openingMessage: typeof openingMessage === 'string' ? openingMessage.trim().slice(0, 500) : 'Every journey begins with a single moment...',
        endingMessage: typeof endingMessage === 'string' ? endingMessage.trim().slice(0, 1000) : 'Distance could never stop me from making every moment special. These memories will always belong to us.',
        timeline: normalizedTimeline,
        exportStatus: 'manifest_ready'
      },
      $unset: { publishedAt: 1, renderedAsset: 1 }
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true, runValidators: true }
  );
  res.status(201).json(film);
});

app.post('/api/admin/final-film/:journeyId/publish', auth('admin'), async (req, res) => {
  if (!mongoose.isValidObjectId(req.body?.mediaAssetId)) return res.status(400).json({ message: 'Rendered video asset ID is invalid' });
  const journey = await Journey.findOne({ _id: req.params.journeyId, admin: req.user.id });
  if (!journey) return res.status(404).json({ message: 'Journey not found' });
  const film = await FinalFilm.findOne({ journey: journey._id });
  if (!film?.timeline?.length) return res.status(409).json({ message: 'Save a non-empty timeline before publishing the reveal' });
  const [totalStages, completedStages] = await Promise.all([
    Stage.countDocuments({ journey: journey._id }),
    Stage.countDocuments({ journey: journey._id, status: 'completed' })
  ]);
  if (!totalStages || completedStages !== totalStages) return res.status(409).json({ message: 'Complete every journey stage before publishing the final reveal' });
  const renderedMedia = await MediaAsset.findOne({
    _id: req.body?.mediaAssetId,
    journey: journey._id,
    owner: req.user.id,
    purpose: 'final-film',
    resourceType: 'video',
    approvalStatus: 'approved'
  });
  if (!renderedMedia?.durationSeconds) return res.status(400).json({ message: 'Upload a verified rendered video before publishing the reveal' });
  film.renderedAsset = { mediaAsset: renderedMedia._id, cloudinaryPublicId: renderedMedia.cloudinaryPublicId };
  film.exportStatus = 'completed';
  film.publishedAt = new Date();
  await film.save();
  const recipientSession = await JourneySession.findOne({ journey: journey._id, verifiedAt: { $exists: true } }).select('recipient');
  if (recipientSession?.recipient) {
    await createNotification({
      user: recipientSession.recipient,
      title: 'Your final reveal is ready',
      message: 'The creator has published your private final memory film.',
      type: 'final_reveal_ready',
      relatedRecordId: film._id,
      relatedUser: recipientSession.recipient,
      journey: journey._id,
      path: '/recipient/final-reveal',
      query: { journeyId: journey._id, recordId: film._id, recipientId: recipientSession.recipient }
    });
  }
  const safeFilm = film.toObject();
  delete safeFilm.renderedAsset.cloudinaryPublicId;
  res.json({ film: safeFilm, renderedMedia: mediaForResponse(renderedMedia) });
});

app.get('/api/admin/final-film/:journeyId', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.json({ film: null, approvedMedia: [] });
  const journey = await Journey.findOne({ _id: req.params.journeyId, admin: req.user.id });
  if (!journey) return res.status(404).json({ message: 'Journey not found' });
  const [film, mediaDocs] = await Promise.all([
    FinalFilm.findOne({ journey: journey._id }),
    MediaAsset.find({ journey: journey._id, approvalStatus: 'approved', purpose: { $ne: 'final-film' } }).sort({ createdAt: 1 }).select('title description format resourceType secureUrl cloudinaryPublicId stage purpose durationSeconds createdAt').populate('stage', 'number title')
  ]);
  const approvedMedia = mediaDocs.map(mediaForResponse);
  const renderedMedia = film?.renderedAsset?.mediaAsset
    ? await MediaAsset.findOne({ _id: film.renderedAsset.mediaAsset, journey: journey._id, purpose: 'final-film', resourceType: 'video', approvalStatus: 'approved' })
    : null;
  const safeFilm = film?.toObject() || null;
  if (safeFilm?.renderedAsset) delete safeFilm.renderedAsset.cloudinaryPublicId;
  res.json({ film: safeFilm, renderedMedia: renderedMedia ? mediaForResponse(renderedMedia) : null, approvedMedia });
});

app.get('/api/recipient/final-film', auth('recipient'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(404).json({ message: 'The final reveal is not ready yet' });
  const session = await getRecipientJourneySession(req.user.id);
  if (!session) return res.status(404).json({ message: 'No verified journey is associated with this recipient account' });
  const [total, completed, film, journey, giftHunt] = await Promise.all([
    Stage.countDocuments({ journey: session.journey }),
    Stage.countDocuments({ journey: session.journey, status: 'completed' }),
    FinalFilm.findOne({ journey: session.journey }).populate('timeline.mediaAsset'),
    Journey.findById(session.journey).select('admin'),
    GiftHunt.findOne({ journey: session.journey }).select('status finalReveal.target')
  ]);
  if (!total || completed !== total || !film?.publishedAt || !film.renderedAsset?.mediaAsset || !journey) {
    return res.status(403).json({ message: 'The final reveal is still locked' });
  }
  if (giftHunt?.finalReveal?.target === 'final-film' && giftHunt.status !== 'completed') {
    return res.status(403).json({ message: 'The final reveal is still locked' });
  }
  const renderedMedia = await MediaAsset.findOne({
    _id: film.renderedAsset.mediaAsset,
    journey: session.journey,
    owner: journey.admin,
    purpose: 'final-film',
    resourceType: 'video',
    approvalStatus: 'approved'
  });
  if (!renderedMedia) return res.status(404).json({ message: 'The published final video is unavailable' });
  await ensurePrivateMediaFormats([renderedMedia]);
  const safeFilm = film.toObject();
  safeFilm.renderedAsset = {
    secureUrl: mediaForResponse(renderedMedia).secureUrl,
    durationSeconds: renderedMedia.durationSeconds,
    title: renderedMedia.title
  };
  safeFilm.timeline = await Promise.all(safeFilm.timeline.map(async item => {
    if (!item.mediaAsset) return item;
    const asset = await MediaAsset.findOne({ _id: item.mediaAsset._id || item.mediaAsset, journey: session.journey, approvalStatus: 'approved' });
    if (asset) await ensurePrivateMediaFormats([asset]);
    return { ...item, mediaAsset: asset ? mediaForResponse(asset) : null };
  }));
  res.json({ film: safeFilm });
});
app.post('/api/admin/submissions/:id/review', auth('admin'), async (req, res) => {
  const { status, reason } = req.body || {};
  if (!['approved', 'rejected'].includes(status)) return res.status(400).json({ message: 'Status must be approved or rejected' });
  if (status === 'rejected' && !reason?.trim()) return res.status(400).json({ message: 'A rejection reason is required' });
  if (!process.env.MONGODB_URI) return res.json({ id: req.params.id, status, reason });
  const submission = await Submission.findById(req.params.id);
  if (!submission) return res.status(404).json({ message: 'Submission not found' });
  if (!['submitted', 'pending_review'].includes(submission.status)) return res.status(409).json({ message: 'Only a submission awaiting review can be reviewed' });
  const journey = await Journey.findOne({ _id: submission.journey, admin: req.user.id });
  if (!journey) return res.status(403).json({ message: 'Not authorized to review this submission' });
  if (status === 'approved') {
    await approveSubmissionAndUnlock(submission, req.user.id, reason);
  } else {
    submission.status = 'rejected';
    submission.history.push({ status, reason, reviewer: req.user.id, at: new Date() });
    await MediaAsset.updateMany({ _id: { $in: submission.media }, stage: submission.stage }, { $set: { approvalStatus: 'rejected' } });
    await submission.save();
  }
  await createNotification({
    user: submission.recipient,
    title: status === 'approved' ? 'A moment was approved' : 'Your submission needs another try',
    message: status === 'approved' ? 'Your approved moment is now part of the private gallery.' : reason,
    type: 'submission_review',
    relatedRecordId: submission._id,
    relatedUser: submission.recipient,
    journey: submission.journey,
    stage: submission.stage,
    path: '/recipient',
    section: 'journey-progress',
    query: { journeyId: submission.journey, recordId: submission._id, stageId: submission.stage, recipientId: submission.recipient }
  });
  res.json(submission);
});

app.post('/api/admin/stages/reorder', auth('admin'), async (req, res) => {
  const { journeyId, stageIds } = req.body || {};
  if (!Array.isArray(stageIds) || !journeyId) return res.status(400).json({ message: 'Journey and ordered stage IDs are required' });
  const journey = await Journey.findOne({ _id: journeyId, admin: req.user.id });
  if (!journey) return res.status(404).json({ message: 'Journey not found' });
  const currentStages = await Stage.find({ journey: journey._id }).select('_id');
  const requested = new Set(stageIds.map(String));
  if (requested.size !== stageIds.length || requested.size !== currentStages.length || currentStages.some(stage => !requested.has(String(stage._id)))) {
    return res.status(400).json({ message: 'Provide each stage ID exactly once to reorder all chapters' });
  }
  await Promise.all(stageIds.map((stageId, index) => Stage.updateOne({ _id: stageId, journey: journey._id }, { $set: { number: index + 1 } })));
  res.json({ reordered: stageIds.length });
});

async function cancelQrInvitation(req, res, legacy = false) {
  if (!process.env.MONGODB_URI) return res.json({ cancelled: true, ...(legacy ? { revoked: true } : {}) });
  if (!validObjectId(req.params.id)) return res.status(400).json({ message: 'Invitation ID is invalid' });
  const invitation = await QRInvitation.findById(req.params.id);
  if (!invitation) return res.status(404).json({ message: 'Invitation not found' });
  const journey = await Journey.findOne({ _id: invitation.journey, admin: req.user.id });
  if (!journey) return res.status(403).json({ message: 'Not authorized to cancel this invitation' });
  const state = getInvitationStatus(invitation);
  if (state === 'used') return res.status(409).json({ message: 'This invitation has already been scanned and claimed.' });
  if (state === 'cancelled') return res.json({ cancelled: true, ...(legacy ? { revoked: true } : {}), status: 'cancelled' });
  invitation.status = 'cancelled';
  invitation.revokedAt = invitation.revokedAt || new Date();
  await invitation.save();
  res.json({ cancelled: true, ...(legacy ? { revoked: true } : {}), status: 'cancelled' });
}

app.patch('/api/admin/invitations/:id/cancel', auth('admin'), (req, res) => cancelQrInvitation(req, res));
app.post('/api/admin/qr/:id/revoke', auth('admin'), (req, res) => cancelQrInvitation(req, res, true));

app.post('/api/admin/invitations/:id/verification-code/reset', auth('admin'), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.status(503).json({ message: 'Invitation management requires MongoDB' });
  if (!validObjectId(req.params.id)) return res.status(400).json({ message: 'Invitation ID is invalid' });
  const invitation = await QRInvitation.findById(req.params.id);
  if (!invitation) return res.status(404).json({ message: 'Invitation not found' });
  const journey = await Journey.findOne({ _id: invitation.journey, admin: req.user.id });
  if (!journey) return res.status(403).json({ message: 'Not authorized to reset this invitation code' });
  if (getInvitationStatus(invitation) !== 'active') {
    return res.status(409).json({ message: 'Only an active invitation can have its private code reset' });
  }

  const verificationCode = crypto.randomBytes(24).toString('base64url');
  invitation.verificationCodeHash = crypto.createHash('sha256').update(verificationCode).digest('hex');
  await invitation.save();
  res.set('Cache-Control', 'no-store');
  return res.json({ invitationId: invitation._id, verificationCode });
});

app.get('/api/admin/journeys/:journeyId/export', auth('admin'), async (req, res) => {
  const journey = await Journey.findOne({ _id: req.params.journeyId, admin: req.user.id }).lean();
  if (!journey) return res.status(404).json({ message: 'Journey not found' });
  const [stages, invitations, submissions, participants, quizzes, letters, media] = await Promise.all([
    Stage.find({ journey: journey._id }).select('-quiz.questions.answer').sort({ number: 1 }).lean(),
    QRInvitation.find({ journey: journey._id }).select('-tokenHash -verificationCodeHash').lean(),
    Submission.find({ journey: journey._id }).populate('stage', 'number title').populate('recipient', 'name email').lean(),
    FamilyParticipant.find({ journey: journey._id }).populate('stage', 'number title').lean(),
    QuizAttempt.find({ journey: journey._id }).populate('stage', 'number title').populate('recipient', 'name email').lean(),
    LetterProgress.find({ journey: journey._id }).populate('stage', 'number title').populate('recipient', 'name email').lean(),
    MediaAsset.find({ journey: journey._id }).select('-secureUrl -cloudinaryPublicId').lean()
  ]);
  res.json({ exportedAt: new Date().toISOString(), journey, stages, invitations, submissions, participants, quizAttempts: quizzes, letterProgress: letters, media });
});

app.get('/api/notifications', auth(), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.json({ notifications: [], unreadCount: 0 });
  const [notifications, unreadCount] = await Promise.all([
    Notification.find({ user: req.user.id }).sort({ createdAt: -1 }).limit(50),
    Notification.countDocuments({ user: req.user.id, read: { $ne: true } })
  ]);
  res.json({ notifications, unreadCount });
});

app.post('/api/notifications/:id/read', auth(), async (req, res) => {
  if (!process.env.MONGODB_URI) return res.json({ read: true });
  if (!validObjectId(req.params.id)) return res.status(400).json({ message: 'Notification ID is invalid' });
  const notification = await Notification.findOneAndUpdate({ _id: req.params.id, user: req.user.id }, { $set: { read: true } }, { returnDocument: 'after' });
  if (!notification) return res.status(404).json({ message: 'Notification not found' });
  res.json(notification);
});

app.use((err, req, res, next) => {
  if (req.method === 'POST' && req.path === '/api/auth/forgot-password') {
    console.error('Password reset request queue unavailable', err.code || 'DATABASE_ERROR');
    return res.status(503).json({
      message: 'Password reset request received. Check your email if an account exists and delivery is available.'
    });
  }
  if (err.code === 'PRIVATE_MEDIA_CONFIGURATION') {
    return res.status(503).json({ message: 'Private media is unavailable. Configure Cloudinary credentials and a valid PRIVATE_MEDIA_URL_TTL_SECONDS value.' });
  }
  if (err.code === 'PRIVATE_MEDIA_FORMAT') {
    return res.status(503).json({ message: 'This private media could not be confirmed in Cloudinary. Please ask the creator to reconfirm or re-upload it.' });
  }
  if (err.code === 'PRIVATE_MEDIA_RECONFIRMATION_FAILED') {
    return res.status(503).json({ message: 'Cloudinary could not verify this private media. Retry is safe; if the error persists, ask the creator to check Cloudinary settings. The file was not changed.' });
  }
  if (err.code === 'PRIVATE_MEDIA_METADATA_SAVE') {
    return res.status(503).json({ message: 'Cloudinary confirmed the media, but its format could not be saved. Please try again; the file was not changed.' });
  }
  const status = err.status || 500;
  if (status >= 500) {
    const errorName = err.name || 'Error';
    const isMongoError = /^(Mongoose|Mongo)/.test(errorName);
    const safeMessage = isMongoError
      ? String(err.message || '').replace(/mongodb(?:\+srv)?:\/\/[^\s'"]+/gi, '[REDACTED_MONGODB_URI]')
      : '';
    console.error('API error:', errorName, err.code || 'no-code', safeMessage);
  }
  if (res.headersSent) return next(err);
  return res.status(status).json({ message: status >= 500 ? 'Unexpected server error' : err.message || 'Request failed' });
});

app.locals.stageForResponse = stageForResponse;
app.locals.validateStageConfig = validateStageConfig;
app.locals.chapterBlockRequiresResponse = chapterBlockRequiresResponse;
app.locals.chapterBlocksForStage = chapterBlocksForStage;
app.locals.isCorrectChapterQuizAnswer = isCorrectChapterQuizAnswer;
module.exports = app;
