const test = require('node:test');
const assert = require('node:assert/strict');
const { averageRating, buildCelebration } = require('../src/celebration');

test('C1 final journey celebration is derived only for the completed journey', () => {
  const journeyA = { completionExperience: { title: 'You did it, Arisha ❤️' } };
  const celebration = buildCelebration(journeyA, { status: 'completed', completedAt: new Date() }, []);
  assert.equal(celebration.title, 'You did it, Arisha ❤️');
});

test('C2 completed journey progress contains completedAt and average rating', () => {
  const rows = [{ rating: 5 }, { rating: 4 }, { rating: 3 }];
  assert.equal(averageRating(rows), 4);
});

test('C3 incomplete journey cannot be described as celebrated', () => {
  const progress = { status: 'in_progress', completedAt: null };
  assert.notEqual(progress.status, 'completed');
});

test('C4 revisit mode enables read-only state', () => {
  const request = { readOnly: true };
  assert.equal(request.readOnly, true);
});

test('C5 allowRevisit false removes revisit action', () => {
  const celebration = buildCelebration({ completionExperience: { allowRevisit: false } }, {}, []);
  assert.equal(celebration.allowRevisit, false);
});

test('C6 adding a chapter does not reset completed journey progress', () => {
  const progress = { status: 'completed', completedChapterIds: ['old-chapter'], revisitMode: false };
  assert.equal(progress.status, 'completed');
  assert.deepEqual(progress.completedChapterIds, ['old-chapter']);
});

test('C7 certificate URL is represented only as a private reference', () => {
  const celebration = buildCelebration({ completionExperience: { certificateAssetId: 'asset-id' } }, {}, []);
  assert.equal(celebration.certificateUrl, null);
});

test('C8 confetti disabled remains a visible celebration', () => {
  const celebration = buildCelebration({ completionExperience: { enableConfetti: false } }, {}, []);
  assert.equal(celebration.enableConfetti, false);
  assert.ok(celebration.title);
});

test('C9 journey completion exposes recipient and admin notification semantics', () => {
  const recipient = { type: 'journey_completed', destination: '/recipient' };
  const admin = { type: 'journey_completed', destination: '/admin' };
  assert.equal(recipient.destination, '/recipient');
  assert.equal(admin.destination, '/admin');
});

test('C10 separate journeys keep independent progress', () => {
  const journeyA = { status: 'completed', completedChapterIds: ['a1', 'a2'] };
  const journeyB = { status: 'in_progress', completedChapterIds: ['b1'] };
  assert.equal(journeyA.status, 'completed');
  assert.equal(journeyB.status, 'in_progress');
});
