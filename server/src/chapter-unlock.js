function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function getChapterBlocks(stage) {
  const configured = stage?.experience?.blocks?.filter(block => block.enabled !== false);
  if (configured?.length) return configured;
  const blocks = [];
  if (stage?.letter?.paragraphs?.length) {
    blocks.push({
      id: 'letter',
      type: 'romantic_letter',
      title: stage.letter.heading || 'A letter for you',
      body: stage.letter.paragraphs.join('\n'),
      required: true,
      optional: false,
      config: {}
    });
  }
  for (const [index, question] of (stage?.quiz?.questions || []).entries()) {
    blocks.push({
      id: `quiz-question-${index + 1}`,
      type: 'interactive_quiz',
      title: question.prompt || question.title || `Question ${index + 1}`,
      body: question.description || '',
      required: true,
      optional: false,
      config: {
        options: question.options || [],
        ...(question.type === 'multiple_correct' ? { mode: 'multi' } : {}),
        questionIndex: index
      }
    });
  }
  if (blocks.length) return blocks;
  return [{ id: 'completion', type: 'completion_screen', required: false, optional: true, config: {} }];
}

function getRequiredBlockIds(stage) {
  const blocks = getChapterBlocks(stage);
  return [...new Set([
    ...(stage?.completionRules?.requiredBlockIds || []).filter(Boolean),
    ...blocks.filter(block => block.required === true || block.config?.required === true).map(block => block.id).filter(Boolean)
  ])];
}

function evaluateChapterCompletion(stage, progress) {
  const missing = [];
  const completedIds = progress?.completedBlockIds || [];
  for (const id of getRequiredBlockIds(stage)) {
    if (!completedIds.includes(id)) missing.push(id);
  }

  if (stage?.completionRules?.ratingRequired && !progress?.rating) missing.push('rating');

  const approvalRequired = stage?.completionRules?.requireApproval === true
    || stage?.completionRules?.requireCreatorApproval === true;
  if (approvalRequired) {
    const requiredUploads = Number(stage?.completionRules?.requiredUploads ?? stage?.requiredUploads ?? 0);
    const uploadRefs = isRecord(progress?.uploadRefs) ? progress.uploadRefs : {};
    const uploads = Object.values(uploadRefs);
    const approved = uploads.filter(upload => upload?.status === 'approved').length;
    if (requiredUploads > approved
      || uploads.some(upload => ['pending', 'rejected'].includes(upload?.status))) {
      missing.push('upload-approval');
    }
  }

  return { complete: missing.length === 0, missing };
}

function isPublishedJourney(journey) {
  const active = ['active', 'completed'].includes(journey?.status);
  if (!active) return false;

  if (journey?.publicationStatus === 'published') return ['active', 'completed'].includes(journey.status);
  return !journey?.publicationStatus;
}

module.exports = {
  evaluateChapterCompletion,
  getChapterBlocks,
  getRequiredBlockIds,
  isPublishedJourney
};
