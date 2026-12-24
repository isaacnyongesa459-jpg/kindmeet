import crypto from 'node:crypto';

// Cloudinary signed upload via fetch (no SDK). Config injected for tests.
export function cloudinaryConfigFromEnv(env) {
  return {
    cloudName: env.CLOUDINARY_CLOUD_NAME,
    apiKey: env.CLOUDINARY_API_KEY,
    apiSecret: env.CLOUDINARY_API_SECRET,
  };
}

export const isCloudinaryConfigured = (config) =>
  Boolean(config?.cloudName && config?.apiKey && config?.apiSecret);

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_PHOTOS_PER_USER = 10;
export const PHOTO_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const DATA_URL_RE = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/;

// Magic-byte signatures: the declared data-URL type must match the
// actual bytes, so a renamed non-image cannot slip through as a photo.
const SIGNATURES = {
  png: (b) => b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  jpeg: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  gif: (b) => b.length >= 6 && b.toString('ascii', 0, 4) === 'GIF8',
  webp: (b) => b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP',
};

export function imageSignatureMatches(type, base64) {
  const check = SIGNATURES[type];
  if (!check) return false;
  try {
    return check(Buffer.from(String(base64).slice(0, 64), 'base64'));
  } catch { return false; }
}

// Returns { ok:true, kind:'dataUrl'|'url', mimeType?, byteSize? } or
// { ok:false, error } — pure, so it is unit-testable without Cloudinary.
export function validatePhotoInput({ imageDataUrl, url } = {}) {
  const hasData = typeof imageDataUrl === 'string' && imageDataUrl.length > 0;
  const hasUrl = typeof url === 'string' && url.length > 0;
  if (hasData === hasUrl) return { ok: false, error: 'Provide exactly one of imageDataUrl or url.' };
  if (hasData) {
    const match = DATA_URL_RE.exec(imageDataUrl.trim());
    if (!match) return { ok: false, error: 'imageDataUrl must be a base64 JPEG, PNG, WebP or GIF data URL.' };
    const byteSize = Math.floor((match[2].length * 3) / 4);
    if (byteSize > MAX_IMAGE_BYTES) return { ok: false, error: 'Image must be 5 MB or smaller.' };
    if (byteSize === 0 || !imageSignatureMatches(match[1], match[2])) {
      return { ok: false, error: 'Image data does not match its declared type.' };
    }
    return { ok: true, kind: 'dataUrl', mimeType: `image/${match[1]}`, byteSize };
  }
  let parsed;
  try { parsed = new URL(url); } catch { return { ok: false, error: 'url must be a valid URL.' }; }
  if (parsed.protocol !== 'https:') return { ok: false, error: 'url must use https.' };
  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || /^(127\.|10\.|192\.168\.|169\.254\.|::1|0\.)/.test(host)
      || /^172\.(1[6-9]|2\d|3[01])\./.test(host)) {
    return { ok: false, error: 'url host is not allowed.' };
  }
  return { ok: true, kind: 'url' };
}

export function signCloudinaryParams(params, apiSecret) {
  const toSign = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('&');
  return crypto.createHash('sha1').update(toSign + apiSecret).digest('hex');
}

export async function uploadToCloudinary(config, { file, userId }, fetchImpl = globalThis.fetch) {
  const timestamp = Math.floor(Date.now() / 1000);
  const folder = `kindmeet/users/${userId}`;
  const signature = signCloudinaryParams({ folder, timestamp }, config.apiSecret);
  const form = new FormData();
  form.append('file', file);
  form.append('api_key', config.apiKey);
  form.append('timestamp', String(timestamp));
  form.append('folder', folder);
  form.append('signature', signature);
  const response = await fetchImpl(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/image/upload`,
    { method: 'POST', body: form },
  );
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.public_id) {
    const error = new Error('Cloudinary upload failed');
    error.status = 502;
    error.code = 'PHOTO_UPLOAD_FAILED';
    throw error;
  }
  const format = String(data.format || '').toLowerCase();
  if (!['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(format) || (data.bytes || 0) > MAX_IMAGE_BYTES) {
    const error = new Error('Cloudinary returned a non-image or oversized asset');
    error.status = 502;
    error.code = 'PHOTO_UPLOAD_FAILED';
    throw error;
  }
  return {
    storageKey: data.public_id,
    publicUrl: data.secure_url,
    mimeType: data.format ? `image/${data.format === 'jpg' ? 'jpeg' : data.format}` : 'image/jpeg',
    byteSize: data.bytes || 0,
  };
}

// Signed destroy of one asset. Returns true when Cloudinary confirms
// the deletion (or the asset was already gone); throws
// PHOTO_DELETE_FAILED otherwise so callers never claim a removal that
// did not happen.
export async function deleteFromCloudinary(config, publicId, fetchImpl = globalThis.fetch) {
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = signCloudinaryParams({ public_id: publicId, timestamp }, config.apiSecret);
  const form = new FormData();
  form.append('public_id', publicId);
  form.append('api_key', config.apiKey);
  form.append('timestamp', String(timestamp));
  form.append('signature', signature);
  let response;
  try {
    response = await fetchImpl(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/image/destroy`,
      { method: 'POST', body: form },
    );
  } catch {
    const error = new Error('Cloudinary delete failed');
    error.status = 502;
    error.code = 'PHOTO_DELETE_FAILED';
    throw error;
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !['ok', 'not found'].includes(data?.result)) {
    const error = new Error('Cloudinary delete failed');
    error.status = 502;
    error.code = 'PHOTO_DELETE_FAILED';
    throw error;
  }
  return true;
}
