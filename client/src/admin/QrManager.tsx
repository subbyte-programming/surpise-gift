import { useCallback, useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { api } from '../api'
import ChapterUnlockAudit from './ChapterUnlockAudit'
import QrGenerateModal from './QrGenerateModal'
import RecipientPreviewModal from './RecipientPreviewModal'
import { createInvitationCardSvg, downloadInvitationCardPng } from './qr-utils'

type JourneyOption = { _id: string; title: string; recipientName?: string; status: string; publicationStatus?: string }
type Invitation = {
  _id: string
  journey?: JourneyOption | string
  chapterId?: { _id: string; title: string; number: number } | string | null
  level?: 'journey' | 'chapter'
  label?: string
  status?: 'active' | 'cancelled' | 'revoked' | 'used' | 'expired'
  qrUrl?: string | null
  qrDataUrl?: string | null
  canRegenerateQr?: boolean
  bypassSequentialUnlock?: boolean
  expiresAt?: string
  createdAt?: string
  usedAt?: string
  maxScans?: number | null
  scanCount?: number
  scans?: Array<{ at: string; device: string }>
  verifiedRecipient?: { name?: string } | string
}

type PrivateCodeResult = { id: string; label: string; code: string; cardSvg: string }

function getInvitationStatus(invitation: Invitation) {
  if (invitation.status === 'cancelled' || invitation.status === 'revoked') return 'cancelled'
  return invitation.status || 'active'
}

function getJourneyId(invitation: Invitation) {
  return typeof invitation.journey === 'string' ? invitation.journey : invitation.journey?._id || ''
}

function getChapterId(invitation: Invitation) {
  return typeof invitation.chapterId === 'string' ? invitation.chapterId : invitation.chapterId?._id || ''
}

export default function QrManager() {
  const location = useLocation()
  const params = new URLSearchParams(location.search)
  const initialJourneyId = params.get('journeyId') || ''
  const initialChapterId = params.get('chapterId') || ''
  const [journeyId, setJourneyId] = useState(initialJourneyId)
  const [status, setStatus] = useState(params.get('status') || '')
  const [level, setLevel] = useState('')
  const [generationContext, setGenerationContext] = useState({ journeyId: initialJourneyId, chapterId: initialChapterId })
  const [journeys, setJourneys] = useState<JourneyOption[]>([])
  const [invitations, setInvitations] = useState<Invitation[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [generateOpen, setGenerateOpen] = useState(false)
  const [cancelTarget, setCancelTarget] = useState<Invitation | null>(null)
  const [previewTarget, setPreviewTarget] = useState<Invitation | null>(null)
  const [qrTarget, setQrTarget] = useState<Invitation | null>(null)
  const [resetCodeTarget, setResetCodeTarget] = useState<Invitation | null>(null)
  const [privateCodeResult, setPrivateCodeResult] = useState<PrivateCodeResult | null>(null)
  const [busyCancel, setBusyCancel] = useState(false)
  const [busyResetCode, setBusyResetCode] = useState(false)
  const [message, setMessage] = useState('')

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const [deliveryResponse, invitationResponse] = await Promise.all([
        api.get('/admin/delivery-status'),
        api.get('/admin/invitations', {
          params: {
            ...(journeyId ? { journeyId } : {}),
            ...(status ? { status } : {}),
            ...(level ? { level } : {})
          }
        })
      ])
      setJourneys(deliveryResponse.data.journeys || [])
      setInvitations(invitationResponse.data.invitations || [])
      setError('')
    } catch (requestError: any) {
      setError(requestError.response?.data?.message || 'Could not load QR invitations.')
    } finally {
      setLoading(false)
    }
  }, [journeyId, level, status])

  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => {
    if (initialChapterId) setGenerateOpen(true)
  }, [initialChapterId])
  useEffect(() => {
    if (loading) return
    const search = new URLSearchParams(location.search)
    const invitationId = search.get('invitationId') || search.get('recordId')
    if (!invitationId) return
    const target = document.getElementById(`notification-target-${invitationId}`)
    if (!target) {
      setMessage('The linked invitation is no longer available. Showing the current invitation list.')
      return
    }
    const frame = window.requestAnimationFrame(() => {
      target.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        block: 'center'
      })
      target.classList.add('notification-highlight')
    })
    const timer = window.setTimeout(() => target.classList.remove('notification-highlight'), 2200)
    return () => {
      window.cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    }
  }, [invitations, loading, location.search])

  function openQrGenerator(context = { journeyId: journeyId || initialJourneyId, chapterId: initialChapterId }) {
    setGenerationContext(context)
    setGenerateOpen(true)
  }

  function createReplacementQr(invitation: Invitation) {
    setGenerationContext({ journeyId: getJourneyId(invitation), chapterId: getChapterId(invitation) })
    setGenerateOpen(true)
  }

  async function copyInvitationLink(invitation: Invitation) {
    if (!invitation.qrUrl) {
      setMessage('This older QR was saved before secure preview links were available. Generate a replacement to copy or download it.')
      return
    }
    try {
      await navigator.clipboard.writeText(invitation.qrUrl)
      setMessage('QR link copied. The private code is printed on the floral card.')
    } catch {
      setMessage('Clipboard access is unavailable. Use Preview QR and copy its invitation address manually.')
    }
  }

  async function cancelInvitation() {
    if (!cancelTarget) return
    setBusyCancel(true)
    setError('')
    try {
      await api.patch(`/admin/invitations/${cancelTarget._id}/cancel`)
      setMessage('Invitation cancelled. Its QR can no longer be used.')
      setCancelTarget(null)
      await refresh()
    } catch (requestError: any) {
      setError(requestError.response?.data?.message || 'Could not cancel this invitation.')
    } finally {
      setBusyCancel(false)
    }
  }

  async function resetPrivateCode() {
    if (!resetCodeTarget) return
    setBusyResetCode(true)
    setError('')
    try {
      const { data } = await api.post(`/admin/invitations/${resetCodeTarget._id}/verification-code/reset`)
      const journey = typeof resetCodeTarget.journey === 'string' ? null : resetCodeTarget.journey
      setPrivateCodeResult({
        id: resetCodeTarget._id,
        label: resetCodeTarget.label || (typeof resetCodeTarget.journey === 'string' ? 'Journey invitation' : resetCodeTarget.journey?.title || 'Journey invitation'),
        code: data.verificationCode,
        cardSvg: createInvitationCardSvg({
          recipientName: journey?.recipientName?.trim() || 'Arisha',
          headline: 'Heyy beautiful 😍',
          message: 'Ye apke liye',
          printedDate: '01.01.2027',
          qrPng: resetCodeTarget.qrDataUrl || '',
          verificationCode: data.verificationCode
        })
      })
      setResetCodeTarget(null)
    } catch (requestError: any) {
      setError(requestError.response?.data?.message || 'Could not reset this invitation code.')
    } finally {
      setBusyResetCode(false)
    }
  }

  async function copyPrivateCode() {
    if (!privateCodeResult) return
    try {
      await navigator.clipboard.writeText(privateCodeResult.code)
      setMessage('New private code copied. It is also printed on the updated floral invitation card.')
      setPrivateCodeResult(null)
    } catch {
      setError('Clipboard access is unavailable. Select and copy the code manually before closing this dialog.')
    }
  }

  return <main className="qr-page">
    <header className="qr-page-heading">
      <div><span className="eyebrow">PRIVATE ACCESS MANAGEMENT</span><h1>QR &amp; Invitations</h1><p>Generate, preview and manage journey or chapter invitations. Draft journeys can be prepared here and used after publishing.</p></div>
      <div className="qr-heading-actions"><Link className="qr-secondary-button" to="/admin/delivery">Journey Delivery Status</Link><button className="qr-primary-button" type="button" onClick={() => openQrGenerator()}>Generate New QR</button></div>
    </header>
    {error && <p className="qr-error" role="alert">{error}</p>}
    {message && <p className="qr-notice" role="status">{message}<button type="button" onClick={() => setMessage('')} aria-label="Dismiss message">×</button></p>}
    <section className="qr-filter-bar" aria-label="Invitation filters">
      <label>Journey<select value={journeyId} onChange={event => setJourneyId(event.target.value)}><option value="">All journeys</option>{journeys.map(journey => <option key={journey._id} value={journey._id}>{journey.title}</option>)}</select></label>
      <label>Status<select value={status} onChange={event => setStatus(event.target.value)}><option value="">All statuses</option><option value="active">Ready to Scan</option><option value="used">Already Scanned</option><option value="cancelled">Cancelled</option><option value="expired">Expired</option></select></label>
      <label>Level<select value={level} onChange={event => setLevel(event.target.value)}><option value="">All levels</option><option value="journey">Journey</option><option value="chapter">Chapter</option></select></label>
      <button className="qr-refresh-button" type="button" onClick={() => void refresh()}>Refresh list</button>
    </section>
    {loading && <p className="qr-empty" role="status">Loading your invitation records…</p>}
    {!loading && invitations.length ? <section className="qr-card-grid" aria-label="QR invitation cards">{invitations.map(invitation => {
      const invitationStatus = getInvitationStatus(invitation)
      const journeyName = typeof invitation.journey === 'string' ? 'Journey' : invitation.journey?.title || 'Journey'
      const chapter = typeof invitation.chapterId === 'string' ? null : invitation.chapterId
      const recipient = typeof invitation.verifiedRecipient === 'string' ? '' : invitation.verifiedRecipient?.name || ''
      const canCancel = invitationStatus === 'active'
      return <article className="qr-invitation-card" id={`notification-target-${invitation._id}`} key={invitation._id}>
        <div className="qr-card-image-wrap">{invitation.qrDataUrl ? <img src={invitation.qrDataUrl} alt={`QR code for ${invitation.label || journeyName}`} /> : <div className="qr-image-placeholder"><span aria-hidden="true">✿</span><b>Legacy QR</b><small>Replacement needed</small></div>}</div>
        <div className="qr-card-content">
          <div className="qr-card-title-row"><h2>{invitation.label || journeyName}</h2><span className={`qr-status-badge ${invitationStatus}`}>{invitationStatus === 'active' ? 'Ready to Scan' : invitationStatus === 'used' ? 'Already Scanned' : invitationStatus === 'cancelled' ? 'Cancelled' : 'Expired'}</span></div>
          {!invitation.qrDataUrl && <div className="qr-legacy-invitation-notice"><span className="eyebrow">LEGACY INVITATION</span><p>This saved QR image and private code cannot be recovered. Generate a replacement to get a new QR and printable floral card with a fresh code.</p><button className="qr-primary-button" type="button" onClick={() => createReplacementQr(invitation)}>Generate new QR + printable card</button></div>}
          <div className="qr-card-meta"><span className={`qr-level-badge ${invitation.level || 'journey'}`}>{invitation.level === 'chapter' ? 'CHAPTER QR' : 'JOURNEY QR'}</span><b>{journeyName}{chapter ? ` · Ch. ${chapter.number} ${chapter.title}` : ''}</b></div>
          <dl className="qr-card-details">
            <div><dt>Created</dt><dd>{invitation.createdAt ? new Date(invitation.createdAt).toLocaleString() : '—'}</dd></div>
            <div><dt>Expires</dt><dd>{invitation.expiresAt ? new Date(invitation.expiresAt).toLocaleString() : 'Never'}</dd></div>
            <div><dt>Scans</dt><dd>{invitation.scanCount ?? invitation.scans?.length ?? 0} / {invitation.maxScans || 'Unlimited'}</dd></div>
          </dl>
          {invitationStatus === 'used' && <p className="qr-scan-note">Scanned{recipient ? ` by ${recipient}` : ''}{invitation.usedAt ? ` on ${new Date(invitation.usedAt).toLocaleString()}` : ''}.</p>}
          {invitationStatus === 'cancelled' && <p className="qr-state-note">This invitation is cancelled. Older “revoked” records are shown with the same label.</p>}
          <div className="qr-card-actions">
            <button type="button" disabled={!invitation.qrDataUrl} onClick={() => invitation.qrDataUrl && setQrTarget(invitation)}>Preview QR</button>
            <button type="button" onClick={() => setPreviewTarget(invitation)}>Preview as Recipient</button>
            {invitation.qrDataUrl && <a href={invitation.qrDataUrl} download={`invitation-${invitation._id}.png`}>Download</a>}
            {invitation.qrUrl && <button type="button" onClick={() => void copyInvitationLink(invitation)}>Copy Link</button>}
            {canCancel && <button type="button" onClick={() => setResetCodeTarget(invitation)}>Reset Private Code</button>}
            {canCancel && <button className="cancel-invitation-button" type="button" onClick={() => setCancelTarget(invitation)}>Cancel Invitation</button>}
          </div>
        </div>
      </article>
    })}</section> : !loading && <p className="qr-empty">No invitations match these filters. Generate a QR for any journey or chapter.</p>}
    {journeys.length ? <ChapterUnlockAudit journeys={journeys.map(({ _id, title }) => ({ _id, title }))} /> : null}
    {generateOpen && <QrGenerateModal journeys={journeys} initialJourneyId={generationContext.journeyId || journeyId} initialChapterId={generationContext.chapterId} onClose={() => setGenerateOpen(false)} onCreated={() => void refresh()} />}
    {previewTarget && <RecipientPreviewModal journeyId={getJourneyId(previewTarget)} chapterId={typeof previewTarget.chapterId === 'string' ? previewTarget.chapterId : previewTarget.chapterId?._id} bypassSequentialUnlock={previewTarget.bypassSequentialUnlock} onClose={() => setPreviewTarget(null)} />}
    {qrTarget?.qrDataUrl && <div className="qr-modal-backdrop" role="presentation"><section className="qr-image-preview-modal" role="dialog" aria-modal="true" aria-label="QR code preview"><button className="qr-modal-close" type="button" onClick={() => setQrTarget(null)} aria-label="Close QR preview">×</button><h2>{qrTarget.label || 'Invitation QR'}</h2><img src={qrTarget.qrDataUrl} alt="Invitation QR code" /><p>This QR is included on the floral invitation card with its private access code.</p><button className="qr-primary-button" type="button" onClick={() => setQrTarget(null)}>Close preview</button></section></div>}
    {resetCodeTarget && <div className="qr-modal-backdrop" role="presentation"><section className="qr-confirm-modal" role="alertdialog" aria-modal="true" aria-labelledby="reset-code-heading"><span className="eyebrow">PRIVATE INVITATION</span><h2 id="reset-code-heading">Reset the private code?</h2><p>The old code will stop working immediately. The QR link will stay the same. We’ll show the new code and generate an updated printable card containing both. Anyone holding that card can use this invitation, so keep it private.</p><div className="qr-action-row"><button className="qr-secondary-button" type="button" disabled={busyResetCode} onClick={() => setResetCodeTarget(null)}>Keep current code</button><button className="qr-primary-button" type="button" disabled={busyResetCode} onClick={() => void resetPrivateCode()}>{busyResetCode ? 'Resetting…' : 'Reset private code'}</button></div></section></div>}
    {privateCodeResult && <div className="qr-modal-backdrop" role="presentation"><section className="qr-image-preview-modal" role="dialog" aria-modal="true" aria-labelledby="private-code-heading"><button className="qr-modal-close" type="button" onClick={() => setPrivateCodeResult(null)} aria-label="Close private code">×</button><span className="eyebrow">UPDATED INVITATION CARD</span><h2 id="private-code-heading">{privateCodeResult.label}</h2><img className="qr-invitation-card-preview" src={privateCodeResult.cardSvg} alt="Updated floral invitation card with QR and private access code" /><label className="qr-code-label">Private access code<input readOnly value={privateCodeResult.code} onFocus={event => event.currentTarget.select()} /></label><div className="qr-action-row"><button className="qr-secondary-button" type="button" onClick={() => downloadInvitationCardPng(privateCodeResult.cardSvg, `invitation-${privateCodeResult.id}.png`, setMessage)}>Download card PNG</button><a className="qr-secondary-button" href={privateCodeResult.cardSvg} download={`invitation-${privateCodeResult.id}.svg`}>Download SVG</a><button className="qr-secondary-button" type="button" onClick={() => setPrivateCodeResult(null)}>Close</button><button className="qr-primary-button" type="button" onClick={() => void copyPrivateCode()}>Copy code</button></div><p>Keep this card private: both the QR invitation and its verification code are printed on it.</p></section></div>}
    {cancelTarget && <div className="qr-modal-backdrop" role="presentation"><section className="qr-confirm-modal" role="alertdialog" aria-modal="true" aria-labelledby="cancel-invitation-heading"><span className="eyebrow">INVITATION CONTROL</span><h2 id="cancel-invitation-heading">Cancel this QR code?</h2><p>Arisha will no longer be able to use it. You can generate a new one anytime.</p><div className="qr-action-row"><button className="qr-secondary-button" type="button" disabled={busyCancel} onClick={() => setCancelTarget(null)}>Keep QR active</button><button className="qr-danger-button" type="button" disabled={busyCancel} onClick={() => void cancelInvitation()}>{busyCancel ? 'Cancelling…' : 'Cancel Invitation'}</button></div></section></div>}
  </main>
}
