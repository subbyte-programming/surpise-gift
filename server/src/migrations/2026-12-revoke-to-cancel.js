require('dotenv').config();
const mongoose = require('mongoose');
const { connectDatabase } = require('../config/db');
const { QRInvitation, ChapterUnlockException } = require('../models');

async function migrateInvitations() {
  await connectDatabase();

  const [
    legacyRevoked,
    missingLevel,
    missingChapterId,
    missingBypassFlag
  ] = await Promise.all([
    QRInvitation.updateMany(
      { $or: [{ status: 'revoked' }, { status: { $exists: false }, revokedAt: { $exists: true } }] },
      { $set: { status: 'cancelled' } }
    ),
    QRInvitation.updateMany({ level: { $exists: false } }, { $set: { level: 'journey' } }),
    QRInvitation.updateMany({ chapterId: { $exists: false } }, { $set: { chapterId: null } }),
    QRInvitation.updateMany({ bypassSequentialUnlock: { $exists: false } }, { $set: { bypassSequentialUnlock: false } })
  ]);

  await Promise.all([
    QRInvitation.collection.createIndex({ journey: 1, status: 1, level: 1 }),
    ChapterUnlockException.collection.createIndex(
      { recipientId: 1, journeyId: 1, chapterId: 1, invitationId: 1 },
      { unique: true }
    ),
    ChapterUnlockException.collection.createIndex({ journeyId: 1, unlockedAt: -1 })
  ]);

  return {
    cancelled: legacyRevoked.modifiedCount,
    journeyLevelDefaults: missingLevel.modifiedCount,
    chapterIdDefaults: missingChapterId.modifiedCount,
    bypassDefaults: missingBypassFlag.modifiedCount
  };
}

if (require.main === module) {
  migrateInvitations()
    .then(result => console.log(JSON.stringify(result)))
    .catch(error => {
      console.error(`Invitation migration failed: ${error.code || error.name || 'ERROR'}`);
      process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
}

module.exports = { migrateInvitations };
