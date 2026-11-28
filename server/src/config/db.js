const mongoose = require('mongoose');

let connectionPromise;

async function connectDatabase() {
  if (!process.env.MONGODB_URI) {
    return false;
  }
  if (mongoose.connection.readyState === 1) return true;
  
  if (!connectionPromise) {
    connectionPromise = mongoose.connect(process.env.MONGODB_URI, {
      serverSelectionTimeoutMS: 15000,
      socketTimeoutMS: 45000,
      maxPoolSize: 10,
      bufferCommands: false,
    })
    .then(() => true)
    .catch((error) => {
      connectionPromise = undefined;
      throw error;
    });
  }
  return connectionPromise;
}

module.exports = { connectDatabase };