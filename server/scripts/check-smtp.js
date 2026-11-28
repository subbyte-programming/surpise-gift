require('dotenv').config({ quiet: true });
const nodemailer = require('nodemailer');
const { getPasswordResetMailConfig } = require('../src/password-reset-mailer');

async function checkSmtp() {
  let config;
  try {
    config = getPasswordResetMailConfig();
  } catch (error) {
    console.error(`SMTP configuration is invalid: ${error.message}`);
    process.exitCode = 1;
    return;
  }

  if (!config) {
    console.error('SMTP is not configured. Set SMTP_HOST and SMTP_FROM; no network request was made.');
    process.exitCode = 1;
    return;
  }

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

  try {
    await transporter.verify();
    console.log('SMTP TLS connection and authentication verified. No email was sent; credentials were not printed.');
  } catch (error) {
    console.error(`SMTP connectivity verification failed (${error.code || 'SMTP_ERROR'}). No email was sent; credentials were not printed.`);
    process.exitCode = 1;
  } finally {
    transporter.close();
  }
}

checkSmtp().catch(error => {
  console.error(`SMTP check failed (${error.code || 'SMTP_ERROR'}).`);
  process.exitCode = 1;
});
