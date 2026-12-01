const mongoose = require('mongoose');
const { Schema } = mongoose;

const userSchema = new Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true, lowercase: true },
  passwordHash: { type: String, required: true },
  role: { type: String, enum: ['admin', 'recipient'], required: true },
  isActive: { type: Boolean, default: true },
  authVersion: { type: Number, default: 0, select: false },
  passwordResetTokenHash: { type: String, select: false },
  passwordResetExpiresAt: { type: Date, select: false },
  passwordResetRequestedAt: { type: Date, select: false }
}, { timestamps: true });
userSchema.index({ role: 1 }, { unique: true, partialFilterExpression: { role: 'admin' } });
userSchema.index({ passwordResetTokenHash: 1 }, { unique: true, sparse: true });

const experienceBlockSchema = new Schema({
  id: { type: String, required: true },
  type: {
    type: String,
    enum: [
      'welcome_screen', 'cinematic_intro', 'romantic_letter', 'story_timeline',
      'photo_gallery', 'video_message', 'memory_cards', 'interactive_quiz',
      'question_answer', 'family_messages', 'family_photo_upload',
      'personal_video_upload', 'secret_message', 'countdown', 'puzzle_challenge',
      'gift_reveal', 'hidden_clue', 'interactive_map', 'audio_message',
      'special_animation', 'chapter_rating', 'completion_screen',
      'letter', 'quiz', 'memory', 'image_gallery', 'video_reveal',
      'riddle', 'personal_wish', 'family_message', 'timeline',
      'hidden_envelope', 'surprise_reveal', 'content', 'celebration'
    ],
    required: true
  },
  title: String,
  body: String,
  enabled: Boolean,
  optional: Boolean,
  required: Boolean,
  config: Schema.Types.Mixed,
  ratingSettings: Schema.Types.Mixed
}, { _id: false });

const stageExperienceSchema = new Schema({
  theme: { type: String, enum: ['midnight', 'ivory', 'rose', 'lavender'] },
  accentColor: { type: String, match: /^#[0-9a-f]{6}$/i },
  typography: { type: String, enum: ['serif', 'sans', 'handwritten'] },
  transition: { type: String, enum: ['fade', 'dissolve', 'none'] },
  openingText: String,
  estimatedMinutes: { type: Number, min: 0 },
  blocks: [experienceBlockSchema]
}, { _id: false });

const stageMemorySchema = new Schema({
  recipientInstructions: String,
  participantInstructions: String,
  categories: [{ _id: false, name: { type: String, required: true }, description: String }],
  minimumPhotos: { type: Number, min: 0 },
  minimumVideos: { type: Number, min: 0 },
  maximumParticipants: { type: Number, min: 0 },
  captionsRequired: Boolean,
  descriptionsRequired: Boolean,
  approvalRequired: Boolean,
  deadline: Date
}, { _id: false });

const completionRulesSchema = new Schema({
  requireLetterRead: Boolean,
  requireQuizPassed: Boolean,
  requiredUploads: { type: Number, min: 0, max: 20 },
  minimumApprovedParticipants: { type: Number, min: 0 },
  requireCreatorApproval: Boolean,
  requiredBlockIds: [{ type: String }],
  ratingRequired: Boolean,
  ratingPrompt: String,
  ratingSettings: Schema.Types.Mixed
}, { _id: false });

const letterSchema = new Schema({
  heading: String,
  paragraphs: [String],
  image: String,
  imageMedia: { type: Schema.Types.ObjectId, ref: 'MediaAsset' },
  greeting: String,
  highlights: [String],
  quotations: [{ _id: false, text: { type: String, required: true }, attribution: String }],
  signature: String,
  closing: String,
  handwritten: { type: Boolean, default: false },
  envelope: Schema.Types.Mixed,
  minimumReadingSeconds: { type: Number, min: 0 },
  requiredReadingSeconds: { type: Number, default: 20, min: 0 }
}, { _id: false });

const quizQuestionSchema = new Schema({
  prompt: String,
  type: { type: String, match: /^[a-z][a-z0-9_]{0,59}$/i },
  options: [String],
  answer: Schema.Types.Mixed,
  acceptedAnswers: [Schema.Types.Mixed],
  marks: { type: Number, default: 1 },
  hint: String,
  title: String,
  description: String,
  explanation: String,
  difficulty: { type: String, enum: ['easy', 'medium', 'hard'] },
  timeLimit: { type: Number, min: 0 },
  feedback: String,
  correctMessage: String,
  incorrectMessage: String,
  gradingMode: { type: String, enum: ['automatic', 'manual'] },
  requiresManualReview: Boolean
});

const quizSchema = new Schema({
  questions: [quizQuestionSchema],
  passingMarks: Number,
  maxAttempts: { type: Number, default: 3 },
  settings: {
    enableHints: Boolean,
    shuffleQuestions: Boolean,
    completionMessage: String
  }
}, { _id: false });

const stageSchema = new Schema({
  journey: { type: Schema.Types.ObjectId, ref: 'Journey', required: true },
  number: { type: Number, required: true },
  title: { type: String, required: true },
  type: { type: String, enum: ['story', 'quiz', 'memory', 'mixed'], default: 'mixed' },
  subtitle: String,
  description: String,
  instructions: { type: String, maxlength: 5000 },
  completionMessage: { type: String, maxlength: 2000 },
  coverImage: String,
  instructionVideo: String,
  coverMedia: { type: Schema.Types.ObjectId, ref: 'MediaAsset' },
  flyerMedia: { type: Schema.Types.ObjectId, ref: 'MediaAsset' },
  instructionMedia: { type: Schema.Types.ObjectId, ref: 'MediaAsset' },
  letter: letterSchema,
  quiz: quizSchema,
  experience: stageExperienceSchema,
  memory: stageMemorySchema,
  completionRules: completionRulesSchema,
  requiredUploads: { type: Number, min: 0, max: 20, default: 0 },
  participantRequirement: { type: Number, min: 0, max: 20, default: 0 },
  unlockRequirements: {
    letterRead: { type: Boolean, default: false },
    quizPassed: { type: Boolean, default: false }
  },
  status: { type: String, enum: ['draft', 'active', 'locked', 'completed'], default: 'locked' }
}, { timestamps: true });

const stageTemplateSchema = new Schema({
  owner: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  type: { type: String, enum: ['story', 'quiz', 'memory', 'mixed'], required: true },
  experience: stageExperienceSchema,
  letter: letterSchema,
  quiz: quizSchema,
  memory: stageMemorySchema,
  completionRules: completionRulesSchema,
  archived: { type: Boolean, default: false },
  archivedAt: Date
}, { timestamps: true });

const journeySchema = new Schema({
  title: { type: String, required: true },
  slug: { type: String, trim: true, lowercase: true },
  subtitle: String,
  description: String,
  coverImage: String,
  coverMedia: { type: Schema.Types.ObjectId, ref: 'MediaAsset' },
  theme: { type: Schema.Types.Mixed, default: {} },
  publicationStatus: { type: String, enum: ['draft', 'published', 'unpublished', 'archived'], default: 'draft' },
  recipientAssignments: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  journeyOrder: { type: Number, default: 0 },
  recipientName: { type: String, required: true },
  recipientEmail: String,
  admin: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  status: { type: String, enum: ['draft', 'active', 'paused', 'completed', 'unpublished', 'archived'], default: 'draft' },
  startDate: Date,
  completionDate: Date,
  publishedAt: Date,
  completionExperience: { type: Schema.Types.Mixed, default: {} },
  contentVersion: { type: Number, default: 1 },
  settings: {
    welcomeVideo: String,
    welcomeMedia: { type: Schema.Types.ObjectId, ref: 'MediaAsset' },
    minimumParticipants: { type: Number, default: 4 },
    estimatedMinutes: { type: Number, min: 0, default: 0 }
  }
}, { timestamps: true });
journeySchema.index({ admin: 1, journeyOrder: 1, createdAt: -1 });
journeySchema.index({ publicationStatus: 1, status: 1 });

const journeyProgressSchema = new Schema({
  journey: { type: Schema.Types.ObjectId, ref: 'Journey', required: true },
  recipient: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  status: { type: String, enum: ['not_started', 'in_progress', 'completed'], default: 'not_started', required: true },
  currentChapterId: { type: Schema.Types.ObjectId, ref: 'Stage' },
  currentBlockId: String,
  completedChapterIds: [{ type: Schema.Types.ObjectId, ref: 'Stage' }],
  progressPercentage: { type: Number, min: 0, max: 100, default: 0 },
  startedAt: Date,
  lastVisitedAt: Date,
  completedAt: Date,
  averageRating: { type: Number, min: 0, max: 5, default: 0 },
  revisitMode: { type: Boolean, default: false }
}, { timestamps: true });
journeyProgressSchema.index({ journey: 1, recipient: 1 }, { unique: true });

const chapterProgressSchema = new Schema({
  journey: { type: Schema.Types.ObjectId, ref: 'Journey', required: true },
  chapter: { type: Schema.Types.ObjectId, ref: 'Stage', required: true },
  recipient: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  status: { type: String, enum: ['locked', 'available', 'in_progress', 'completed'], default: 'available', required: true },
  currentBlockId: String,
  completedBlockIds: [String],
  answers: Schema.Types.Mixed,
  draftResponses: Schema.Types.Mixed,
  uploadReferences: [{ type: Schema.Types.Mixed }],
  uploadRefs: { type: Schema.Types.Mixed, default: {} },
  lastSavedAt: Date,
  approvalStatus: { type: String, enum: ['not_required', 'pending', 'approved', 'rejected'], default: 'not_required' },
  rating: { type: Number, min: 1, max: 5 },
  feedback: { type: String, maxlength: 2000 },
  favoritePart: { type: String, maxlength: 200 },
  emoji: { type: String, maxlength: 40 },
  ratedAt: Date,
  startedAt: Date,
  completedAt: Date
}, { timestamps: true });
chapterProgressSchema.index({ journey: 1, chapter: 1, recipient: 1 }, { unique: true });

const qrSchema = new Schema({
  journey: { type: Schema.Types.ObjectId, ref: 'Journey', required: true },
  level: { type: String, enum: ['journey', 'chapter'], default: 'journey' },
  chapterId: { type: Schema.Types.ObjectId, ref: 'Stage', default: null },
  bypassSequentialUnlock: { type: Boolean, default: false },
  label: { type: String, trim: true, maxlength: 100 },
  status: { type: String, enum: ['active', 'cancelled', 'used', 'expired', 'revoked'], default: 'active' },
  tokenHash: { type: String, required: true, unique: true },
  tokenCiphertext: { type: String, select: false },
  verificationCodeHash: { type: String, required: true },
  expiresAt: Date,
  maxScans: { type: Number, min: 1, default: null },
  revokedAt: Date,
  usedAt: Date,
  verifiedRecipient: { type: Schema.Types.ObjectId, ref: 'User' },
  scans: [{ at: Date, device: String }]
}, { timestamps: true });
qrSchema.index({ journey: 1, status: 1, level: 1 });

const chapterUnlockExceptionSchema = new Schema({
  recipientId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  journeyId: { type: Schema.Types.ObjectId, ref: 'Journey', required: true, index: true },
  chapterId: { type: Schema.Types.ObjectId, ref: 'Stage', required: true, index: true },
  invitationId: { type: Schema.Types.ObjectId, ref: 'QRInvitation', required: true },
  reason: { type: String, enum: ['special_qr'], default: 'special_qr', required: true },
  unlockedAt: { type: Date, default: Date.now, required: true },
  expiresAt: { type: Date, required: true },
  usedAt: Date
}, { timestamps: true });
chapterUnlockExceptionSchema.index(
  { recipientId: 1, journeyId: 1, chapterId: 1, invitationId: 1 },
  { unique: true }
);
chapterUnlockExceptionSchema.index({ journeyId: 1, unlockedAt: -1 });

const submissionSchema = new Schema({
  journey: { type: Schema.Types.ObjectId, ref: 'Journey', required: true },
  stage: { type: Schema.Types.ObjectId, ref: 'Stage', required: true },
  recipient: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  status: { type: String, enum: ['draft', 'submitted', 'pending_review', 'approved', 'rejected', 'resubmission_required'], default: 'draft' },
  media: [{ type: String }],
  mediaMetadata: [{
    _id: false,
    mediaId: { type: String, required: true },
    caption: { type: String, trim: true, maxlength: 1000 },
    description: { type: String, trim: true, maxlength: 2000 }
  }],
  history: [{ status: String, reason: String, reviewer: Schema.Types.ObjectId, at: { type: Date, default: Date.now } }]
}, { timestamps: true });

const notificationDestinationSchema = new Schema({
  path: { type: String, enum: ['/admin', '/recipient', '/recipient/final-reveal'], required: true },
  section: { type: String, trim: true, maxlength: 80 },
  query: {
    journeyId: { type: String, trim: true, maxlength: 80 },
    recordId: { type: String, trim: true, maxlength: 80 },
    stageId: { type: String, trim: true, maxlength: 80 },
    recipientId: { type: String, trim: true, maxlength: 80 },
    invitationId: { type: String, trim: true, maxlength: 80 },
    giftId: { type: String, trim: true, maxlength: 80 },
    messageId: { type: String, trim: true, maxlength: 80 }
  }
}, { _id: false });

const notificationSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  title: { type: String, required: true },
  message: String,
  type: { type: String, trim: true, maxlength: 80 },
  relatedRecordId: { type: Schema.Types.ObjectId },
  relatedUser: { type: Schema.Types.ObjectId, ref: 'User' },
  journey: { type: Schema.Types.ObjectId, ref: 'Journey' },
  stage: { type: Schema.Types.ObjectId, ref: 'Stage' },
  destination: notificationDestinationSchema,
  link: String,
  read: { type: Boolean, default: false }
}, { timestamps: true });

const helpConversationSchema = new Schema({
  journey: { type: Schema.Types.ObjectId, ref: 'Journey', required: true },
  recipient: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  status: { type: String, enum: ['open', 'resolved'], default: 'open', required: true },
  resolvedAt: Date,
  resolvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  messages: [{
    senderRole: { type: String, enum: ['admin', 'recipient'], required: true },
    sender: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    body: { type: String, trim: true, required: true, maxlength: 2000 },
    stage: { type: Schema.Types.ObjectId, ref: 'Stage' },
    attachment: { type: Schema.Types.ObjectId, ref: 'MediaAsset' },
    createdAt: { type: Date, default: Date.now }
  }]
}, { timestamps: true });
helpConversationSchema.index({ journey: 1, recipient: 1 }, { unique: true });

const letterProgressSchema = new Schema({
  journey: { type: Schema.Types.ObjectId, ref: 'Journey', required: true },
  stage: { type: Schema.Types.ObjectId, ref: 'Stage', required: true },
  recipient: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  scrollProgress: { type: Number, min: 0, max: 100, default: 0 },
  secondsSpent: { type: Number, min: 0, default: 0 },
  openedAt: Date,
  lastProgressAt: Date,
  markedRead: { type: Boolean, default: false },
  markedReadAt: Date
}, { timestamps: true });

const quizAttemptSchema = new Schema({
  journey: { type: Schema.Types.ObjectId, ref: 'Journey', required: true },
  stage: { type: Schema.Types.ObjectId, ref: 'Stage', required: true },
  recipient: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  answers: [{ questionId: String, answer: Schema.Types.Mixed }],
  earnedMarks: { type: Number, default: 0 },
  totalMarks: { type: Number, default: 0 },
  attemptNumber: { type: Number, default: 1 },
  passed: { type: Boolean, default: false },
  reviewStatus: { type: String, enum: ['not_required', 'pending', 'approved', 'rejected'], default: 'not_required' },
  reviewReason: String,
  reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  reviewedAt: Date
}, { timestamps: true });

const participantSchema = new Schema({
  journey: { type: Schema.Types.ObjectId, ref: 'Journey', required: true },
  stage: { type: Schema.Types.ObjectId, ref: 'Stage', required: true },
  name: { type: String, required: true, trim: true },
  nickname: String,
  normalizedName: { type: String, required: true },
  personalMessage: String,
  consentConfirmed: { type: Boolean, required: true },
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
  mediaAssets: [{ type: Schema.Types.ObjectId, ref: 'MediaAsset' }],
  history: [{ status: String, reason: String, reviewer: { type: Schema.Types.ObjectId, ref: 'User' }, mediaAssets: [{ type: Schema.Types.ObjectId, ref: 'MediaAsset' }], at: { type: Date, default: Date.now } }]
}, { timestamps: true });
participantSchema.index({ journey: 1, stage: 1, normalizedName: 1 }, { unique: true });

const mediaAssetSchema = new Schema({
  journey: { type: Schema.Types.ObjectId, ref: 'Journey', required: true },
  stage: { type: Schema.Types.ObjectId, ref: 'Stage' },
  giftItem: { type: Schema.Types.ObjectId },
  giftNote: { type: Schema.Types.ObjectId },
  owner: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  cloudinaryPublicId: { type: String, required: true },
  format: { type: String, match: /^[a-z0-9]{2,8}$/i },
  resourceType: { type: String, enum: ['image', 'video'], required: true },
  durationSeconds: { type: Number, min: 0 },
  purpose: { type: String, enum: ['memory', 'instruction', 'letter', 'cover', 'flyer', 'welcome', 'final-film', 'gift-preview', 'gift-note', 'gift-proof', 'help-attachment'], default: 'memory' },
  secureUrl: String,
  title: String,
  description: String,
  tags: [String],
  downloadAllowed: { type: Boolean, default: false },
  approvalStatus: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' }
}, { timestamps: true });

const finalFilmSchema = new Schema({
  journey: { type: Schema.Types.ObjectId, ref: 'Journey', required: true, unique: true },
  title: { type: String, default: 'OUR BEAUTIFUL SECRET JOURNEY' },
  endingMessage: { type: String, default: 'Some moments are too beautiful to remain just memories. This journey will always be a part of my heart.' },
  timeline: [{ mediaAsset: { type: Schema.Types.ObjectId, ref: 'MediaAsset' }, title: String, caption: String, stageNumber: Number, transition: String, durationSeconds: { type: Number, min: 1, max: 120 }, order: Number }],
  renderedAsset: {
    mediaAsset: { type: Schema.Types.ObjectId, ref: 'MediaAsset' },
    cloudinaryPublicId: String
  },
  publishedAt: Date,
  exportStatus: { type: String, enum: ['draft', 'manifest_ready', 'rendering', 'completed', 'fallback'], default: 'draft' }
}, { timestamps: true });

const journeySessionSchema = new Schema({
  journey: { type: Schema.Types.ObjectId, ref: 'Journey', required: true },
  qrInvitation: { type: Schema.Types.ObjectId, ref: 'QRInvitation' },
  recipient: { type: Schema.Types.ObjectId, ref: 'User' },
  verifiedEmail: { type: String, lowercase: true },
  verifiedAt: Date,
  device: String,
  scanStatus: { type: String, enum: ['scanned', 'verified'], default: 'scanned' },
  welcomeVideoProgressSeconds: { type: Number, min: 0, default: 0 },
  welcomeVideoWatchedSeconds: { type: Number, min: 0, default: 0 },
  welcomeVideoDurationSeconds: { type: Number, min: 0, default: 0 },
  welcomeVideoLastUpdateAt: Date,
  welcomeVideoCompletedAt: Date
}, { timestamps: true });

const giftNoteSchema = new Schema({
  heading: { type: String, trim: true, maxlength: 120, default: '' },
  message: { type: String, trim: true, maxlength: 2000, default: '' },
  signature: { type: String, trim: true, maxlength: 120, default: '' },
  handwrittenMedia: { type: Schema.Types.ObjectId, ref: 'MediaAsset' },
  order: { type: Number, min: 0, default: 0 },
  revealCondition: { type: String, enum: ['on_unlock', 'on_discovery'], default: 'on_unlock' }
}, { _id: true });

const giftItemSchema = new Schema({
  number: { type: Number, min: 1, required: true },
  name: { type: String, trim: true, required: true, maxlength: 120 },
  privateLocation: { type: String, trim: true, maxlength: 500, default: '' },
  clue: { type: String, trim: true, maxlength: 1200, default: '' },
  hint: { type: String, trim: true, maxlength: 500, default: '' },
  nextClue: { type: String, trim: true, maxlength: 1200, default: '' },
  previewMedia: { type: Schema.Types.ObjectId, ref: 'MediaAsset' },
  photoProofRequired: { type: Boolean, default: false },
  ownerApprovalRequired: { type: Boolean, default: true },
  unlockMode: { type: String, enum: ['automatic', 'manual'], default: 'automatic' },
  manuallyUnlockedAt: Date,
  manuallyUnlockedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  active: { type: Boolean, default: true },
  notes: { type: [giftNoteSchema], default: [] }
}, { _id: true });

const giftHuntSchema = new Schema({
  journey: { type: Schema.Types.ObjectId, ref: 'Journey', required: true, unique: true },
  admin: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  title: { type: String, trim: true, maxlength: 120, default: 'THE SECRET GIFT MAP' },
  status: { type: String, enum: ['draft', 'published', 'paused', 'completed'], default: 'draft' },
  gifts: { type: [giftItemSchema], default: [] },
  finalMessage: { type: String, trim: true, maxlength: 2000, default: '' },
  finalReveal: {
    title: { type: String, trim: true, maxlength: 120, default: 'Your final surprise' },
    message: { type: String, trim: true, maxlength: 1000, default: '' },
    target: { type: String, enum: ['message', 'final-film'], default: 'message' }
  }
}, { timestamps: true });

const giftDiscoverySchema = new Schema({
  hunt: { type: Schema.Types.ObjectId, ref: 'GiftHunt', required: true },
  journey: { type: Schema.Types.ObjectId, ref: 'Journey', required: true },
  giftId: { type: Schema.Types.ObjectId, required: true },
  recipient: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  status: { type: String, enum: ['pending_review', 'discovered', 'rejected'], required: true },
  proofMedia: { type: Schema.Types.ObjectId, ref: 'MediaAsset' },
  confirmedAt: { type: Date, required: true },
  reviewedAt: Date,
  reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  reviewMessage: { type: String, trim: true, maxlength: 500, default: '' },
  history: [{
    status: { type: String, enum: ['pending_review', 'discovered', 'rejected'], required: true },
    message: { type: String, trim: true, maxlength: 500, default: '' },
    actor: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    at: { type: Date, default: Date.now }
  }]
}, { timestamps: true });
giftDiscoverySchema.index({ hunt: 1, giftId: 1, recipient: 1 }, { unique: true });
giftDiscoverySchema.index({ journey: 1, status: 1, updatedAt: -1 });

const passwordResetMailJobSchema = new Schema({
  email: { type: String, required: true, lowercase: true, select: false },
  emailHash: { type: String, required: true, unique: true, select: false },
  status: { type: String, enum: ['queued', 'processing', 'sent', 'suppressed', 'failed'], default: 'queued', required: true },
  requestedAt: { type: Date, required: true },
  nextAttemptAt: { type: Date, required: true },
  processingStartedAt: Date,
  processedAt: Date,
  attempts: { type: Number, min: 0, default: 0 },
  lastErrorCode: { type: String, maxlength: 80 },
  expiresAt: Date
}, { timestamps: true });
passwordResetMailJobSchema.index({ status: 1, nextAttemptAt: 1 });
passwordResetMailJobSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, sparse: true });

module.exports = {
  User: mongoose.models.User || mongoose.model('User', userSchema),
  Journey: mongoose.models.Journey || mongoose.model('Journey', journeySchema),
  JourneyProgress: mongoose.models.JourneyProgress || mongoose.model('JourneyProgress', journeyProgressSchema),
  ChapterProgress: mongoose.models.ChapterProgress || mongoose.model('ChapterProgress', chapterProgressSchema),
  Stage: mongoose.models.Stage || mongoose.model('Stage', stageSchema),
  StageTemplate: mongoose.models.StageTemplate || mongoose.model('StageTemplate', stageTemplateSchema),
  QRInvitation: mongoose.models.QRInvitation || mongoose.model('QRInvitation', qrSchema),
  ChapterUnlockException: mongoose.models.ChapterUnlockException || mongoose.model('ChapterUnlockException', chapterUnlockExceptionSchema),
  Submission: mongoose.models.Submission || mongoose.model('Submission', submissionSchema),
  Notification: mongoose.models.Notification || mongoose.model('Notification', notificationSchema),
  HelpConversation: mongoose.models.HelpConversation || mongoose.model('HelpConversation', helpConversationSchema),
  LetterProgress: mongoose.models.LetterProgress || mongoose.model('LetterProgress', letterProgressSchema),
  QuizAttempt: mongoose.models.QuizAttempt || mongoose.model('QuizAttempt', quizAttemptSchema),
  FamilyParticipant: mongoose.models.FamilyParticipant || mongoose.model('FamilyParticipant', participantSchema),
  MediaAsset: mongoose.models.MediaAsset || mongoose.model('MediaAsset', mediaAssetSchema),
  FinalFilm: mongoose.models.FinalFilm || mongoose.model('FinalFilm', finalFilmSchema),
  JourneySession: mongoose.models.JourneySession || mongoose.model('JourneySession', journeySessionSchema),
  GiftHunt: mongoose.models.GiftHunt || mongoose.model('GiftHunt', giftHuntSchema),
  GiftDiscovery: mongoose.models.GiftDiscovery || mongoose.model('GiftDiscovery', giftDiscoverySchema),
  PasswordResetMailJob: mongoose.models.PasswordResetMailJob || mongoose.model('PasswordResetMailJob', passwordResetMailJobSchema)
};
