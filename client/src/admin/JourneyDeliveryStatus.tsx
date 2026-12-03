import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api'
import ChapterUnlockAudit from './ChapterUnlockAudit'

type JourneyStatus = {
  _id: string
  title: string
  status: string
  publicationStatus?: string
  published: boolean
  hasActiveQr: boolean
  verifiedRecipientCount: number
  chapterCount: number
  completedChapterCount: number
  inProgress: boolean
  completed: boolean
  pipeline: Array<{ key: string; label: string; complete: boolean; reason: string | null }>
}

type DeliveryData = {
  journeys: JourneyStatus[]
  summary: { total: number; published: number; drafts: number; activeQrs: number; cancelledQrs: number; verifiedRecipients: number }
}

export default function JourneyDeliveryStatus() {
  const [data, setData] = useState<DeliveryData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [confirmFixAll, setConfirmFixAll] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<JourneyStatus | null>(null)
  const [deleteConfirmation, setDeleteConfirmation] = useState('')
  const [busyJourney, setBusyJourney] = useState('')
  const [fixingAll, setFixingAll] = useState(false)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const { data: response } = await api.get('/admin/delivery-status')
      setData(response)
      setError('')
    } catch (requestError: any) {
      setError(requestError.response?.data?.message || 'Could not load journey delivery status.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  async function publishJourney(journey: JourneyStatus) {
    setBusyJourney(journey._id)
    setMessage('')
    try {
      await api.patch(`/admin/journey/${journey._id}/status`, { status: 'published' })
      setMessage(`${journey.title} is now published.`)
      await refresh()
    } catch (requestError: any) {
      setError(requestError.response?.data?.message || `Could not publish ${journey.title}.`)
    } finally {
      setBusyJourney('')
    }
  }

  async function setJourneyStatus(journey: JourneyStatus, status: 'active' | 'paused') {
    setBusyJourney(journey._id)
    setError('')
    setMessage('')
    try {
      await api.patch(`/admin/journey/${journey._id}/status`, { status })
      setMessage(`${journey.title} ${status === 'paused' ? 'is paused' : 'is active again'}.`)
      await refresh()
    } catch (requestError: any) {
      setError(requestError.response?.data?.message || `Could not ${status === 'paused' ? 'pause' : 'resume'} ${journey.title}.`)
    } finally {
      setBusyJourney('')
    }
  }

  async function deleteJourney() {
    if (!deleteTarget || deleteConfirmation.trim() !== deleteTarget.title) return
    setBusyJourney(deleteTarget._id)
    setError('')
    setMessage('')
    try {
      await api.delete(`/admin/journeys/${deleteTarget._id}`)
      setMessage(`${deleteTarget.title} and its chapters, invitations, progress, and private media were permanently deleted.`)
      setDeleteTarget(null)
      setDeleteConfirmation('')
      await refresh()
    } catch (requestError: any) {
      setError(requestError.response?.data?.message || `Could not delete ${deleteTarget.title}.`)
    } finally {
      setBusyJourney('')
    }
  }

  async function fixAllDrafts() {
    setFixingAll(true)
    setError('')
    setMessage('')
    try {
      const { data: result } = await api.post('/admin/journeys/publish-drafts')
      setMessage(`${result.publishedCount} draft journey(s) published. ${result.skippedWithoutChapters} without chapters were left as drafts.`)
      setConfirmFixAll(false)
      await refresh()
    } catch (requestError: any) {
      setError(requestError.response?.data?.message || 'Could not publish the eligible draft journeys.')
    } finally {
      setFixingAll(false)
    }
  }

  const summary = data?.summary || { total: 0, published: 0, drafts: 0, activeQrs: 0, cancelledQrs: 0, verifiedRecipients: 0 }

  return <main className="qr-page delivery-page">
    <header className="qr-page-heading">
      <div><span className="eyebrow">TRANSPARENT JOURNEY WORKFLOW</span><h1>Journey Delivery Status</h1><p>See exactly what is ready, what is waiting, and what needs attention before Arisha can enter.</p></div>
      <div className="qr-heading-actions"><Link className="qr-secondary-button" to="/admin/qr">Manage QR invitations</Link>{summary.drafts > 0 && <button className="qr-primary-button" type="button" onClick={() => setConfirmFixAll(true)}>Fix All Drafts</button>}</div>
    </header>
    {error && <p className="qr-error" role="alert">{error}</p>}
    {message && <p className="qr-notice" role="status">{message}</p>}
    <section className="qr-summary-grid" aria-label="Delivery summary">
      <article><span>Total journeys</span><strong>{summary.total}</strong></article>
      <article><span>Published</span><strong>{summary.published}</strong></article>
      <article><span>Drafts</span><strong>{summary.drafts}</strong></article>
      <article><span>Active QRs</span><strong>{summary.activeQrs}</strong></article>
      <article><span>Cancelled QRs</span><strong>{summary.cancelledQrs}</strong></article>
      <article><span>Verified recipients</span><strong>{summary.verifiedRecipients}</strong></article>
    </section>
    {loading && <p className="qr-empty" role="status">Checking each delivery step…</p>}
    {!loading && data?.journeys.map(journey => <article className="delivery-journey-card" key={journey._id}>
      <div className="delivery-journey-heading">
        <div><span className="eyebrow">{journey.completed ? '🏆 COMPLETED JOURNEY' : journey.published ? 'LIVE JOURNEY' : journey.status === 'paused' ? 'PAUSED JOURNEY' : 'DRAFT JOURNEY'}</span><h2>{journey.title}</h2><p>{journey.chapterCount} chapter(s) · {journey.verifiedRecipientCount} verified recipient(s) · {journey.completedChapterCount} completed chapter(s)</p></div>
        <div className="journey-admin-actions">
          <Link className="qr-secondary-button" to={`/admin/qr?journeyId=${encodeURIComponent(journey._id)}`}>View its QRs</Link>
          {journey.status === 'active' && <button className="qr-secondary-button" type="button" disabled={busyJourney === journey._id} onClick={() => void setJourneyStatus(journey, 'paused')}>{busyJourney === journey._id ? 'Saving…' : 'Pause journey'}</button>}
          {journey.status === 'paused' && <button className="qr-secondary-button" type="button" disabled={busyJourney === journey._id} onClick={() => void setJourneyStatus(journey, 'active')}>{busyJourney === journey._id ? 'Saving…' : 'Resume journey'}</button>}
          <button className="qr-danger-button" type="button" disabled={busyJourney === journey._id} onClick={() => { setDeleteTarget(journey); setDeleteConfirmation('') }}>Delete journey</button>
        </div>
      </div>
      <ol className="delivery-pipeline" aria-label={`Delivery pipeline for ${journey.title}`}>
        {journey.pipeline.map((step, index) => {
          const action = step.key === 'published' && !step.complete
            ? <button className="delivery-step-action" disabled={busyJourney === journey._id} onClick={() => void publishJourney(journey)}>{busyJourney === journey._id ? 'Publishing…' : journey.status === 'paused' ? 'Activate' : 'Publish Now'}</button>
            : step.key === 'qrReady' && !step.complete
              ? <Link className="delivery-step-action" to={`/admin/qr?journeyId=${encodeURIComponent(journey._id)}`}>Generate</Link>
              : step.key === 'verified' && !step.complete && journey.hasActiveQr
                ? <Link className="delivery-step-action" to={`/admin/qr?journeyId=${encodeURIComponent(journey._id)}&status=active`}>View QR</Link>
                : step.key === 'inProgress' && step.complete
                  ? <Link className="delivery-step-action" to={`/admin/preview?journeyId=${encodeURIComponent(journey._id)}`}>View journey</Link>
                  : step.key === 'verified' && step.complete
                    ? <Link className="delivery-step-action" to={`/admin/qr?journeyId=${encodeURIComponent(journey._id)}&status=used`}>View verification</Link>
                    : null
          return <li className={step.complete ? 'complete' : 'pending'} key={step.key}>
            <span className="delivery-step-number">{step.complete ? '✓' : index === 1 && journey.status === 'paused' ? '!' : '…'}</span>
            <b>{index + 1}. {step.label}</b>
            {!step.complete && step.reason && <small>{step.reason}</small>}
            {action}
          </li>
        })}
      </ol>
    </article>)}
    {!loading && !data?.journeys.length && <p className="qr-empty">No journeys yet. Create a journey in the admin studio first.</p>}
    {data?.journeys.length ? <ChapterUnlockAudit journeys={data.journeys.map(({ _id, title }) => ({ _id, title }))} /> : null}
    {confirmFixAll && <div className="qr-modal-backdrop" role="presentation"><section className="qr-confirm-modal" role="alertdialog" aria-modal="true" aria-labelledby="fix-all-heading"><span className="eyebrow">CONFIRM PUBLISHING</span><h2 id="fix-all-heading">Publish eligible drafts?</h2><p>This publishes every draft journey that has at least one chapter. Draft journeys without chapters will remain drafts. You can unpublish any journey later.</p><div className="qr-action-row"><button className="qr-secondary-button" type="button" onClick={() => setConfirmFixAll(false)} disabled={fixingAll}>Cancel</button><button className="qr-primary-button" type="button" onClick={() => void fixAllDrafts()} disabled={fixingAll}>{fixingAll ? 'Publishing…' : 'Publish eligible drafts'}</button></div></section></div>}
    {deleteTarget && <div className="qr-modal-backdrop" role="presentation"><section className="qr-confirm-modal" role="alertdialog" aria-modal="true" aria-labelledby="delete-journey-heading"><span className="eyebrow">PERMANENT DELETION</span><h2 id="delete-journey-heading">Delete “{deleteTarget.title}”?</h2><p>This permanently removes the journey, chapters, QR invitations, recipient progress, submissions, conversations, and private media from Cloudinary. Recipient user accounts remain. This action cannot be undone. Type the journey title to confirm.</p><label className="delete-journey-confirm-label">Journey title<input autoComplete="off" value={deleteConfirmation} onChange={event => setDeleteConfirmation(event.target.value)} /></label><div className="qr-action-row"><button className="qr-secondary-button" type="button" disabled={busyJourney === deleteTarget._id} onClick={() => { setDeleteTarget(null); setDeleteConfirmation('') }}>Keep journey</button><button className="qr-danger-button" type="button" disabled={busyJourney === deleteTarget._id || deleteConfirmation.trim() !== deleteTarget.title} onClick={() => void deleteJourney()}>{busyJourney === deleteTarget._id ? 'Deleting…' : 'Delete permanently'}</button></div></section></div>}
  </main>
}
