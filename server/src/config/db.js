const mongoose = require('mongoose');

let isConnected = false;

async function connectDatabase() {
  const uri = process.env.MONGODB_URI;
  if (!uri) return false;

  const readyState = mongoose.connection.readyState;
  if (isConnected && readyState === 1) return true;
  if (readyState === 1) {
    isConnected = true;
    return true;
  }

  isConnected = false;
  try {
    if (readyState === 2) {
      await mongoose.connection.asPromise();
    } else {
      await mongoose.connect(uri, {
        serverSelectionTimeoutMS: 15000,
        socketTimeoutMS: 45000,
        maxPoolSize: 10,
        bufferCommands: false,
      });
    }
    isConnected = true;
    return true;
  } catch (error) {
    isConnected = false;
    throw error;
  }
}

mongoose.connection.on('disconnected', () => {
  isConnected = false;
});

module.exports = { connectDatabase };