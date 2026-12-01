function validateRating(body) {
  const stars = Number(body?.stars);
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
    return { valid: false, message: 'Stars must be a whole number from 1 to 5' };
  }
  if (typeof body?.feedback === 'string' && body.feedback.length > 2000) {
    return { valid: false, message: 'Feedback must be 2,000 characters or fewer' };
  }
  if (typeof body?.favoritePart === 'string' && body.favoritePart.length > 200) {
    return { valid: false, message: 'Favorite part must be 200 characters or fewer' };
  }
  return { valid: true, stars };
}

function formatRating(progress, fallbackAt) {
  if (!progress?.rating) return null;
  return {
    stars: progress.rating,
    emoji: progress.emoji || null,
    favoritePart: progress.favoritePart || '',
    feedback: progress.feedback || '',
    ratedAt: progress.ratedAt || fallbackAt || null
  };
}

module.exports = { validateRating, formatRating };
