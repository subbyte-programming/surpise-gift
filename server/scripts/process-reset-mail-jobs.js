require('dotenv').config({ quiet: true });

const mongoose = require('mongoose');
const { connectDatabase } = require('../src/config/db');
const { startPasswordResetWorker } = require('../src/password-reset-queue');

async function start() {
  await connectDatabase();
  const stop = startPasswordResetWorker();
  console.log('Password reset worker is processing queued jobs.');
  const shutdown = async () => {
    stop();
    await mongoose.disconnect();
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

start().catch(error => {
  console.error('Password reset worker could not start', error.code || 'WORKER_START_ERROR');
  process.exitCode = 1;
});
