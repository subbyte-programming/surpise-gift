const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { User } = require('../models');

function getJwtSecret() {
  if (process.env.JWT_SECRET && (process.env.NODE_ENV !== 'production' || process.env.JWT_SECRET.length >= 32)) {
    return process.env.JWT_SECRET;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET must be configured with at least 32 characters in production');
  }
  return 'local-development-secret';
}

function auth(requiredRole) {
  return async (req, res, next) => {
    const header = req.headers.authorization || '';
    const cookieToken = (req.headers.cookie || '').split(';').map(value => value.trim()).find(value => value.startsWith('sj_session='));
    const token = header.startsWith('Bearer ') ? header.slice(7) : cookieToken ? cookieToken.slice('sj_session='.length) : null;
    if (!token) return res.status(401).json({ message: 'Authentication required' });
    let payload;
    try {
      payload = jwt.verify(token, getJwtSecret());
    } catch {
      return res.status(401).json({ message: 'Invalid or expired session' });
    }
    if (process.env.NODE_ENV === 'production' && !process.env.MONGODB_URI) {
      return res.status(503).json({ message: 'Authentication state cannot be verified right now' });
    }
    if (process.env.MONGODB_URI) {
      if (mongoose.connection.readyState !== 1) {
        return res.status(503).json({ message: 'Authentication state cannot be verified right now' });
      }
      let currentUser;
      try {
        currentUser = await User.findById(payload.id).select('isActive +authVersion').lean();
      } catch (error) {
        console.error('Authentication state lookup failed', error.code || 'DATABASE_ERROR');
        return res.status(503).json({ message: 'Authentication state cannot be verified right now' });
      }
      if (!currentUser || currentUser.isActive === false || (currentUser.authVersion || 0) !== (payload.authVersion || 0)) {
        return res.status(401).json({ message: 'Invalid or expired session' });
      }
    }
    req.user = payload;
    if (requiredRole && req.user.role !== requiredRole) return res.status(403).json({ message: 'Insufficient permissions' });
    return next();
  };
}

module.exports = auth;
module.exports.getJwtSecret = getJwtSecret;
