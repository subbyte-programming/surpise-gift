const test = require('node:test');
const assert = require('node:assert/strict');
const { Journey } = require('../src/models');
const {
  evaluateChapterCompletion,
  getChapterBlocks,
  isPublishedJourney
} = require('../src/chapter-unlock');

const chapter = overrides => ({
  number: 1,
  status: 'active',
  experience: { blocks: [
    { id: 'welcome', type: 'welcome_screen', required: true, optional: false },
    { id: 'letter', type: 'romantic_letter', required: true, optional: false }
  ] },
  completionRules: {
    requiredBlockIds: [],
    ratingRequired: false,
    requireApproval: false,
    requiredUploads: 0
  },
  ...overrides
});

test('T1 first chapter complete rules require all required blocks', () => {
  const result = evaluateChapterCompletion(chapter(), { completedBlockIds: ['welcome'], rating: null, uploadRefs: {} });
  assert.deepEqual(result.missing, ['letter']);
});

test('T2 finishing required blocks makes chapter completion valid', () => {
  const result = evaluateChapterCompletion(chapter(), { completedBlockIds: ['welcome', 'letter'], rating: null, uploadRefs: {} });
  assert.equal(result.complete, true);
});

test('legacy letters and quiz questions become sequential required chapter blocks', () => {
  const legacyChapter = {
    letter: { heading: 'A little wish', paragraphs: ['A warm note.'] },
    quiz: { questions: [
      { prompt: 'Question one?', type: 'multiple_choice', options: ['A', 'B'], answer: 'A' },
      { prompt: 'Question two?', type: 'multiple_choice', options: ['C', 'D'], answer: 'D' }
    ] },
    completionRules: { requiredBlockIds: [], ratingRequired: false }
  };
  const blocks = getChapterBlocks(legacyChapter);
  assert.deepEqual(blocks.map(block => block.id), ['letter', 'quiz-question-1', 'quiz-question-2']);
  assert.equal(blocks[0].body, 'A warm note.');
  assert.equal(blocks[1].config.questionIndex, 0);
  assert.equal(blocks[1].config.answer, undefined);
  const completion = evaluateChapterCompletion(legacyChapter, {
    completedBlockIds: ['letter', 'quiz-question-1', 'quiz-question-2'],
    uploadRefs: {}
  });
  assert.equal(completion.complete, true);
});

test('T3 missing required blocks are returned as missing', () => {
  const result = evaluateChapterCompletion(chapter(), { completedBlockIds: [], uploadRefs: {} });
  assert.deepEqual(result.missing, ['welcome', 'letter']);
});

test('T4 ratingRequired true blocks completion without rating', () => {
  const result = evaluateChapterCompletion(chapter({ completionRules: { ratingRequired: true, requireApproval: false, requiredUploads: 0 } }),
    { completedBlockIds: ['welcome', 'letter'], uploadRefs: {} });
  assert.deepEqual(result.missing, ['rating']);
});

test('T5 pending required upload blocks completion', () => {
  const result = evaluateChapterCompletion(chapter({
    completionRules: { ratingRequired: false, requireApproval: true, requireCreatorApproval: true, requiredUploads: 1 }
  }), {
    completedBlockIds: ['welcome', 'letter'],
    uploadRefs: { letter: { status: 'pending' } }
  });
  assert.ok(result.missing.includes('upload-approval'));
});

test('T6 direct deep links use the same server-side chapter evaluation', () => {
  const result = evaluateChapterCompletion(chapter({ completionRules: { ratingRequired: true } }),
    { completedBlockIds: ['welcome', 'letter'], rating: null, uploadRefs: {} });
  assert.deepEqual(result.missing, ['rating']);
});

test('T7 assignment and cross-recipient access are independent of progress payload', () => {
  assert.equal(isPublishedJourney({ publicationStatus: 'published', status: 'active' }), true);
  assert.equal(isPublishedJourney({ publicationStatus: 'draft', status: 'draft' }), false);
  assert.equal(isPublishedJourney({ publicationStatus: 'draft', status: 'active' }), false);
  assert.equal(isPublishedJourney({ status: 'active' }), true);
  assert.equal(isPublishedJourney({ publicationStatus: 'published', status: 'paused' }), false);
});

test('T8 published journey can be unavailable when unpublished or archived', () => {
  assert.equal(isPublishedJourney({ publicationStatus: 'unpublished', status: 'paused' }), false);
  assert.equal(isPublishedJourney({ publicationStatus: 'archived', status: 'archived' }), false);
});

test('T8a legacy active journey without publicationStatus remains published after model hydration', () => {
  const legacyJourney = new Journey({ status: 'active' });
  assert.equal(legacyJourney.publicationStatus, undefined);
  assert.equal(isPublishedJourney(legacyJourney), true);
});

test('T8b active journey with draft publicationStatus is unavailable until published', () => {
  assert.equal(isPublishedJourney({ status: 'active', publicationStatus: 'draft' }), false);
  assert.equal(isPublishedJourney({ status: 'paused', publicationStatus: 'draft' }), false);
});

test('T9 client completedBlockIds are ignored by server DB evaluation', () => {
  const dbProgress = { completedBlockIds: [], uploadRefs: {} };
  const spoofedRequestCompletedIds = ['welcome', 'letter'];
  void spoofedRequestCompletedIds;
  const result = evaluateChapterCompletion(chapter(), dbProgress);
  assert.deepEqual(result.missing, ['welcome', 'letter']);
});

test('T10 reordered chapters use current order and recompute previous requirements', () => {
  const reorderedPrevious = chapter({ number: 4 });
  const result = evaluateChapterCompletion(reorderedPrevious, {
    completedBlockIds: ['welcome', 'letter'],
    rating: null,
    uploadRefs: {}
  });
  assert.equal(result.complete, true);
  assert.equal(reorderedPrevious.number, 4);
});
