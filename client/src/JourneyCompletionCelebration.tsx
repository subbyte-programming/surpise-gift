import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { motion, useReducedMotion } from 'framer-motion'
import { ArrowLeft, Download, RotateCcw, Share2, Star } from 'lucide-react'
import { api } from './api'

export default function JourneyCompletionCelebration() {
  const { journeyId = '' } = useParams()
  const navigate = useNavigate()
  const reduceMotion = useReducedMotion()
  const [data, setData] = useState<any>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    api.get(`/recipient/journeys/${journeyId}/celebration`)
      .then(({ data }) => { if (active) setData(data) })
      .catch((err: any) => { if (active) setError(err.response?.data?.message || 'The celebration is being kept private for a little longer.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [journeyId])

  async function revisit() {
    try {
      await api.post(`/recipient/journeys/${journeyId}/revisit`)
      navigate(`/recipient/journey/${journeyId}/revisit`)
    } catch (err: any) {
      setError(err.response?.data?.message || 'This journey can no longer be revisited.')
    }
  }

  async function share() {
    const url = data?.certificateUrl || window.location.href
    if (navigator.share) await navigator.share({ title: data?.title || 'Our journey', url })
  }

  if (loading) return <main className="celebration-page"><p>Opening your little film…</p></main>
  if (error) return <main className="celebration-page"><p className="celebration-error" role="alert">{error}</p><button className="gold-button" type="button" onClick={() => navigate(`/recipient?journeyId=${journeyId}`)}>Back to my journeys</button></main>

  const recap = data?.recap || {}
  return <main className="celebration-page">
    {!reduceMotion && data.enableConfetti !== false && <div className="celebration-particles" aria-hidden="true">{Array.from({ length: 26 }).map((_, index) => <i key={index} />)}</div>}
    <motion.section className="celebration-hero" initial={reduceMotion ? false : { opacity: 0, scale: .96 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: reduceMotion ? 0 : .7 }}>
      <span>YOUR JOURNEY IS COMPLETE</span>
      <h1>{data.title || 'You did it, Arisha ❤️'}</h1>
      <p>{data.finalMessage || 'Every moment of this journey was made with love, just for you.'}</p>
    </motion.section>

    {data.showRecap !== false && <section className="celebration-recap" aria-label="Journey recap">
      <div className="panel-heading"><div><span>YOUR BEAUTIFUL TIMELINE</span><h2>Every little chapter</h2></div><b>{recap.averageRating ? `${recap.averageRating} / 5` : ''}</b></div>
      <ol>{(recap.chapters || []).map((chapter: any, index: number) => <li key={chapter.chapterId}><span>{String(index + 1).padStart(2, '0')}</span><div><h3>{chapter.title}</h3>{chapter.completedAt && <small>{new Date(chapter.completedAt).toLocaleDateString()}</small>}<div className="recap-rating">{chapter.rating ? [1,2,3,4,5].map(star => <Star key={star} size={14} fill={star <= chapter.rating.stars ? 'currentColor' : 'none'} />) : null}{chapter.rating?.emoji && <b>{chapter.rating.emoji}</b>}</div></div><button type="button" onClick={() => navigate(`/recipient/journey/${journeyId}/chapter/${chapter.chapterId}?readOnly=true`)}>Revisit</button></li>)}</ol>
    </section>}

    {data.mediaUrl && <section className="celebration-media"><span>YOUR FINAL MEMORY</span><video src={data.mediaUrl} controls playsInline preload="metadata" controlsList="nodownload" /></section>}

    {data.certificateUrl && <section className="celebration-certificate"><span>CERTIFICATE OF COMPLETION</span><h2>A journey completed with love</h2><a className="gold-button" href={data.certificateUrl} target="_blank" rel="noreferrer"><Download /> Download certificate</a><button className="small-button" type="button" onClick={() => void share()}><Share2 /> Share</button></section>}

    <footer className="celebration-actions">
      {data.allowRevisit !== false && <button className="gold-button" type="button" onClick={() => void revisit()}><RotateCcw /> Revisit this journey ❤️</button>}
      <button className="small-button" type="button" onClick={() => navigate(`/recipient?journeyId=${journeyId}`)}><ArrowLeft /> Back to my journeys</button>
      <small>{data.footerNote || 'Made with love, for Arisha ❤️'}</small>
    </footer>
  </main>
}
