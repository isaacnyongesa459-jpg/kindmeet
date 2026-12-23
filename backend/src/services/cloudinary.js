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

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/;

// Returns { ok:true, kind:'dataUrl'|'url', mimeType?, byteSize? } or
// { ok:false, error } — pure, so it is unit-testable without Cloudinary.
export function validatePhotoInput({ imageDataUrl, url } = {}) {
  const hasData = typeof imageDataUrl === 'string' && imageDataUrl.length > 0;
  const hasUrl = typeof url === 'string' && url.length > 0;
  if (hasData === hasUrl) return { ok: false, error: 'Provide exactly one of imageDataUrl or url.' };
  if (hasData) {
    const match = DATA_URL_RE.exec(imageDataUrl.trim());
    if (!match) return { ok: false, error: 'imageDataUrl must be a base64 PNG, JPEG or WebP data URL.' };
    const byteSize = Math.floor((match[2].length * 3) / 4);
    if (byteSize > MAX_IMAGE_BYTES) return { ok: false, error: 'Image must be 5 MB or smaller.' };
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
  return {
    storageKey: data.public_id,
    publicUrl: data.secure_url,
    mimeType: data.format ? `image/${data.format === 'jpg' ? 'jpeg' : data.format}` : 'image/jpeg',
    byteSize: data.bytes || 0,
  };
}
