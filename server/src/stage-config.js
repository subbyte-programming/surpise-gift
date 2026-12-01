function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeQuizConfig(quiz) {
  if (!isRecord(quiz) || !Array.isArray(quiz.questions)) return quiz;

  const normalized = { ...quiz };
  const settings = isRecord(quiz.settings) ? { ...quiz.settings } : {};
  const settingNames = ['enableHints', 'shuffleQuestions', 'completionMessage'];
  const hasFlatSettings = settingNames.some(name => quiz[name] !== undefined);

  for (const name of settingNames) {
    if (settings[name] === undefined && quiz[name] !== undefined) settings[name] = quiz[name];
    delete normalized[name];
  }
  if (isRecord(quiz.settings) || hasFlatSettings) normalized.settings = settings;

  normalized.questions = quiz.questions.map(question => {
    if (!isRecord(question)) return question;
    const { id, ...persistedQuestion } = question;
    if (persistedQuestion.difficulty === 'gentle') persistedQuestion.difficulty = 'easy';
    if (persistedQuestion.difficulty === 'playful') persistedQuestion.difficulty = 'medium';
    if (persistedQuestion.difficulty === 'mysterious') persistedQuestion.difficulty = 'hard';
    return persistedQuestion;
  });

  return normalized;
}

function normalizeStageConfig(config) {
  if (!isRecord(config)) return config;

  const normalized = { ...config };
  if (isRecord(normalized.letter)) {
    const letter = { ...normalized.letter };
    delete letter.imageMediaId;
    delete letter.imageUrl;
    normalized.letter = letter;
  }
  if (isRecord(normalized.quiz)) normalized.quiz = normalizeQuizConfig(normalized.quiz);

  return normalized;
}

module.exports = { normalizeQuizConfig, normalizeStageConfig };
