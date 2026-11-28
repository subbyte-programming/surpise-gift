require('dotenv').config();
const mongoose = require('mongoose');

const uri = process.env.MONGODB_URI;

if (!uri) {
  console.log('MISSING: MONGODB_URI .env mein nahi mila');
  process.exit(1);
}

console.log('URI:', uri.replace(/:[^:@]+@/, ':****@'));

mongoose.connect(uri)
  .then(() => {
    console.log('CONNECTED');
    console.log('DB:', mongoose.connection.name);
    console.log('Host:', mongoose.connection.host);
    process.exit(0);
  })
  .catch((err) => {
    console.log('FAILED:', err.message);
    process.exit(1);
  });