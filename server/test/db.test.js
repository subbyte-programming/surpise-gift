const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { connectDatabase } = require('../src/config/db');

test('database connection retries after a failed attempt with serverless options', async () => {
  const previousUri = process.env.MONGODB_URI;
  const originalConnect = mongoose.connect;
  const uri = 'mongodb://example.invalid/test';
  let attempts = 0;
  process.env.MONGODB_URI = uri;
  mongoose.connect = async (receivedUri, options) => {
    attempts += 1;
    assert.equal(receivedUri, uri);
    assert.deepEqual(options, {
      serverSelectionTimeoutMS: 15000,
      socketTimeoutMS: 45000,
      maxPoolSize: 10,
      bufferCommands: false
    });
    throw new Error('synthetic connection failure');
  };

  try {
    assert.equal(mongoose.connection.readyState, 0);
    await assert.rejects(connectDatabase(), /synthetic connection failure/);
    await assert.rejects(connectDatabase(), /synthetic connection failure/);
    assert.equal(attempts, 2);
  } finally {
    mongoose.connect = originalConnect;
    if (previousUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = previousUri;
  }
});
