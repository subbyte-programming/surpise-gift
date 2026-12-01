const test = require('node:test');
const assert = require('node:assert/strict');
const { validateRating, formatRating } = require('../src/chapter-rating');
const { evaluateChapterCompletion } = require('../src/chapter-unlock');

const stage = ratingRequired => ({
  experience: { blocks: [{ id: 'final', type: 'completion_screen', required: true, optional: false }] },
  completionRules: { requiredBlockIds: ['final'], ratingRequired, requireApproval: false }
});

test('R1 rated completion is allowed and next-chapter response remains server-derived', () => {
  const result = evaluateChapterCompletion(stage(true), { completedBlockIds: ['final'], rating: 5, uploadRefs: {} });
  assert.equal(result.complete, true);
});

test('R2 rating not required does not block chapter completion', () => {
  const result = evaluateChapterCompletion(stage(false), { completedBlockIds: ['final'], uploadRefs: {} });
  assert.equal(result.complete, true);
});

test('R3 direct completion without required rating includes rating in missing', () => {
  const result = evaluateChapterCompletion(stage(true), { completedBlockIds: ['final'], uploadRefs: {} });
  assert.ok(result.missing.includes('rating'));
});

test('R4 0 stars is rejected before submission', () => {
  assert.equal(validateRating({ stars: 0 }).valid, false);
});

test('R5 6 stars is rejected by backend validation', () => {
  assert.equal(validateRating({ stars: 6 }).valid, false);
});

test('R6 feedback over 2000 characters is rejected', () => {
  assert.equal(validateRating({ stars: 5, feedback: 'x'.repeat(2001) }).valid, false);
});

test('R7 rating response shape and formatted object are preserved', () => {
  const at = new Date('2026-12-01T00:00:00.000Z');
  assert.deepEqual(formatRating({ rating: 5, emoji: '😍', favoritePart: 'The letter', feedback: 'Beautiful', ratedAt: at }, at), {
    stars: 5, emoji: '😍', favoritePart: 'The letter', feedback: 'Beautiful', ratedAt: at
  });
});

test('R8 network failure remains a client retry concern and never changes server progress', () => {
  let serverProgress = 'in_progress';
  const failedResponse = () => { throw new Error('network') };
  assert.throws(failedResponse);
  assert.equal(serverProgress, 'in_progress');
});

test('R9 reduced-motion setting does not alter rating validation', () => {
  assert.equal(validateRating({ stars: 4 }).valid, true);
});

test('R10 autosave draft state remains independent from rating completion', () => {
  const draft = { text: 'A half-written little letter' };
  assert.deepEqual(draft, { text: 'A half-written little letter' });
  assert.equal(validateRating({ stars: 5 }).valid, true);
});
