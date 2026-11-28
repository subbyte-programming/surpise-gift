const cloudinary = require('cloudinary').v2;

const DEFAULT_TTL_SECONDS = 1800;
const MAX_TTL_SECONDS = 3600;

function getPrivateMediaTtl() {
  const configured = process.env.PRIVATE_MEDIA_URL_TTL_SECONDS;
  const ttl = configured === undefined ? DEFAULT_TTL_SECONDS : Number(configured);
  if (!Number.isInteger(ttl) || ttl < 60 || ttl > MAX_TTL_SECONDS) {
    const error = new Error('PRIVATE_MEDIA_URL_TTL_SECONDS must be between 60 and 3600');
    error.code = 'PRIVATE_MEDIA_CONFIGURATION';
    throw error;
  }
  return ttl;
}

function getAssetFormat(asset) {
  if (typeof asset.format === 'string' && /^[a-z0-9]{2,8}$/i.test(asset.format)) return asset.format;
  const storedUrl = typeof asset.secureUrl === 'string' ? asset.secureUrl : '';
  const extension = storedUrl.match(/\.([a-z0-9]{2,8})(?:[?#]|$)/i);
  if (extension) return extension[1].toLowerCase();
  const error = new Error('Media format is unavailable; reconfirm the asset before delivery');
  error.code = 'PRIVATE_MEDIA_FORMAT';
  throw error;
}

function createPrivateMediaUrl(asset, { attachment = false } = {}) {
  const { CLOUDINARY_CLOUD_NAME: cloudName, CLOUDINARY_API_KEY: apiKey, CLOUDINARY_API_SECRET: apiSecret } = process.env;
  if (!cloudName || !apiKey || !apiSecret) {
    const error = new Error('Configure Cloudinary credentials to deliver private media');
    error.code = 'PRIVATE_MEDIA_CONFIGURATION';
    throw error;
  }

  const ttl = getPrivateMediaTtl();
  const expiresAt = Math.floor(Date.now() / 1000) + ttl;
  cloudinary.config({ cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret });
  const url = cloudinary.utils.private_download_url(asset.cloudinaryPublicId, getAssetFormat(asset), {
    resource_type: asset.resourceType === 'video' ? 'video' : 'image',
    type: 'authenticated',
    expires_at: expiresAt,
    attachment
  });
  return { url, expiresAt };
}

module.exports = { createPrivateMediaUrl, getPrivateMediaTtl };
