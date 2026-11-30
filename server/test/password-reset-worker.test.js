const assert = require('node:assert/strict');
const test = require('node:test');
const { startPasswordResetWorker } = require('../src/password-reset-queue');

const mailEnvironment = ['SMTP_HOST', 'SMTP_FROM', 'CLIENT_ORIGIN'];

test('does not poll the password-reset queue when SMTP is unavailable', () => {
  const previousEnvironment = Object.fromEntries(mailEnvironment.map(name => [name, process.env[name]]));
  const previousSetInterval = global.setInterval;
  const previousWarn = console.warn;
  const warnings = [];
  let intervalCalls = 0;

  for (const name of mailEnvironment) delete process.env[name];
  global.setInterval = () => {
    intervalCalls += 1;
    throw new Error('The worker should not start');
  };
  console.warn = (...args) => warnings.push(args);

  try {
    const stop = startPasswordResetWorker();
    stop();
    assert.equal(intervalCalls, 0);
    assert.deepEqual(warnings, [['Password reset worker not started: SMTP_NOT_CONFIGURED']]);
  } finally {
    global.setInterval = previousSetInterval;
    console.warn = previousWarn;
    for (const name of mailEnvironment) {
      if (previousEnvironment[name] === undefined) delete process.env[name];
      else process.env[name] = previousEnvironment[name];
    }
  }
});
