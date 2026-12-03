import { useEffect, useState, type FormEvent } from 'react'
import { api } from '../api'
import { createInvitationCardSvg } from './qr-utils'

type JourneyOption = { _id: string; title: string; recipientName?: string; status: string; publicationStatus?: string }
type ChapterOption = { _id: string; title: string; number: number; status: string }
type GeneratedInvitation = {
  invitationId: string
  qrUrl: string
  qrDataUrl: string
  invitationCardSvg: string
  verificationCode: string
  expiresAt: string | null
  level: 'journey' | 'chapter'
  chapterId: string | null
}

interface QrGenerateModalProps {
  journeys: JourneyOption[]
  initialJourneyId?: string
  initialChapterId?: string
  onClose: () => void
  onCreated: () => void
}

export default function QrGenerateModal({
  journeys,
  initialJourneyId = '',
  initialChapterId = '',
  onClose,
  onCreated
}: QrGenerateModalProps) {
  const [level, setLevel] = useState<'journey' | 'chapter'>(initialChapterId ? 'chapter' : 'journey')
  const [journeyId, setJourneyId] = useState(initialJourneyId || journeys[0]?._id || '')
  const [chapterId, setChapterId] = useState(initialChapterId)
  const [chapters, setChapters] = useState<ChapterOption[]>([])
  const [label, setLabel] = useState('')
  const [expiresInDays, setExpiresInDays] = useState<'never' | '1' | '7' | '30'>('7')
  const [maxScans, setMaxScans] = useState<'unlimited' | '1' | '5'>('1')
  const [bypassSequentialUnlock, setBypassSequentialUnlock] = useState(false)
  const [result, setResult] = useState<GeneratedInvitation | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!journeyId && journeys[0]?._id) setJourneyId(journeys[0]._id)
  }, [journeyId, journeys])

  useEffect(() => {
    if (!journeyId) {
      setChapters([])
      setChapterId('')
      return
    }
    let active = true
    api.get('/admin/dashboard', { params: { journeyId } })
      .then(({ data }) => {
        if (!active) return
        const available = (data.stages || []).map((stage: ChapterOption) => ({
          _id: stage._id,
          title: stage.title,
          number: stage.number,
          status: stage.status
        }))
        setChapters(available)
        const selected = available.find((chapter: ChapterOption) => chapter._id === chapterId)
        if (!selected) setChapterId(initialChapterId && available.some((chapter: ChapterOption) => chapter._id === initialChapterId) ? initialChapterId : '')
      })
      .catch((requestError: any) => {
        if (active) setError(requestError.response?.data?.message || 'Could not load chapters for this journey.')
      })
    return () => { active = false }
  }, [journeyId])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!journeyId) {
      setError('Choose a journey first.')
      return
    }
    if (level === 'chapter' && !chapterId) {
      setError('Choose the chapter this QR should open.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const body = {
        label: label.trim() || undefined,
        expiresInDays: expiresInDays === 'never' ? null : Number(expiresInDays),
        maxScans: maxScans === 'unlimited' ? null : Number(maxScans),
        ...(level === 'chapter' ? { bypassSequentialUnlock } : {})
      }
      const endpoint = level === 'chapter'
        ? `/admin/journeys/${journeyId}/chapters/${chapterId}/invitations`
        : `/admin/journeys/${journeyId}/invitations`
      const { data } = await api.post(endpoint, body)
      const journey = journeys.find(option => option._id === journeyId)
      setResult({
        ...data,
        invitationCardSvg: createInvitationCardSvg({
          recipientName: journey?.recipientName?.trim() || 'Arisha',
          headline: 'Heyy beautiful 😍',
          message: 'Ye apke liye',
          printedDate: '01.01.2027',
          qrPng: data.qrDataUrl
        })
      })
      onCreated()
    } catch (requestError: any) {
      setError(requestError.response?.data?.message || 'Could not create this QR invitation.')
    } finally {
      setBusy(false)
    }
  }

  async function copy(value: string, message: string) {
    try {
      await navigator.clipboard.writeText(value)
      setError(message)
    } catch {
      setError('Clipboard access is unavailable. Select and copy the value manually.')
    }
  }

  function downloadInvitationCardPng() {
    if (!result) return
    const image = document.createElement('img')
    image.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = 1200
      canvas.height = 600
      const context = canvas.getContext('2d')
      if (!context) {
        setError('The card PNG could not be rendered in this browser. Download the card SVG instead.')
        return
      }
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      canvas.toBlob(blob => {
        if (!blob) {
          setError('The card PNG could not be exported. Download the card SVG instead.')
          return
        }
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = `journey-invitation-${result.invitationId}.png`
        link.click()
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      }, 'image/png')
    }
    image.onerror = () => setError('The invitation card could not be rendered. Download the card SVG instead.')
    image.src = result.invitationCardSvg
  }

  const selectedChapter = chapters.find(chapter => chapter._id === result?.chapterId)

  return <div className="qr-modal-backdrop" role="presentation">
    <section className="qr-modal-panel" role="dialog" aria-modal="true" aria-labelledby="qr-generate-heading">
      <button className="qr-modal-close" type="button" onClick={onClose} aria-label="Close QR generator">×</button>
      {result ? <>
        <span className="eyebrow">PRIVATE INVITATION CREATED</span>
        <h2 id="qr-generate-heading">Your QR is ready</h2>
        <p className="qr-help">Your floral invitation card is ready. The private code is shown separately and is never printed on the card.</p>
        <img className="qr-invitation-card-preview" src={result.invitationCardSvg} alt="Floral New Year invitation card with a QR code" />
        <dl className="qr-result-details">
          <div><dt>Level</dt><dd>{result.level === 'chapter' ? `Chapter · ${selectedChapter?.title || 'Selected chapter'}` : 'Journey'}</dd></div>
          <div><dt>Expires</dt><dd>{result.expiresAt ? new Date(result.expiresAt).toLocaleString() : 'Never'}</dd></div>
        </dl>
        <label className="qr-code-label">Private access code<input readOnly value={result.verificationCode} onFocus={event => event.currentTarget.select()} /></label>
        <div className="qr-action-row">
          <button type="button" className="qr-secondary-button" onClick={() => void copy(result.qrUrl, 'QR link copied. Share the private access code separately.')}>Copy link</button>
          <button type="button" className="qr-secondary-button" onClick={() => void copy(result.verificationCode, 'Private code copied. Send it separately from the QR link.')}>Copy code</button>
          <button type="button" className="qr-secondary-button" onClick={downloadInvitationCardPng}>Download card PNG</button>
          <a className="qr-secondary-button" href={result.invitationCardSvg} download={`journey-invitation-${result.invitationId}.svg`}>Download card</a>
          <a className="qr-secondary-button" href={result.qrDataUrl} download={`journey-qr-${result.invitationId}.png`}>Download QR</a>
        </div>
        <div className="qr-action-row">
          <a className="qr-share-link" href={`https://wa.me/?text=${encodeURIComponent(`A private surprise is waiting for you: ${result.qrUrl}`)}`} target="_blank" rel="noreferrer">Share QR link on WhatsApp</a>
          <a className="qr-share-link" href={`mailto:?subject=${encodeURIComponent('A private journey invitation')}&body=${encodeURIComponent(`Open your invitation: ${result.qrUrl}\nI will send the private access code separately.`)}`}>Prepare email</a>
        </div>
        {error && <p className="qr-notice" role="status">{error}</p>}
        <a className="qr-preview-link" href={`${result.qrUrl}?preview=1`} target="_blank" rel="noreferrer">Preview invitation page without claiming it</a>
        <button className="qr-primary-button" type="button" onClick={onClose}>Done</button>
      </> : <form onSubmit={submit}>
        <span className="eyebrow">QR &amp; INVITATIONS</span>
        <h2 id="qr-generate-heading">Generate a new QR</h2>
        <p className="qr-help">Create a private QR for a whole journey or one chapter. Draft journeys can be prepared now; recipients can use them after publishing.</p>
        <label>Invitation level<select value={level} onChange={event => setLevel(event.target.value as 'journey' | 'chapter')}><option value="journey">Journey — opens the full journey</option><option value="chapter">Chapter — opens one specific chapter</option></select></label>
        <label>Journey<select required value={journeyId} onChange={event => { setJourneyId(event.target.value); setChapterId('') }}><option value="">Select a journey</option>{journeys.map(journey => <option key={journey._id} value={journey._id}>{journey.title} · {journey.publicationStatus === 'published' ? 'Published' : journey.status === 'paused' ? 'Paused' : 'Draft'}</option>)}</select></label>
        {level === 'chapter' && <label>Chapter<select required value={chapterId} onChange={event => setChapterId(event.target.value)}><option value="">Select a chapter</option>{chapters.map(chapter => <option key={chapter._id} value={chapter._id}>Chapter {chapter.number} · {chapter.title} · {chapter.status}</option>)}</select></label>}
        <label>Label <small>Optional, shown in your admin list</small><input maxLength={100} value={label} onChange={event => setLabel(event.target.value)} placeholder="Arisha — New Year" /></label>
        <div className="qr-form-grid">
          <label>Expires in<select value={expiresInDays} onChange={event => setExpiresInDays(event.target.value as typeof expiresInDays)}><option value="1">1 day</option><option value="7">7 days</option><option value="30">30 days</option><option value="never">Never</option></select></label>
          <label>Maximum scans<select value={maxScans} onChange={event => setMaxScans(event.target.value as typeof maxScans)}><option value="1">1 scan</option><option value="5">5 scans</option><option value="unlimited">Unlimited</option></select></label>
        </div>
        {level === 'chapter' && <label className="qr-toggle"><input type="checkbox" checked={bypassSequentialUnlock} onChange={event => setBypassSequentialUnlock(event.target.checked)} /><span><b>Bypass sequential unlock for this chapter</b><small>Creates a recipient-specific, time-limited exception. The next chapter stays locked and the event is audited.</small></span></label>}
        {error && <p className="qr-error" role="alert">{error}</p>}
        <button className="qr-primary-button" type="submit" disabled={busy || !journeys.length}>{busy ? 'Creating secure QR…' : 'Generate New QR'}</button>
      </form>}
    </section>
  </div>
}
