import { useEffect } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { Sparkles } from 'lucide-react'

export default function ChapterCompleteScreen({ chapterTitle, message, onContinue }: { chapterTitle: string; message?: string; onContinue: () => void }) {
  const reduceMotion = useReducedMotion()
  useEffect(() => {
    const timer = window.setTimeout(onContinue, 2200)
    return () => window.clearTimeout(timer)
  }, [onContinue])
  return <motion.section className="chapter-phase-screen complete-phase" initial={reduceMotion ? false : { opacity: 0, scale: .96 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: reduceMotion ? 0 : .55 }}>
    {!reduceMotion && <div className="chapter-confetti" aria-hidden="true">{Array.from({ length: 18 }).map((_, index) => <i key={index} />)}</div>}
    <Sparkles aria-hidden="true" />
    <span>CHAPTER COMPLETE</span>
    <h1>One beautiful chapter completed, Arisha! ❤️</h1>
    <h2>{chapterTitle}</h2>
    <p>{message || 'Every little moment brought you closer to the next surprise.'}</p>
    <button className="gold-button" type="button" onClick={onContinue}>Continue <span aria-hidden="true">→</span></button>
  </motion.section>
}
