require('dotenv').config();
const app = require('./app');
const { connectDatabase } = require('./config/db');
const { startPasswordResetWorker } = require('./password-reset-queue');

async function start() {
  try {
    await connectDatabase();
    startPasswordResetWorker();
  } catch (error) {
    console.error('MongoDB connection failed:', error.code || 'DATABASE_ERROR');
  }
  const port = process.env.PORT || 5000;
  app.listen(port, () => console.log(`The Secret Journey API listening on ${port}`));
}

if (process.env.VERCEL !== '1') {
  start();
}
