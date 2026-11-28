const nodemailer = require('nodemailer');

function getPasswordResetMailConfig() {
  const host = process.env.SMTP_HOST?.trim();
  const from = process.env.SMTP_FROM?.trim();
  if (!host || !from) return null;

  const port = Number(process.env.SMTP_PORT || 587);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('SMTP_PORT must be a valid port');
  const secureValue = process.env.SMTP_SECURE;
  if (secureValue && !['true', 'false'].includes(secureValue.toLowerCase())) {
    throw new Error('SMTP_SECURE must be true or false');
  }
  const secure = secureValue ? secureValue.toLowerCase() === 'true' : port === 465;
  if (port === 465 && !secure) throw new Error('SMTP port 465 requires implicit TLS');

  const user = process.env.SMTP_USER?.trim();
  const password = process.env.SMTP_PASSWORD;
  if (Boolean(user) !== Boolean(password)) throw new Error('SMTP_USER and SMTP_PASSWORD must be configured together');

  return {
    host,
    port,
    secure,
    requireTLS: !secure,
    tls: { rejectUnauthorized: true },
    from,
    auth: user ? { user, pass: password } : undefined
  };
}

async function sendPasswordResetEmail(email, resetUrl) {
  const config = getPasswordResetMailConfig();
  if (!config) throw new Error('Password reset email is not configured');

  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    requireTLS: config.requireTLS,
    tls: config.tls,
    auth: config.auth,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000
  });
  await transporter.sendMail({
    from: config.from,
    to: email,
    subject: 'Reset your Secret Journey password',
    text: `We received a request to reset your Secret Journey password. Use this link within 30 minutes:\n\n${resetUrl}\n\nIf you did not request this, you can ignore this email.`,
    html: `<p>We received a request to reset your Secret Journey password.</p><p><a href="${resetUrl}">Reset your password</a></p><p>This link expires in 30 minutes. If you did not request this, you can ignore this email.</p>`
  });
}

module.exports = { getPasswordResetMailConfig, sendPasswordResetEmail };
