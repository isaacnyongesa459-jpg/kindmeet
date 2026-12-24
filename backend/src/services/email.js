// Transactional email via Resend or SendGrid (official REST APIs, no
// SDK). Config is injected so this is unit-testable without env or
// network. Without a complete configuration the client reports
// configured=false and send() throws EMAIL_NOT_CONFIGURED — callers
// must surface an honest 503, never a fake "email sent".
//
// Env: EMAIL_PROVIDER=resend|sendgrid (optional; inferred from which
// API key is set when omitted), RESEND_API_KEY, SENDGRID_API_KEY,
// EMAIL_FROM (e.g. "KindMeet <hello@kindmeet.love>").

export class EmailError extends Error {
  constructor(code, status = 503) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

export function emailConfigFromEnv(env = {}) {
  const provider = String(env.EMAIL_PROVIDER || '').trim().toLowerCase()
    || (env.RESEND_API_KEY ? 'resend' : env.SENDGRID_API_KEY ? 'sendgrid' : '');
  return {
    provider,
    resendApiKey: env.RESEND_API_KEY || '',
    sendgridApiKey: env.SENDGRID_API_KEY || '',
    from: String(env.EMAIL_FROM || '').trim(),
  };
}

export function isEmailConfigured(config) {
  if (!config?.from) return false;
  if (config.provider === 'resend') return Boolean(config.resendApiKey);
  if (config.provider === 'sendgrid') return Boolean(config.sendgridApiKey);
  return false;
}

// "KindMeet <hello@kindmeet.love>" -> { name, email }; bare address ok.
export function parseFrom(from) {
  const match = /^\s*(.*?)\s*<\s*([^<>\s]+@[^<>\s]+)\s*>\s*$/.exec(String(from || ''));
  if (match) return { name: match[1].replace(/^"|"$/g, '') || undefined, email: match[2] };
  const bare = String(from || '').trim();
  return /^[^\s@]+@[^\s@]+$/.test(bare) ? { email: bare } : null;
}

export function createEmailClient(config, fetchImpl = globalThis.fetch) {
  const configured = isEmailConfigured(config) && Boolean(parseFrom(config.from));
  return {
    configured,
    provider: configured ? config.provider : null,
    async send({ to, subject, text, html }) {
      if (!configured) throw new EmailError('EMAIL_NOT_CONFIGURED', 503);
      let response;
      try {
        if (config.provider === 'resend') {
          response = await fetchImpl('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${config.resendApiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ from: config.from, to: [to], subject, text, html }),
          });
        } else {
          const from = parseFrom(config.from);
          response = await fetchImpl('https://api.sendgrid.com/v3/mail/send', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${config.sendgridApiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              personalizations: [{ to: [{ email: to }] }],
              from,
              subject,
              content: [
                { type: 'text/plain', value: text },
                ...(html ? [{ type: 'text/html', value: html }] : []),
              ],
            }),
          });
        }
      } catch {
        // Network failure: no provider detail (may embed the address).
        throw new EmailError('EMAIL_SEND_FAILED', 502);
      }
      if (!response.ok) throw new EmailError('EMAIL_SEND_FAILED', 502);
      return { sent: true, provider: config.provider };
    },
  };
}

const escapeHtml = (value) => String(value ?? '').replace(/[&<>'"]/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
}[c]));

// Link base for emailed pages. FRONTEND_URL (full base, may include a
// path such as a GitHub Pages project path) wins; otherwise the first
// FRONTEND_ORIGIN. Tokens ride in the URL fragment so they are not
// sent to the static host or written to server logs.
export function frontendBaseUrl(env = {}) {
  const explicit = String(env.FRONTEND_URL || '').trim().replace(/\/$/, '');
  if (explicit) return explicit;
  const origin = String(env.FRONTEND_ORIGIN || '').split(',')[0].trim().replace(/\/$/, '');
  return origin || 'https://kindmeet.love';
}

export const resetPasswordUrl = (base, token) =>
  `${base}/reset-password.html#token=${encodeURIComponent(token)}`;
export const verifyEmailUrl = (base, token) =>
  `${base}/verify-email.html#token=${encodeURIComponent(token)}`;

export function passwordResetEmail(url) {
  return {
    subject: 'Reset your KindMeet password',
    text: [
      'Someone asked to reset the password for your KindMeet account.',
      '',
      `Open this link within 1 hour to choose a new password: ${url}`,
      '',
      'The link works once. If you did not ask for this, ignore this email — your password has not changed.',
    ].join('\n'),
    html: `<p>Someone asked to reset the password for your KindMeet account.</p>`
      + `<p><a href="${escapeHtml(url)}">Choose a new password</a> within 1 hour. The link works once.</p>`
      + '<p>If you did not ask for this, ignore this email — your password has not changed.</p>',
  };
}

export function verifyEmailEmail(url) {
  return {
    subject: 'Verify your KindMeet email address',
    text: [
      'Welcome to KindMeet. Please verify this email address so we can help you recover your account.',
      '',
      `Open this link within 24 hours to verify: ${url}`,
      '',
      'The link works once. If you did not create a KindMeet account, ignore this email.',
    ].join('\n'),
    html: '<p>Welcome to KindMeet. Please verify this email address so we can help you recover your account.</p>'
      + `<p><a href="${escapeHtml(url)}">Verify my email</a> within 24 hours. The link works once.</p>`
      + '<p>If you did not create a KindMeet account, ignore this email.</p>',
  };
}
