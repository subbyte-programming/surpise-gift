function averageRating(progressRows) {
  const ratings = progressRows.map(row => Number(row.rating)).filter(rating => Number.isFinite(rating) && rating >= 1);
  if (!ratings.length) return 0;
  return Math.round((ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length) * 10) / 10;
}

function buildCelebration(journey, journeyProgress, chapterRows) {
  const config = journey.completionExperience && typeof journey.completionExperience === 'object'
    ? journey.completionExperience
    : {};
  return {
    title: config.title || 'You did it, Arisha ❤️',
    finalMessage: config.finalMessage || 'Every moment of this journey was made with love, just for you.',
    mediaUrl: config.mediaUrl || null,
    certificateUrl: config.certificateUrl || null,
    allowRevisit: config.allowRevisit !== false,
    showRecap: config.showRecap !== false,
    enableConfetti: config.enableConfetti !== false,
    footerNote: config.footerNote || 'Made with love, for Arisha ❤️',
    recap: {
      chapters: chapterRows,
      startedAt: journeyProgress.startedAt || null,
      completedAt: journeyProgress.completedAt || null,
      averageRating: averageRating(chapterRows)
    }
  };
}

module.exports = { averageRating, buildCelebration };
