const cloudinary = require('cloudinary').v2;

const DEFAULT_TTL_SECONDS = 1800;
const MAX_TTL_SECONDS = 3600;
const FORMAT_PATTERN = /^[a-z0-9]{2,8}$/i;

function privateMediaFormatError() {
  const error = new Error('Media format is unavailable; reconfirm the asset before delivery');
  error.code = 'PRIVATE_MEDIA_FORMAT';
  return error;
}

function hasAssetFormat(asset) {
  return typeof asset.format === 'string' && FORMAT_PATTERN.test(asset.format);
}

function getAssetPublicId(asset, cloudName, resourceType) {
  if (typeof asset.cloudinaryPublicId === 'string' && asset.cloudinaryPublicId.trim()) {
    return asset.cloudinaryPublicId.trim();
  }
  if (typeof asset.secureUrl !== 'string') return null;

  let url;
  try {
    url = new URL(asset.secureUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname !== 'res.cloudinary.com' || url.port || url.username || url.password) return null;

  const path = url.pathname.split('/').filter(Boolean);
  if (path[0] !== cloudName || path[1] !== resourceType || !['upload', 'private', 'authenticated'].includes(path[2])) return null;
  const versionIndex = path.findIndex((segment, index) => index > 2 && /^v\d+$/.test(segment));
  if (versionIndex < 0 || versionIndex === path.length - 1) return null;

  let publicId;
  try {
    publicId = decodeURIComponent(path.slice(versionIndex + 1).join('/'));
  } catch {
    return null;
  }
  return publicId.replace(/\.[a-z0-9]{2,8}$/i, '') || null;
}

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
  if (hasAssetFormat(asset)) return asset.format;
  const storedUrl = typeof asset.secureUrl === 'string' ? asset.secureUrl : '';
  const extension = storedUrl.match(/\.([a-z0-9]{2,8})(?:[?#]|$)/i);
  if (extension) return extension[1].toLowerCase();
  throw privateMediaFormatError();
}

async function reconfirmPrivateMediaFormat(asset) {
  const { CLOUDINARY_CLOUD_NAME: cloudName, CLOUDINARY_API_KEY: apiKey, CLOUDINARY_API_SECRET: apiSecret } = process.env;
  const resourceType = asset.resourceType === 'video' ? 'video' : asset.resourceType === 'image' ? 'image' : null;
  if (!cloudName || !apiKey || !apiSecret) {
    const error = new Error('Configure Cloudinary credentials to reconfirm private media');
    error.code = 'PRIVATE_MEDIA_CONFIGURATION';
    throw error;
  }
  const publicId = resourceType && getAssetPublicId(asset, cloudName, resourceType);
  if (!resourceType || !publicId) {
    throw privateMediaFormatError();
  }

  cloudinary.config({ cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret });
  let cloudAsset;
  try {
    cloudAsset = await cloudinary.api.resource(publicId, {
      resource_type: resourceType,
      type: 'authenticated',
      media_metadata: resourceType === 'video'
    });
  } catch (lookupError) {
    const status = lookupError.http_code || lookupError.error?.http_code;
    if (status === 404) throw privateMediaFormatError();
    console.error('Cloudinary private media reconfirmation failed', status || lookupError.code || 'CLOUDINARY_ERROR');
    const error = new Error('Cloudinary could not verify the private media metadata');
    error.code = 'PRIVATE_MEDIA_RECONFIRMATION_FAILED';
    throw error;
  }

  if (cloudAsset.public_id !== publicId
    || cloudAsset.resource_type !== resourceType
    || cloudAsset.type !== 'authenticated'
    || typeof cloudAsset.format !== 'string'
    || !FORMAT_PATTERN.test(cloudAsset.format)) {
    throw privateMediaFormatError();
  }
  asset.cloudinaryPublicId = publicId;
  return cloudAsset.format.toLowerCase();
}

function createPrivateMediaUrl(asset, { attachment = false } = {}) {
  const { CLOUDINARY_CLOUD_NAME: cloudName, CLOUDINARY_API_KEY: apiKey, CLOUDINARY_API_SECRET: apiSecret } = process.env;
  if (!cloudName || !apiKey || !apiSecret) {
    const error = new Error('Configure Cloudinary credentials to deliver private media');
    error.code = 'PRIVATE_MEDIA_CONFIGURATION';
    throw error;
  }
  const publicId = typeof asset.cloudinaryPublicId === 'string' ? asset.cloudinaryPublicId.trim() : '';
  if (!publicId) throw privateMediaFormatError();

  const ttl = getPrivateMediaTtl();
  const expiresAt = Math.floor(Date.now() / 1000) + ttl;
  cloudinary.config({ cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret });
  const url = cloudinary.utils.private_download_url(publicId, getAssetFormat(asset), {
    resource_type: asset.resourceType === 'video' ? 'video' : 'image',
    type: 'authenticated',
    expires_at: expiresAt,
    attachment
  });
  return { url, expiresAt };
}

module.exports = { createPrivateMediaUrl, getAssetFormat, getPrivateMediaTtl, hasAssetFormat, reconfirmPrivateMediaFormat };
