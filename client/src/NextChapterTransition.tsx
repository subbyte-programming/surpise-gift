import { useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { ArrowRight, Sparkles } from 'lucide-react'

export default function NextChapterTransition({ lastChapter, onNext }: { lastChapter: boolean; onNext: () => Promise<void> }) {
  const reduceMotion = useReducedMotion()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  async function next() {
    setLoading(true)
    setError('')
    try { await onNext() }
    catch (message: any) { setError(typeof message === 'string' ? message : 'One little thing needs attention before we move on ❤️') }
    finally { setLoading(false) }
  }

  return <motion.section className="chapter-phase-screen transition-phase" initial={reduceMotion ? false : { opacity: 0, scale: 1.03 }} animate={{ opacity: 1, scale: 1 }}>
    <Sparkles aria-hidden="true" />
    <h1>Ready for another little surprise? ✨</h1>
    {error && <p className="chapter-phase-error" role="alert">{error}</p>}
    <motion.button className="gold-button next-chapter-button" type="button" disabled={loading} onClick={() => void next()} whileHover={reduceMotion ? undefined : { scale: 1.04 }} whileTap={reduceMotion ? undefined : { scale: .96 }}>{loading ? 'Opening…' : lastChapter ? 'Finish the Journey ✨' : 'Next Chapter'} {!loading && <ArrowRight />}</motion.button>
  </motion.section>
}
