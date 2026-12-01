import { useCallback, useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useLocation } from 'react-router-dom'
import { ArrowDown, ArrowRight, ArrowUp, Check, Gift, Image, LockKeyhole, Sparkles, Upload } from 'lucide-react'
import axios from 'axios'
import './GiftHunt.css'
import { api } from './api'

type GiftNote = {
  _id?: string
  heading: string
  message: string
  signature: string
  revealCondition: 'on_unlock' | 'on_discovery'
  handwrittenMedia?: { _id: string; secureUrl: string } | null
  handwrittenImageUrl?: string | null
}

type GiftEntry = {
  _id: string
  number: number
  name: string
  privateLocation: string
  clue: string
  hint: string
  nextClue: string
  photoProofRequired: boolean
  ownerApprovalRequired: boolean
  unlockMode: 'automatic' | 'manual'
  manuallyUnlockedAt?: string
  active: boolean
  previewMedia?: { _id: string; secureUrl: string } | null
  notes: GiftNote[]
}

type Hunt = {
  _id: string
  title: string
  status: 'draft' | 'published' | 'paused' | 'completed'
  gifts: GiftEntry[]
  finalMessage: string
  finalReveal: { title: string; message: string; target: 'message' | 'final-film' }
}

type MediaSignature = {
  timestamp: number
  signature: string
  folder: string
  publicId: string
  allowedFormats: string
  cloudName: string
  apiKey: string
  uploadType: string
}

function messageFromError(error: unknown, fallback: string) {
  if (axios.isAxiosError(error)) return error.response?.data?.message || fallback
  return error instanceof Error ? error.message : fallback
}

async function uploadPrivateImage(signature: MediaSignature, file: File) {
  const form = new FormData()
  form.append('file', file)
  form.append('api_key', signature.apiKey)
  form.append('timestamp', String(signature.timestamp))
  form.append('signature', signature.signature)
  form.append('folder', signature.folder)
  form.append('public_id', signature.publicId)
  form.append('type', signature.uploadType)
  form.append('allowed_formats', signature.allowedFormats)
  const response = await fetch(`https://api.cloudinary.com/v1_1/${signature.cloudName}/image/upload`, { method: 'POST', body: form })
  if (!response.ok) throw new Error('Private image upload failed. Check the Cloudinary configuration and retry.')
  return signature.publicId
}

function validateImage(file: File) {
  if (!file.type.startsWith('image/')) return 'Choose an image file.'
  if (file.size > 10 * 1024 * 1024) return 'Images must be 10 MB or smaller.'
  return ''
}

function AdminGiftHunt({ journeyId }: { journeyId: string }) {
  const location = useLocation()
  const [hunt, setHunt] = useState<Hunt | null>(null)
  const [discoveries, setDiscoveries] = useState<any[]>([])
  const [preview, setPreview] = useState<any>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState('')

  const load = useCallback(async () => {
    const { data } = await api.get(`/admin/gift-hunt/${journeyId}`)
    setHunt(data.hunt)
    setDiscoveries(data.discoveries || [])
    setError('')
  }, [journeyId])

  useEffect(() => {
    load().catch(error => setError(messageFromError(error, 'Could not load the gift map.')))
  }, [load])
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    if (!hunt || params.get('notificationType') !== 'gift_discovery_review') return
    const recordId = params.get('recordId')
    if (!recordId) return
    const target = document.getElementById(`notification-target-${recordId}`)
    if (!target) {
      setError('This gift discovery is no longer available. The gift map is still open.')
      return
    }
    target.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' })
    target.classList.add('notification-highlight')
    const timer = window.setTimeout(() => target.classList.remove('notification-highlight'), 2200)
    return () => window.clearTimeout(timer)
  }, [discoveries, hunt, location.search])

  async function runAction(action: string, operation: () => Promise<void>, success?: string) {
    setBusy(action)
    setError('')
    setNotice('')
    try {
      await operation()
      if (success) setNotice(success)
      await load()
    } catch (error) {
      setError(messageFromError(error, 'The gift map could not be updated.'))
    } finally {
      setBusy('')
    }
  }

  async function createHunt() {
    await runAction('create', async () => {
      const { data } = await api.post(`/admin/gift-hunt/${journeyId}`, {})
      setHunt(data.hunt)
    }, 'Draft created with seven gift spaces.')
  }

  async function saveHunt(status?: Hunt['status']) {
    if (!hunt) return
    await runAction('hunt', async () => {
      await api.patch(`/admin/gift-hunt/${journeyId}`, {
        title: hunt.title,
        finalMessage: hunt.finalMessage,
        finalReveal: hunt.finalReveal,
        ...(status ? { status } : {})
      })
    }, status === 'published' ? 'The gift hunt is published.' : status === 'paused' ? 'The gift hunt is paused.' : 'Hunt settings saved.')
  }

  function updateGift(giftId: string, updates: Partial<GiftEntry>) {
    setHunt(current => current ? {
      ...current,
      gifts: current.gifts.map(gift => gift._id === giftId ? { ...gift, ...updates } : gift)
    } : current)
  }

  function updateNote(giftId: string, noteId: string | undefined, noteIndex: number, updates: Partial<GiftNote>) {
    setHunt(current => current ? {
      ...current,
      gifts: current.gifts.map(gift => gift._id === giftId ? {
        ...gift,
        notes: gift.notes.map((note, index) => (noteId ? note._id === noteId : index === noteIndex) ? { ...note, ...updates } : note)
      } : gift)
    } : current)
  }

  async function saveGift(gift: GiftEntry) {
    await runAction(`gift-${gift._id}`, async () => {
      await api.patch(`/admin/gift-hunt/${journeyId}/gifts/${gift._id}`, {
        name: gift.name,
        privateLocation: gift.privateLocation,
        clue: gift.clue,
        hint: gift.hint,
        nextClue: gift.nextClue,
        photoProofRequired: gift.photoProofRequired,
        ownerApprovalRequired: gift.ownerApprovalRequired,
        unlockMode: gift.unlockMode,
        active: gift.active,
        previewMediaId: gift.previewMedia?._id || null,
        notes: gift.notes.map(note => ({
          _id: note._id,
          heading: note.heading,
          message: note.message,
          signature: note.signature,
          revealCondition: note.revealCondition,
          handwrittenMediaId: note.handwrittenMedia?._id || null
        }))
      },)
    }, `Gift ${gift.number} saved.`)
  }

  async function addGift() {
    await runAction('add-gift', async () => { await api.post(`/admin/gift-hunt/${journeyId}/gifts`) }, 'Gift entry added.')
  }

  async function removeGift(gift: GiftEntry) {
    await runAction(`remove-${gift._id}`, async () => {
      await api.delete(`/admin/gift-hunt/${journeyId}/gifts/${gift._id}`)
    }, `Gift ${gift.number} removed or archived.`)
  }

  async function moveGift(gift: GiftEntry, direction: -1 | 1) {
    if (!hunt) return
    const currentIndex = hunt.gifts.findIndex(item => item._id === gift._id)
    const targetIndex = currentIndex + direction
    if (targetIndex < 0 || targetIndex >= hunt.gifts.length) return
    const ids = hunt.gifts.map(item => item._id)
    ;[ids[currentIndex], ids[targetIndex]] = [ids[targetIndex], ids[currentIndex]]
    await runAction(`move-${gift._id}`, async () => {
      await api.post(`/admin/gift-hunt/${journeyId}/reorder`, { giftIds: ids })
    }, 'Gift order updated.')
  }

  async function unlockGift(gift: GiftEntry) {
    await runAction(`unlock-${gift._id}`, async () => {
      await api.post(`/admin/gift-hunt/${journeyId}/gifts/${gift._id}/unlock`)
    }, `Gift ${gift.number} unlocked for the recipient.`)
  }

  async function uploadGiftImage(gift: GiftEntry, purpose: 'gift-preview' | 'gift-note', file: File, note?: GiftNote) {
    const validation = validateImage(file)
    if (validation) {
      setError(validation)
      return
    }
    const action = `upload-${gift._id}-${purpose}-${note?._id || ''}`
    setBusy(action)
    setError('')
    setNotice('')
    try {
      const { data: signature } = await api.post(`/admin/gift-hunt/${journeyId}/upload-signature`, {
        giftId: gift._id, noteId: note?._id, purpose
      })
      const publicId = await uploadPrivateImage(signature, file)
      await api.post(`/admin/gift-hunt/${journeyId}/media/confirm`, {
        giftId: gift._id, noteId: note?._id, purpose, publicId, resourceType: 'image', title: file.name
      })
      setNotice('Private image uploaded.')
      await load()
    } catch (error) {
      setError(messageFromError(error, 'Image upload failed.'))
    } finally {
      setBusy('')
    }
  }

  async function openPreview(gift: GiftEntry) {
    try {
      const { data } = await api.get(`/admin/gift-hunt/${journeyId}/gifts/${gift._id}/preview`)
      setPreview(data.gift)
      setError('')
    } catch (error) {
      setError(messageFromError(error, 'Recipient preview could not be loaded.'))
    }
  }

  async function reviewDiscovery(id: string, status: 'approved' | 'rejected') {
    await runAction(`review-${id}`, async () => {
      await api.post(`/admin/gift-hunt/${journeyId}/discoveries/${id}/review`, {
        status,
        message: status === 'approved' ? 'Your gift discovery is approved. The next clue is ready.' : 'Please check the clue and try again.'
      })
      const { data } = await api.get(`/admin/gift-hunt/${journeyId}/history`)
      setDiscoveries(data.discoveries || [])
    }, status === 'approved' ? 'Discovery approved.' : 'Discovery returned for resubmission.')
  }

  if (!hunt) return <section className="panel admin-lower-panel gift-admin" id="gift-map">
    <div className="panel-heading"><div><span>THE SECRET GIFT MAP</span><h2>Plan the physical treasure hunt</h2></div></div>
    {error && <p className="notice" role="alert">{error}</p>}
    <p className="gift-description">Create a private sequence of gifts, clues, personal chits and optional proof. Physical locations are only returned to this admin view.</p>
    <button className="gold-button" disabled={Boolean(busy)} onClick={createHunt}><Gift size={16} /> Create a seven-gift draft</button>
  </section>

  return <section className="panel admin-lower-panel gift-admin" id="gift-map">
    <div className="panel-heading"><div><span>PRIVATE PHYSICAL TREASURE HUNT</span><h2>THE SECRET GIFT MAP</h2><small>{hunt.status.toUpperCase()} · {hunt.gifts.filter(gift => gift.active).length} active gifts</small></div>
      <div className="gift-admin-status"><button className="small-button" disabled={Boolean(busy)} onClick={() => saveHunt()}>{busy === 'hunt' ? 'Saving…' : 'Save draft'}</button>
        {hunt.status === 'published' ? <button className="small-button reject-button" disabled={Boolean(busy)} onClick={() => saveHunt('paused')}>Pause hunt</button>
          : <button className="gold-button" disabled={Boolean(busy)} onClick={() => saveHunt('published')}>{hunt.status === 'paused' ? 'Resume hunt' : 'Publish hunt'}</button>}
      </div>
    </div>
    {error && <p className="notice gift-error" role="alert">{error}</p>}
    {notice && <p className="gift-notice" role="status">{notice}</p>}
    <div className="gift-hunt-settings">
      <label>Hunt title<input value={hunt.title} maxLength={120} onChange={event => setHunt({ ...hunt, title: event.target.value })} /></label>
      <label>Final completion message<textarea value={hunt.finalMessage} maxLength={2000} onChange={event => setHunt({ ...hunt, finalMessage: event.target.value })} /></label>
      <label>Final reveal title<input value={hunt.finalReveal.title} maxLength={120} onChange={event => setHunt({ ...hunt, finalReveal: { ...hunt.finalReveal, title: event.target.value } })} /></label>
      <label>Final reveal message<textarea value={hunt.finalReveal.message} maxLength={1000} onChange={event => setHunt({ ...hunt, finalReveal: { ...hunt.finalReveal, message: event.target.value } })} /></label>
      <label>Final surprise<select value={hunt.finalReveal.target} onChange={event => setHunt({ ...hunt, finalReveal: { ...hunt.finalReveal, target: event.target.value as Hunt['finalReveal']['target'] } })}><option value="message">Personal message</option><option value="final-film">Published final film</option></select></label>
    </div>
    <div className="gift-progress-admin"><span>Discovery progress</span><b>{discoveries.filter(item => item.status === 'discovered').length} / {hunt.gifts.filter(gift => gift.active).length} complete</b></div>
    <div className="gift-admin-list">
      {hunt.gifts.map((gift, index) => <article className={`gift-admin-card ${gift.active ? '' : 'inactive'}`} key={gift._id}>
        <div className="gift-admin-card-head"><span className="gift-number">GIFT {String(gift.number).padStart(2, '0')}</span><div>
          <button className="small-button" aria-label={`Move gift ${gift.number} up`} disabled={index === 0 || Boolean(busy)} onClick={() => moveGift(gift, -1)}><ArrowUp size={15} /></button>
          <button className="small-button" aria-label={`Move gift ${gift.number} down`} disabled={index === hunt.gifts.length - 1 || Boolean(busy)} onClick={() => moveGift(gift, 1)}><ArrowDown size={15} /></button>
        </div></div>
        <div className="gift-admin-fields">
          <label>Gift name<input value={gift.name} maxLength={120} onChange={event => updateGift(gift._id, { name: event.target.value })} /></label>
          <label className="private-location-field">Private physical location<textarea autoComplete="off" value={gift.privateLocation} maxLength={500} onChange={event => updateGift(gift._id, { privateLocation: event.target.value })} /><small>Admin only. Never included in recipient API responses.</small></label>
          <label>Clue for Arisha<textarea value={gift.clue} maxLength={1200} onChange={event => updateGift(gift._id, { clue: event.target.value })} /></label>
          <label>Optional hint<textarea value={gift.hint} maxLength={500} onChange={event => updateGift(gift._id, { hint: event.target.value })} /></label>
          <label>Next-gift clue<textarea value={gift.nextClue} maxLength={1200} onChange={event => updateGift(gift._id, { nextClue: event.target.value })} /><small>Only revealed after this gift is confirmed.</small></label>
          <label>Unlock rule<select value={gift.unlockMode} onChange={event => updateGift(gift._id, { unlockMode: event.target.value as GiftEntry['unlockMode'] })}><option value="automatic">Unlock after previous discovery</option><option value="manual">Wait for admin unlock</option></select></label>
        </div>
        <div className="gift-checkboxes">
          <label><input type="checkbox" checked={gift.photoProofRequired} onChange={event => updateGift(gift._id, { photoProofRequired: event.target.checked })} /> Require recipient photo proof</label>
          <label><input type="checkbox" checked={gift.ownerApprovalRequired} onChange={event => updateGift(gift._id, { ownerApprovalRequired: event.target.checked })} /> Require my approval</label>
          <label><input type="checkbox" checked={gift.active} onChange={event => updateGift(gift._id, { active: event.target.checked })} /> Gift is active</label>
        </div>
        {gift.previewMedia?.secureUrl && <img className="gift-admin-preview" src={gift.previewMedia.secureUrl} alt={`${gift.name} private preview`} />}
        <label className="gift-file-button"><Image size={15} /> Upload optional gift preview<input type="file" accept="image/jpeg,image/png,image/webp" onChange={event => { const file = event.target.files?.[0]; if (file) void uploadGiftImage(gift, 'gift-preview', file); event.target.value = '' }} /></label>
        <div className="gift-notes-editor">
          <div className="gift-notes-heading"><h3>Personal chits</h3><button className="small-button" onClick={() => updateGift(gift._id, { notes: [...gift.notes, { heading: '', message: '', signature: '', revealCondition: 'on_unlock' }] })}>Add chit</button></div>
          {gift.notes.map((note, noteIndex) => <div className="gift-note-editor" key={note._id || `new-note-${noteIndex}`}>
            <label>Heading<input value={note.heading} maxLength={120} onChange={event => updateNote(gift._id, note._id, noteIndex, { heading: event.target.value })} /></label>
            <label>Message<textarea value={note.message} maxLength={2000} onChange={event => updateNote(gift._id, note._id, noteIndex, { message: event.target.value })} /></label>
            <label>Signature<input value={note.signature} maxLength={120} onChange={event => updateNote(gift._id, note._id, noteIndex, { signature: event.target.value })} /></label>
            <label>Reveal condition<select value={note.revealCondition} onChange={event => updateNote(gift._id, note._id, noteIndex, { revealCondition: event.target.value as GiftNote['revealCondition'] })}><option value="on_unlock">When gift unlocks</option><option value="on_discovery">After discovery approval</option></select></label>
            {note.handwrittenMedia?.secureUrl && <img className="gift-admin-preview" src={note.handwrittenMedia.secureUrl} alt="Handwritten chit" />}
            <label className="gift-file-button"><Image size={15} /> Upload handwritten chit photo<input type="file" accept="image/jpeg,image/png,image/webp" disabled={!note._id} onChange={event => { const file = event.target.files?.[0]; if (file && note._id) void uploadGiftImage(gift, 'gift-note', file, note); event.target.value = '' }} /></label>
          </div>)}
        </div>
        <div className="gift-admin-actions"><button className="small-button" disabled={Boolean(busy)} onClick={() => saveGift(gift)}>{busy === `gift-${gift._id}` ? 'Saving…' : 'Save gift'}</button>
          <button className="small-button" onClick={() => openPreview(gift)}>Preview recipient card</button>
          {gift.unlockMode === 'manual' && !gift.manuallyUnlockedAt && <button className="small-button" disabled={Boolean(busy)} onClick={() => unlockGift(gift)}>Unlock gift</button>}
          <button className="small-button reject-button" disabled={Boolean(busy)} onClick={() => removeGift(gift)}>{gift.active ? 'Remove / deactivate' : 'Remove entry'}</button>
        </div>
      </article>)}
    </div>
    <button className="small-button gift-add-button" disabled={hunt.gifts.length >= 50 || Boolean(busy)} onClick={addGift}><Gift size={15} /> Add another gift</button>
    <section className="gift-review-area"><div className="panel-heading"><div><span>DISCOVERY HISTORY</span><h2>Review recipient confirmations</h2></div></div>
      {discoveries.length ? discoveries.map(item => <article className="gift-discovery-review" id={`notification-target-${item._id}`} key={item._id}>
        <div><b>Gift {item.gift?.number}: {item.gift?.name}</b><small>{item.recipient?.name} · {item.status} · {new Date(item.confirmedAt).toLocaleString()}</small></div>
        {item.proofMedia?.secureUrl && <img src={item.proofMedia.secureUrl} alt="Recipient gift proof" />}
        {item.reviewMessage && <p>{item.reviewMessage}</p>}
        {item.status === 'pending_review' && <div className="gift-admin-actions"><button className="small-button" disabled={Boolean(busy)} onClick={() => reviewDiscovery(item._id, 'approved')}><Check size={14} /> Approve</button><button className="small-button reject-button" disabled={Boolean(busy)} onClick={() => reviewDiscovery(item._id, 'rejected')}>Reject / request retry</button></div>}
      </article>) : <p className="empty-state">No gift discoveries have been submitted.</p>}
    </section>
    <AnimatePresence>{preview && <motion.div className="gift-preview-backdrop" role="dialog" aria-modal="true" aria-label="Recipient gift preview" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setPreview(null)}>
      <motion.article className="gift-recipient-card" initial={{ y: 18, scale: .98 }} animate={{ y: 0, scale: 1 }} exit={{ y: 12, opacity: 0 }} onClick={event => event.stopPropagation()}>
        <button className="small-button gift-preview-close" onClick={() => setPreview(null)}>Close preview</button>
        <span className="eyebrow">RECIPIENT EXPERIENCE · GIFT {preview.number}</span><h2>{preview.name}</h2><p>{preview.clue}</p>
        {preview.previewImageUrl && <img src={preview.previewImageUrl} alt="Gift preview" />}
        {preview.notes.map((note: GiftNote) => <blockquote key={note._id}><h3>{note.heading}</h3><p>{note.message}</p>{note.handwrittenImageUrl && <img src={note.handwrittenImageUrl} alt="Handwritten chit" />}{note.signature && <small>{note.signature}</small>}</blockquote>)}
        <small>Private location and future clues are omitted from this preview.</small>
      </motion.article>
    </motion.div>}</AnimatePresence>
  </section>
}

function RecipientGiftHunt({ journeyId }: { journeyId: string }) {
  const location = useLocation()
  const [data, setData] = useState<any>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [hintOpen, setHintOpen] = useState<string | null>(null)
  const [proofMediaId, setProofMediaId] = useState<string | null>(null)
  const [proofName, setProofName] = useState('')
  const [notice, setNotice] = useState('')

  const refresh = useCallback(async () => {
    const { data } = await api.get('/recipient/gift-hunt')
    setData(data)
    setError('')
    setProofMediaId(null)
    setProofName('')
  }, [])

  useEffect(() => {
    refresh().catch(error => setError(messageFromError(error, 'The gift hunt could not be loaded.')))
  }, [refresh, journeyId])
  useEffect(() => {
    const giftId = new URLSearchParams(location.search).get('giftId')
    if (!data || !giftId) return
    const target = document.getElementById(`notification-target-${giftId}`)
    if (!target) {
      setNotice('That gift is no longer available. Showing your current gift trail.')
      return
    }
    target.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' })
    target.classList.add('notification-highlight')
    const timer = window.setTimeout(() => target.classList.remove('notification-highlight'), 2200)
    return () => window.clearTimeout(timer)
  }, [data, location.search])

  const currentGift = useMemo(() => data?.gifts?.find((gift: any) => gift.discovery?.status !== 'discovered') || null, [data])
  const waitingForReview = currentGift?.discovery?.status === 'pending_review'
  const rejected = currentGift?.discovery?.status === 'rejected'

  async function uploadProof(file: File) {
    const validation = validateImage(file)
    if (validation) {
      setError(validation)
      return
    }
    if (!currentGift) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const { data: signature } = await api.post(`/recipient/gift-hunt/${currentGift._id}/upload-signature`)
      const publicId = await uploadPrivateImage(signature, file)
      const { data: confirmation } = await api.post(`/recipient/gift-hunt/${currentGift._id}/media/confirm`, { publicId, resourceType: 'image' })
      setProofMediaId(confirmation.mediaId)
      setProofName(file.name)
      setNotice('Your private proof photo is ready to submit.')
    } catch (error) {
      setError(messageFromError(error, 'Proof upload failed.'))
    } finally {
      setBusy(false)
    }
  }

  async function confirmDiscovery() {
    if (!currentGift) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await api.post(`/recipient/gift-hunt/${currentGift._id}/confirm`, { proofMediaId })
      await refresh()
      setNotice('Your discovery was sent safely.')
    } catch (error) {
      setError(messageFromError(error, 'Your discovery could not be submitted.'))
    } finally {
      setBusy(false)
    }
  }

  if (!data && !error) return <section className="gift-hunt-loading" aria-live="polite">Opening your gift map…</section>
  if (error && !data) return <section className="gift-hunt-loading notice" role="alert">{error}</section>

  return <section className="gift-hunt-section" id="gift-hunt" aria-labelledby="gift-hunt-heading">
    <div className="gift-hunt-intro"><span className="eyebrow">A PRIVATE TRAIL OF SURPRISES</span><h2 id="gift-hunt-heading">Seven Little Surprises, One Big Story ❤️</h2><p>One clue at a time. Every little moment has been placed here just for you.</p></div>
    {error && <p className="notice gift-error" role="alert">{error}</p>}
    {notice && <p className="gift-notice" role="status">{notice}</p>}
    <div className="gift-progress"><span>Gift discoveries</span><div role="progressbar" aria-valuenow={data?.progress?.completed || 0} aria-valuemin={0} aria-valuemax={data?.progress?.total || 1}><i style={{ width: `${data?.progress?.total ? data.progress.completed / data.progress.total * 100 : 0}%` }} /></div><b>{data?.progress?.completed || 0}/{data?.progress?.total || 0}</b></div>
    {data?.hunt?.status === 'paused' && <p className="gift-paused">The gift trail is taking a little pause. Your discoveries are safe.</p>}
    <div className="gift-timeline">
      {(data?.gifts || []).map((gift: any, index: number) => {
        const complete = gift.discovery?.status === 'discovered'
        const active = gift._id === currentGift?._id
        return <motion.article className={`gift-recipient-card ${complete ? 'complete' : active ? 'current' : 'locked'}`} id={`notification-target-${gift._id}`} key={gift._id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * .06 }}>
          <div className="gift-card-marker">{complete ? <Check size={17} /> : active ? <Gift size={17} /> : <LockKeyhole size={16} />}</div>
          <div className="gift-card-content">
            <span className="gift-recipient-number">GIFT {String(gift.number).padStart(2, '0')}</span>
            <h3>{gift.name}</h3>
            {gift.previewImageUrl && <img className="gift-recipient-image" src={gift.previewImageUrl} alt={`A little preview of ${gift.name}`} />}
            {gift.clue && <div className="gift-clue"><span>Your clue</span><p>{gift.clue}</p></div>}
            {gift.hint && active && <button className="gift-hint-toggle" onClick={() => setHintOpen(hintOpen === gift._id ? null : gift._id)}>{hintOpen === gift._id ? 'Hide hint' : 'Need a little hint?'}</button>}
            {hintOpen === gift._id && <p className="gift-hint">{gift.hint}</p>}
            {gift.notes?.map((note: any) => <article className="gift-chit" key={note._id}>
              <span>{note.heading || 'A little note'}</span><p>{note.message}</p>
              {note.handwrittenImageUrl && <img src={note.handwrittenImageUrl} alt="A handwritten note from the creator" />}
              {note.signature && <small>{note.signature}</small>}
            </article>)}
            {gift.discovery?.status === 'pending_review' && <p className="gift-status waiting">Your discovery is with the creator for a little review.</p>}
            {gift.discovery?.status === 'rejected' && <div className="gift-status rejected"><b>Try once more</b><p>{gift.discovery.reviewMessage || 'The creator needs you to check this clue again.'}</p></div>}
            {complete && <p className="gift-status complete-status"><Check size={15} /> Found and confirmed</p>}
            {complete && gift.nextClue && <p className="gift-next-clue"><span>The next little clue</span>{gift.nextClue}</p>}
            {active && !waitingForReview && <>
              {gift.photoProofRequired && <p className="gift-proof-required">A photo is needed for this discovery.</p>}
              <label className="gift-file-button recipient-proof"><Upload size={15} />{proofName ? `Proof ready: ${proofName}` : 'Add optional proof photo'}<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={event => { const file = event.target.files?.[0]; if (file) void uploadProof(file); event.target.value = '' }} /></label>
              <button className="gold-button gift-confirm-button" disabled={busy || (gift.photoProofRequired && !proofMediaId)} onClick={confirmDiscovery}>{busy ? 'Saving your moment…' : rejected ? 'Resubmit discovery' : 'I Found My Gift'} <ArrowRight size={16} /></button>
              {gift.ownerApprovalRequired && <small className="gift-approval-copy">The next gift opens after the creator approves this discovery.</small>}
            </>}
          </div>
        </motion.article>
      })}
    </div>
    {data?.waitingForManualUnlock && <p className="gift-paused">Your next surprise is being prepared. The creator will open the next clue soon.</p>}
    <AnimatePresence>{data?.completed && <motion.div className="gift-completion" initial={{ opacity: 0, scale: .96 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: .6 }}>
      <Sparkles size={26} /><span className="eyebrow">EVERY GIFT FOUND</span><h2>{data.hunt.finalReveal.title}</h2><p>{data.hunt.finalMessage}</p>
      {data.hunt.finalReveal.message && <blockquote>{data.hunt.finalReveal.message}</blockquote>}
      {data.hunt.finalReveal.available && data.hunt.finalReveal.target === 'final-film' && <a className="gold-button" href="/recipient/final-reveal">Open your final surprise <ArrowRight size={16} /></a>}
      {!data.hunt.finalReveal.available && data.hunt.finalReveal.target === 'final-film' && <small>The final film will appear here when the creator publishes it.</small>}
    </motion.div>}</AnimatePresence>
  </section>
}

export { AdminGiftHunt, RecipientGiftHunt }
