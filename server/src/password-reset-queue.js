const crypto = require('crypto');
const { getJwtSecret } = require('./middleware/auth');
const { getPasswordResetMailConfig, sendPasswordResetEmail } = require('./password-reset-mailer');
const { User, PasswordResetMailJob } = require('./models');

const COOLDOWN_MS = 60 * 1000;
const JOB_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const STALE_JOB_MS = 2 * 60 * 1000;
const MAX_ATTEMPTS = 3;

function getPasswordResetOrigin() {
  try {
    const origin = new URL(process.env.CLIENT_ORIGIN || '');
    if (!['http:', 'https:'].includes(origin.protocol) || (process.env.NODE_ENV === 'production' && origin.protocol !== 'https:')) return null;
    return origin.origin;
  } catch {
    return null;
  }
}

function hashResetEmail(email) {
  return crypto.createHmac('sha256', getJwtSecret()).update(email).digest('hex');
}

async function enqueuePasswordReset(email) {
  const now = new Date();
  const cooldown = new Date(now.getTime() - COOLDOWN_MS);
  try {
    await PasswordResetMailJob.findOneAndUpdate(
      { emailHash: hashResetEmail(email), requestedAt: { $lte: cooldown } },
      {
        $set: {
          email,
          status: 'queued',
          requestedAt: now,
          nextAttemptAt: now,
          attempts: 0,
        },
        $unset: { processingStartedAt: 1, processedAt: 1, lastErrorCode: 1, expiresAt: 1 },
        $setOnInsert: { emailHash: hashResetEmail(email) }
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
}

async function processNextPasswordResetJob({ sendEmail = sendPasswordResetEmail, now = new Date(), jobId } = {}) {
  if (!jobId) {
    await PasswordResetMailJob.updateMany(
      { status: 'processing', processingStartedAt: { $lt: new Date(now.getTime() - STALE_JOB_MS) } },
      { $set: { status: 'queued', nextAttemptAt: now }, $unset: { processingStartedAt: 1 } }
    );
  }
  const query = { status: 'queued', nextAttemptAt: { $lte: now } };
  if (jobId) query._id = jobId;
  const job = await PasswordResetMailJob.findOneAndUpdate(
    query,
    { $set: { status: 'processing', processingStartedAt: now }, $inc: { attempts: 1 } },
    { sort: { requestedAt: 1 }, returnDocument: 'after' }
  ).select('+email');
  if (!job) return false;

  let userId;
  let tokenHash;
  try {
    if (!getPasswordResetMailConfig()) {
      const error = new Error('SMTP is not configured');
      error.code = 'SMTP_NOT_CONFIGURED';
      throw error;
    }
    const origin = getPasswordResetOrigin();
    if (!origin) {
      const error = new Error('Password reset origin is not configured');
      error.code = 'RESET_ORIGIN_NOT_CONFIGURED';
      throw error;
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const currentTime = new Date();
    const user = await User.findOneAndUpdate({
      email: job.email,
      isActive: true,
      $or: [
        { passwordResetRequestedAt: { $exists: false } },
        { passwordResetRequestedAt: { $lte: new Date(currentTime.getTime() - COOLDOWN_MS) } }
      ]
    }, {
      $set: {
        passwordResetTokenHash: tokenHash,
        passwordResetExpiresAt: new Date(currentTime.getTime() + 30 * 60 * 1000),
        passwordResetRequestedAt: currentTime
      }
    }, { returnDocument: 'after' }).select('email');

    if (!user) {
      job.status = 'suppressed';
      job.processedAt = currentTime;
      job.expiresAt = new Date(currentTime.getTime() + JOB_RETENTION_MS);
      await job.save();
      return true;
    }

    userId = user._id;
    const resetUrl = new URL('/reset-password', origin);
    resetUrl.hash = `token=${rawToken}`;
    await sendEmail(user.email, resetUrl.toString());
    job.status = 'sent';
    job.processedAt = new Date();
    job.expiresAt = new Date(Date.now() + JOB_RETENTION_MS);
    job.lastErrorCode = undefined;
    await job.save();
    return true;
  } catch (error) {
    if (userId && tokenHash) {
      await User.updateOne({ _id: userId, passwordResetTokenHash: tokenHash }, {
        $unset: { passwordResetTokenHash: 1, passwordResetExpiresAt: 1, passwordResetRequestedAt: 1 }
      });
    }
    const errorCode = typeof error.code === 'string' && /^[A-Z0-9_-]{1,80}$/i.test(error.code)
      ? error.code
      : 'MAIL_DELIVERY_ERROR';
    if (job.attempts < MAX_ATTEMPTS && !['SMTP_NOT_CONFIGURED', 'RESET_ORIGIN_NOT_CONFIGURED'].includes(errorCode)) {
      job.status = 'queued';
      job.nextAttemptAt = new Date(Date.now() + 60 * 1000 * job.attempts);
      job.lastErrorCode = errorCode;
      job.processingStartedAt = undefined;
    } else {
      job.status = 'failed';
      job.processedAt = new Date();
      job.expiresAt = new Date(Date.now() + JOB_RETENTION_MS);
      job.lastErrorCode = errorCode;
    }
    await job.save();
    console.error('Password reset queue delivery failed', errorCode);
    return true;
  }
}

function startPasswordResetWorker({ pollIntervalMs = 5000 } = {}) {
  let mailConfig;
  try {
    mailConfig = getPasswordResetMailConfig();
  } catch (error) {
    console.error('Password reset worker not started:', error.message);
    return () => {};
  }
  if (!mailConfig) {
    console.warn('Password reset worker not started: SMTP_NOT_CONFIGURED');
    return () => {};
  }
  if (!getPasswordResetOrigin()) {
    console.warn('Password reset worker not started: RESET_ORIGIN_NOT_CONFIGURED');
    return () => {};
  }

  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await processNextPasswordResetJob();
    } catch (error) {
      console.error('Password reset worker failed', error.code || 'WORKER_ERROR');
    } finally {
      running = false;
    }
  }, pollIntervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

module.exports = {
  enqueuePasswordReset,
  processNextPasswordResetJob,
  startPasswordResetWorker,
  hashResetEmail
};
