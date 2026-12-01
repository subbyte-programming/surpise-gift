const test = require('node:test');
const assert = require('node:assert/strict');

test('every notification type resolves to its allowlisted role destination', async () => {
  const { notificationHref, notificationTargets } = await import('../../client/src/notification-links.js');
  const journeyId = 'a'.repeat(24);
  const recordId = 'b'.repeat(24);
  const adminSectionPaths = {
    overview: '/admin/overview',
    journeys: '/admin/journeys',
    'letters-quizzes': '/admin/letters-quizzes',
    qr: '/admin/qr',
    recipients: '/admin/recipients',
    participants: '/admin/family-memories',
    'media-gallery': '/admin/media-gallery',
    submissions: '/admin/submissions',
    'final-film': '/admin/final-film',
    'gift-map': '/admin/gift-map',
    settings: '/admin/settings',
    'help-requests': '/admin/help-requests'
  };

  for (const [type, target] of Object.entries(notificationTargets)) {
    const url = new URL(notificationHref({
      type,
      destination: {
        path: target.path,
        section: target.section,
        query: { journeyId, recordId }
      }
    }, target.role), 'https://journey.example');

    const expectedPath = target.role === 'admin' ? adminSectionPaths[target.section] || target.path : target.path;
    assert.equal(url.pathname, expectedPath, `${type} path`);
    assert.equal(url.searchParams.get('notificationType'), type, `${type} query type`);
    assert.equal(url.searchParams.get('journeyId'), journeyId, `${type} journey context`);
    assert.equal(url.searchParams.get('recordId'), recordId, `${type} record context`);
    assert.equal(url.hash, target.section ? `#${target.section}` : '', `${type} section`);
  }
});

test('legacy notifications use safe type fallbacks and ignore untrusted destinations', async () => {
  const { notificationHref } = await import('../../client/src/notification-links.js');
  global.window = { location: { origin: 'https://journey.example' } };
  try {
    assert.equal(
      notificationHref({ title: 'A recipient asked for help', link: '/admin#help-requests' }, 'admin'),
      '/admin/help-requests?notificationType=help_request&section=help-requests#help-requests'
    );
    assert.equal(
      notificationHref({ type: 'invitation_scanned', destination: { path: 'https://evil.example', section: 'qr', query: { recordId: 'invalid' } } }, 'admin'),
      '/admin/qr?notificationType=invitation_scanned&section=qr#qr'
    );
    assert.equal(
      notificationHref({ type: 'unknown', link: 'https://evil.example/admin#qr' }, 'admin'),
      '/admin/overview'
    );
  } finally {
    delete global.window;
  }
});
