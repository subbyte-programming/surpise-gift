import { useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { Star } from 'lucide-react'

type RatingSettings = {
  starOnly?: boolean
  feedbackRequired?: boolean
  favoritePartRequired?: boolean
  promptText?: string
  emojiEnabled?: boolean
}

export default function ChapterRatingScreen({ settings, onSubmit, onError }: { settings?: RatingSettings; onSubmit: (value: { stars: number; emoji?: string; favoritePart?: string; feedback?: string }) => Promise<void>; onError?: (message: string) => void }) {
  const reduceMotion = useReducedMotion()
  const [stars, setStars] = useState(0)
  const [emoji, setEmoji] = useState('')
  const [favoritePart, setFavoritePart] = useState('')
  const [feedback, setFeedback] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const starOnly = Boolean(settings?.starOnly)

  async function submit() {
    if (!stars) return
    if (settings?.favoritePartRequired && !favoritePart.trim()) {
      setError('Tell me one little favorite moment first ❤️')
      return
    }
    if (settings?.feedbackRequired && !feedback.trim()) {
      setError('A tiny feeling is enough — share a little thought ❤️')
      return
    }
    setLoading(true)
    setError('')
    try {
      await onSubmit({
        stars,
        ...(!starOnly ? { emoji: emoji || undefined, favoritePart, feedback } : {})
      })
    } catch {
      const message = 'Your feelings could not be saved. Please try once more ❤️'
      setError(message)
      onError?.(message)
    } finally {
      setLoading(false)
    }
  }

  return <motion.section className="chapter-phase-screen rating-phase" initial={reduceMotion ? false : { opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>
    <span>BEFORE WE MOVE ON, ARISHA… ❤️</span>
    <h1>{settings?.promptText || 'How did this little chapter feel?'}</h1>
    <div className="chapter-star-row" aria-label="Choose a rating">
      {[1, 2, 3, 4, 5].map(star => <motion.button type="button" key={star} aria-label={`${star} stars`} whileHover={reduceMotion ? undefined : { scale: 1.12 }} whileTap={reduceMotion ? undefined : { scale: .82 }} onClick={() => setStars(star)}><Star size={42} fill={star <= stars ? 'currentColor' : 'none'} /></motion.button>)}
    </div>
    {!starOnly && settings?.emojiEnabled !== false && <div className="chapter-emoji-row" aria-label="Emoji reaction">{['😍', '🥹', '😊', '😌', '🥰'].map(item => <button type="button" className={emoji === item ? 'selected' : ''} key={item} onClick={() => setEmoji(item)}>{item}</button>)}</div>}
    {!starOnly && <><label>What was your favorite part? (optional)<input value={favoritePart} maxLength={200} onChange={event => setFavoritePart(event.target.value)} /></label><label>Your little feedback (optional)<textarea value={feedback} maxLength={2000} onChange={event => setFeedback(event.target.value)} /><small>{feedback.length}/2000</small></label></>}
    {error && <p className="chapter-phase-error" role="alert">{error}</p>}
    <button className="gold-button" type="button" disabled={!stars || loading} onClick={() => void submit()}>{loading ? 'Saving your feelings…' : 'Save my feelings ❤️'}</button>
  </motion.section>
}
