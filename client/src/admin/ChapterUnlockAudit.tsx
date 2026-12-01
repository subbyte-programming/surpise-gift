import { useEffect, useState } from 'react'
import { api } from '../api'

type JourneyOption = { _id: string; title: string }
type UnlockAuditRecord = {
  _id: string
  reason: string
  unlockedAt: string
  expiresAt: string
  usedAt?: string
  recipientId?: { name?: string; email?: string }
  journeyId?: { title?: string }
  chapterId?: { number?: number; title?: string }
  invitationId?: { label?: string; level?: string }
}

export default function ChapterUnlockAudit({ journeys }: { journeys: JourneyOption[] }) {
  const [journeyId, setJourneyId] = useState('')
  const [records, setRecords] = useState<UnlockAuditRecord[]>([])
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    api.get('/admin/audit/chapter-unlocks', journeyId ? { params: { journeyId } } : undefined)
      .then(({ data }) => {
        if (!active) return
        setRecords(data.unlocks || [])
        setError('')
      })
      .catch((requestError: any) => {
        if (active) setError(requestError.response?.data?.message || 'Could not load chapter unlock audit records.')
      })
    return () => { active = false }
  }, [journeyId])

  return <section className="qr-panel" id="chapter-unlock-audit">
    <div className="qr-section-heading">
      <div><span className="eyebrow">AUDIT TRAIL</span><h2>Special chapter unlocks</h2><p>Chapter QR exceptions are recipient-specific and expire automatically.</p></div>
      <label className="qr-filter">Filter journey<select value={journeyId} onChange={event => setJourneyId(event.target.value)}><option value="">All journeys</option>{journeys.map(journey => <option key={journey._id} value={journey._id}>{journey.title}</option>)}</select></label>
    </div>
    {error && <p className="qr-error" role="alert">{error}</p>}
    {records.length ? <div className="qr-audit-list">{records.map(record => <article className="qr-audit-item" key={record._id}>
      <div><b>{record.chapterId?.title || 'Chapter'}</b><small>{record.journeyId?.title || 'Journey'} · {record.reason === 'special_qr' ? 'Special QR' : record.reason}</small></div>
      <div><b>{record.recipientId?.name || 'Recipient'}</b><small>{record.recipientId?.email || 'Verified account'}</small></div>
      <div><b>{new Date(record.unlockedAt).toLocaleString()}</b><small>Expires {new Date(record.expiresAt).toLocaleString()}</small></div>
      <span className={`qr-status-badge ${record.expiresAt && new Date(record.expiresAt) > new Date() ? 'ready' : 'expired'}`}>{record.usedAt ? 'Opened' : 'Issued'}</span>
    </article>)}</div> : !error && <p className="qr-empty">No special chapter unlocks have been issued.</p>}
  </section>
}
