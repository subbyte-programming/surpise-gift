const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const app = require('../src/app');
const { Stage, StageTemplate } = require('../src/models');
const { normalizeStageConfig } = require('../src/stage-config');

const journeyId = new mongoose.Types.ObjectId();

test('legacy stage data remains valid alongside persisted builder configuration', async () => {
  const legacy = new Stage({
    journey: journeyId,
    number: 1,
    title: 'Legacy chapter',
    letter: { heading: 'A letter', requiredReadingSeconds: 30 },
    quiz: { questions: [{ prompt: 'Choose', type: 'multiple_choice', answer: 'yes' }] }
  });
  await legacy.validate();
  assert.equal(legacy.letter.requiredReadingSeconds, 30);
  assert.equal(legacy.quiz.questions[0].answer, 'yes');

  const configured = new Stage({
    journey: journeyId,
    number: 2,
    title: 'New chapter',
    experience: {
      theme: 'lavender',
      accentColor: '#aabbcc',
      typography: 'handwritten',
      transition: 'dissolve',
      openingText: 'A little surprise',
      estimatedMinutes: 5,
      blocks: [{
        id: 'welcome',
        type: 'cinematic_intro',
        enabled: true,
        required: true,
        config: { durationSeconds: 8, motion: 'particles' },
        ratingSettings: { stars: true }
      }]
    },
    memory: { minimumPhotos: 2, categories: [{ name: 'Family', description: 'Together' }] },
    completionRules: { requireLetterRead: true, requiredUploads: 2, requiredBlockIds: ['welcome'], ratingRequired: true, ratingPrompt: 'What was your favorite part?' },
    letter: {
      greeting: 'Dear you',
      highlights: ['A favorite day'],
      quotations: [{ text: 'A kind quote', attribution: 'Someone' }],
      signature: 'Always',
      closing: 'With love',
      handwritten: true,
      minimumReadingSeconds: 15,
      requiredReadingSeconds: 20
    },
    quiz: {
      settings: { enableHints: true, shuffleQuestions: true, completionMessage: 'Wonderful!' },
      questions: [{
        prompt: 'Choose',
        type: 'multiple_choice',
        answer: 'yes',
        acceptedAnswers: ['yes'],
        title: 'A title',
        description: 'A description',
        explanation: 'Why',
        difficulty: 'easy',
        timeLimit: 20,
        feedback: 'Correct',
        gradingMode: 'automatic'
      }]
    }
  });
  await configured.validate();
  const savedForm = configured.toObject();
  assert.equal(savedForm.experience.blocks[0].type, 'cinematic_intro');
  assert.equal(savedForm.experience.blocks[0].required, true);
  assert.equal(savedForm.completionRules.requiredBlockIds[0], 'welcome');
  assert.equal(savedForm.completionRules.ratingRequired, true);
  assert.equal(savedForm.memory.categories[0].name, 'Family');
  assert.equal(savedForm.completionRules.requiredUploads, 2);
  assert.equal(savedForm.letter.quotations[0].attribution, 'Someone');
  assert.equal(savedForm.quiz.settings.shuffleQuestions, true);
  assert.equal(savedForm.quiz.questions[0].explanation, 'Why');
});

test('chapter builder configuration persists its quiz settings and strips editor-only fields', async () => {
  const config = normalizeStageConfig({
    experience: {
      theme: 'rose',
      accentColor: '#c9a46a',
      typography: 'serif',
      transition: 'fade',
      estimatedMinutes: 5,
      blocks: []
    },
    letter: {
      heading: 'A Thousand Little Reasons',
      greeting: 'Dear you,',
      paragraphs: ['A private note.'],
      highlights: [],
      signature: '',
      closing: '',
      requiredReadingSeconds: 20,
      imageMediaId: 'editor-only-media-id',
      imageUrl: 'https://example.invalid/letter.jpg'
    },
    quiz: {
      questions: [{
        id: 'editor-generated-id',
        prompt: 'Which moment was ours?',
        type: 'multiple_choice',
        options: ['A', 'B'],
        answer: 'A',
        difficulty: 'gentle',
        correctMessage: 'You remembered.',
        incorrectMessage: 'Try another memory.'
      }],
      passingMarks: 1,
      maxAttempts: 3,
      enableHints: true,
      shuffleQuestions: false,
      completionMessage: 'A little note after the quiz.'
    },
    memory: {
      categories: [{ name: 'Our Beautiful Moments', description: '' }],
      deadline: ''
    },
    completionRules: {
      requireLetterRead: false,
      requireQuizPassed: false,
      requiredUploads: 0,
      minimumApprovedParticipants: 0,
      requireCreatorApproval: true
    }
  });
  const stage = new Stage({
    journey: journeyId,
    number: 1,
    title: 'A Thousand Little Reasons',
    ...config
  });

  assert.equal(await app.locals.validateStageConfig(config), null);
  await stage.validate();
  assert.equal(stage.quiz.settings.enableHints, true);
  assert.equal(stage.quiz.settings.shuffleQuestions, false);
  assert.equal(stage.quiz.settings.completionMessage, 'A little note after the quiz.');
  assert.notEqual(stage.quiz.questions[0].id, 'editor-generated-id');
  assert.equal(stage.quiz.questions[0].correctMessage, 'You remembered.');
  assert.equal(stage.quiz.questions[0].incorrectMessage, 'Try another memory.');
  assert.equal(stage.quiz.questions[0].difficulty, 'easy');
  assert.equal(stage.letter.imageMediaId, undefined);
  assert.equal(stage.letter.imageUrl, undefined);
});

test('chapter block IDs are stable and duplicate IDs are rejected', async () => {
  const duplicateConfig = {
    experience: {
      theme: 'rose',
      blocks: [
        { id: 'same-block', type: 'welcome_screen', enabled: true, required: true },
        { id: 'same-block', type: 'completion_screen', enabled: true, required: false }
      ]
    },
    completionRules: {
      requiredBlockIds: ['same-block'],
      ratingRequired: true,
      ratingPrompt: 'Favorite moment'
    }
  };
  assert.equal(await app.locals.validateStageConfig(duplicateConfig), 'Experience blocks must use unique IDs');
  const validConfig = { ...duplicateConfig, experience: { ...duplicateConfig.experience, blocks: [
    { id: 'welcome-block', type: 'welcome_screen', enabled: true, required: true },
    { id: 'finish-block', type: 'completion_screen', enabled: true, required: false }
  ] } };
  assert.equal(await app.locals.validateStageConfig(validConfig), null);
});

test('content-only letter blocks can be completed without a recipient response', () => {
  assert.equal(app.locals.chapterBlockRequiresResponse({
    type: 'welcome_screen',
    body: 'A little welcome.'
  }), false);
  assert.equal(app.locals.chapterBlockRequiresResponse({
    type: 'romantic_letter',
    body: 'A note from the creator.'
  }), false);
  assert.equal(app.locals.chapterBlockRequiresResponse({
    type: 'letter',
    body: '   '
  }), true);
});

test('recipient quiz blocks hide answer keys and server grading checks the saved answer', () => {
  const [block] = app.locals.chapterBlocksForStage({
    experience: {
      blocks: [{
        id: 'quiz-question-1',
        type: 'interactive_quiz',
        title: 'A little question',
        enabled: true,
        required: true,
        optional: false,
        config: { options: ['A', 'B'], answer: 'A', questionIndex: 0 }
      }]
    }
  });
  assert.deepEqual(block.config, { options: ['A', 'B'], questionIndex: 0 });
  assert.equal(app.locals.isCorrectChapterQuizAnswer({ answer: 'A' }, { answer: 'A' }), true);
  assert.equal(app.locals.isCorrectChapterQuizAnswer({ answer: 'A' }, { answer: 'B' }), false);
});

test('invalid stage types, experience values, and malformed question IDs fail validation', async () => {
  const invalidType = new Stage({ journey: journeyId, number: 1, title: 'Bad', type: 'unsupported' });
  await assert.rejects(invalidType.validate(), /type/);

  const invalidConfig = new Stage({
    journey: journeyId, number: 1, title: 'Bad',
    experience: { theme: 'neon', accentColor: 'red', blocks: [{ id: 'bad', type: 'unknown' }] }
  });
  await assert.rejects(invalidConfig.validate());

  const invalidQuestionId = new Stage({
    journey: journeyId, number: 1, title: 'Bad',
    quiz: { questions: [{ prompt: 'Bad', type: 'not a valid id' }] }
  });
  await assert.rejects(invalidQuestionId.validate());

  const invalidTemplate = new StageTemplate({
    owner: new mongoose.Types.ObjectId(), name: 'Bad', type: 'unsupported'
  });
  await assert.rejects(invalidTemplate.validate());
});

test('recipient stage serialization strips answer keys recursively and marks unsupported grading for review', () => {
  const raw = {
    _id: new mongoose.Types.ObjectId(),
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    quiz: { questions: [{
      type: 'pair_matching',
      answer: { left: 'a', right: 'b' },
      acceptedAnswers: ['a:b'],
      correctAnswer: 'secret',
      title: 'Match the pairs'
    }] },
    experience: {
      blocks: [{
        type: 'content',
        answer: 'hidden',
        acceptedAnswers: ['hidden too'],
        content: { correctAnswers: ['still hidden'] }
      }]
    }
  };
  const response = app.locals.stageForResponse({ toObject: () => raw }, true);
  assert.equal(String(response._id), String(raw._id));
  assert.equal(response.createdAt.toISOString(), raw.createdAt.toISOString());
  assert.equal(response.quiz.questions[0].answer, undefined);
  assert.equal(response.quiz.questions[0].acceptedAnswers, undefined);
  assert.equal(response.quiz.questions[0].correctAnswer, undefined);
  assert.equal(response.quiz.questions[0].gradingMode, 'manual');
  assert.equal(response.quiz.questions[0].requiresManualReview, true);
  assert.equal(response.experience.blocks[0].answer, undefined);
  assert.equal(response.experience.blocks[0].acceptedAnswers, undefined);
  assert.equal(response.experience.blocks[0].content.correctAnswers, undefined);
});
