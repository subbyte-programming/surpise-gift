import { useEffect, useState } from 'react'
import { api } from '../api'

type PreviewStage = {
  _id: string
  number: number
  title: string
  subtitle?: string
  instructions?: string
  status: string
  experience?: { blocks?: Array<{ id: string; type: string; title?: string; body?: string; enabled?: boolean }> }
  letter?: { heading?: string; paragraphs?: string[] }
}

interface RecipientPreviewModalProps {
  journeyId: string
  chapterId?: string
  bypassSequentialUnlock?: boolean
  onClose: () => void
}

export default function RecipientPreviewModal({ journeyId, chapterId, bypassSequentialUnlock = false, onClose }: RecipientPreviewModalProps) {
  const [journey, setJourney] = useState<{ title: string; recipientName: string } | null>(null)
  const [stages, setStages] = useState<PreviewStage[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    api.get(`/admin/journey/${encodeURIComponent(journeyId)}/preview`)
      .then(({ data }) => {
        if (!active) return
        setJourney(data.journey)
        setStages(data.stages || [])
      })
      .catch((requestError: any) => {
        if (active) setError(requestError.response?.data?.message || 'Could not load a safe recipient preview.')
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [journeyId])

  const selectedStage = stages.find(stage => stage._id === chapterId)
    || stages.find(stage => ['active', 'completed'].includes(stage.status))
    || stages[0]

  return <div className="qr-modal-backdrop" role="presentation">
    <section className="recipient-preview-modal" role="dialog" aria-modal="true" aria-labelledby="recipient-preview-title">
      <button className="qr-modal-close" type="button" onClick={onClose} aria-label="Close recipient preview">×</button>
      <span className="eyebrow">READ-ONLY RECIPIENT PREVIEW</span>
      <h2 id="recipient-preview-title">{journey?.title || 'Journey preview'}</h2>
      <p className="qr-help">This mock view does not scan an invitation or save recipient progress.</p>
      {bypassSequentialUnlock && <p className="qr-notice">This special chapter QR grants access to this chapter only. Later chapters remain locked until earned normally.</p>}
      {loading && <p role="status">Loading the recipient experience…</p>}
      {error && <p className="qr-error" role="alert">{error}</p>}
      {!loading && !error && selectedStage && <article className="recipient-preview-card">
        <span>FOR {journey?.recipientName || 'YOUR RECIPIENT'}</span>
        <small>CHAPTER {String(selectedStage.number).padStart(2, '0')} · {bypassSequentialUnlock ? 'SPECIAL QR ACCESS' : selectedStage.status.toUpperCase()}</small>
        <h3>{selectedStage.title}</h3>
        {selectedStage.subtitle && <p>{selectedStage.subtitle}</p>}
        {selectedStage.instructions && <p>{selectedStage.instructions}</p>}
        {selectedStage.letter?.heading && <h4>{selectedStage.letter.heading}</h4>}
        {selectedStage.letter?.paragraphs?.slice(0, 2).map((paragraph, index) => <p key={index}>{paragraph}</p>)}
        {selectedStage.experience?.blocks?.length ? <ul>{selectedStage.experience.blocks.filter(block => block.enabled !== false).map(block => <li key={block.id}>{block.title || block.type}</li>)}</ul> : null}
        <button className="qr-primary-button" type="button" disabled>Continue (preview only)</button>
      </article>}
      {!loading && !error && !selectedStage && <p className="qr-empty">This journey does not have any chapters yet.</p>}
      <button className="qr-secondary-button" type="button" onClick={onClose}>Close preview</button>
    </section>
  </div>
}
