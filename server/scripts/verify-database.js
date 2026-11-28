require('dotenv').config({ quiet: true });
const mongoose = require('mongoose');

async function verifyDatabase() {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not configured in server/.env');
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 12000 });
  console.log(`MongoDB connection successful (${mongoose.connection.name}).`);
  await mongoose.disconnect();
}

verifyDatabase().catch(error => {
  console.error('MongoDB connection failed:', error.name);
  process.exitCode = 1;
});
