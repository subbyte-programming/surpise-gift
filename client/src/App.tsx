import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom'
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from 'framer-motion'
import { ArrowRight, Bell, Check, ChevronDown, Eye, EyeOff, FileUp, Film, Heart, Image, LockKeyhole, Menu, Play, Search, Sparkles, Sun, Upload, X } from 'lucide-react'
import './App.css'
import { AdminGiftHunt, RecipientGiftHunt } from './GiftHunt'
import { notificationHref } from './notification-links'
import { api, apiBaseUrl } from './api'
import './cinematic-theme.css'
import Elias from './components/ui/elias-author-hero'
import type { EliasBook, EliasLetter } from './components/ui/elias-author-hero'
import StageStudio from './StageStudio'
import type { StageDraft, StageStudioStage } from './StageStudio'
import RecipientChapterPlayer from './RecipientChapterPlayer'
import JourneyCompletionCelebration from './JourneyCompletionCelebration'
import ReadOnlyJourneyView from './ReadOnlyJourneyView'
import QrManager from './admin/QrManager'
import JourneyDeliveryStatus from './admin/JourneyDeliveryStatus'
import './admin/qr.css'
import './admin/section-pages.css'

type User = { id: string; name: string; email: string; role: 'admin' | 'recipient' }
type Stage = StageStudioStage & { _id: string; number: number; title: string; status: string; letterProgress?: { markedRead?: boolean }; approvedParticipants?: number; latestAttempt?: { passed?: boolean; earnedMarks?: number; totalMarks?: number; reviewStatus?: string }; latestSubmission?: { status?: string } }
type MediaAsset = { _id: string; title?: string; description?: string; tags?: string[]; secureUrl: string; resourceType: 'image' | 'video'; approvalStatus?: string; purpose?: string; durationSeconds?: number; createdAt?: string; downloadAllowed?: boolean; stage?: { _id?: string; number?: number; title?: string } }
type UploadPurpose = 'memory' | 'instruction' | 'letter' | 'cover' | 'flyer' | 'welcome' | 'final-film' | 'help-attachment'

const ADMIN_NAV_ITEMS = [
  { number: '01', section: 'overview', label: 'Overview', path: '/admin/overview', description: 'A quick view of your journeys, chapters, delivery and media.' },
  { number: '02', section: 'journeys', label: 'Journeys & stages', path: '/admin/journeys', description: 'Create journeys, manage chapters and control their order and publication.' },
  { number: '03', section: 'letters-quizzes', label: 'Letters & quizzes', path: '/admin/letters-quizzes', description: 'Open a chapter editor to update its private letter, quiz and content.' },
  { number: '04', section: 'qr', label: 'QR & Invitations', path: '/admin/qr', description: 'Generate and manage private journey and chapter invitations.' },
  { number: '05', section: 'delivery', label: 'Delivery status', path: '/admin/delivery', description: 'Review publishing, invitation and recipient verification status.' },
  { number: '06', section: 'recipients', label: 'Recipients', path: '/admin/recipients', description: 'Review verified recipient access for your journeys.' },
  { number: '07', section: 'participants', label: 'Family memories', path: '/admin/family-memories', description: 'Review consented family memories and participant submissions.' },
  { number: '08', section: 'media-gallery', label: 'Media gallery', path: '/admin/media-gallery', description: 'Browse private journey photos and videos.' },
  { number: '09', section: 'submissions', label: 'Submission reviews', path: '/admin/submissions', description: 'Review chapter submissions and short-answer quiz responses.' },
  { number: '10', section: 'final-film', label: 'Final memory studio', path: '/admin/final-film', description: 'Compose the final memory timeline from approved media.' },
  { number: '11', section: 'gift-map', label: 'The Secret Gift Map', path: '/admin/gift-map', description: 'Plan private gifts, clues and recipient discoveries.' },
  { number: '12', section: 'settings', label: 'Settings', path: '/admin/settings', description: 'Manage the selected journey and its recipient settings.' },
  { number: '13', section: 'preview', label: 'Surprise Experience', path: '/admin/preview', description: 'Preview the recipient experience without recording progress.' },
  { number: '14', section: 'notifications', label: 'Notifications', path: '/admin/notifications', description: 'Review updates and open their related journey records.' },
  { number: '15', section: 'help-requests', label: 'Help requests', path: '/admin/help-requests', description: 'Read and respond to private recipient conversations.' }
] as const

const ADMIN_SECTION_BY_PATH = new Map<string, string>(ADMIN_NAV_ITEMS.map(item => [item.path, item.section] as const))
const ADMIN_DASHBOARD_SECTIONS = new Set([
  'overview', 'journeys', 'letters-quizzes', 'recipients', 'participants',
  'media-gallery', 'submissions', 'final-film', 'gift-map', 'settings', 'help-requests'
])

export function isChapterUnlocked(completedChapterIds: string[], chapterOrder: number) {
  if (chapterOrder <= 0) return true
  return completedChapterIds.length >= chapterOrder
}

function setSession(user: User) {
  localStorage.removeItem('sj_token')
  localStorage.setItem('sj_user', JSON.stringify(user))
}

function getSession(): User | null {
  try { return JSON.parse(localStorage.getItem('sj_user') || 'null') } catch { return null }
}

function operationFailure(error: any, operation: string, retryGuidance: string) {
  const reason = error.response?.data?.message
  if (reason) return `${operation} failed: ${reason} ${retryGuidance}`
  if (error.isAxiosError && !error.response) return `${operation} failed because the backend could not be reached. ${retryGuidance}`
  if (error.response) return `${operation} failed with HTTP ${error.response.status}. ${retryGuidance}`
  return `${operation} failed: ${error.message || 'The form data is invalid.'} ${retryGuidance}`
}

function uploadToCloudinary(file: File, stageId: string, journeyId: string, onProgress: (progress: number) => void, onRequest: (xhr: XMLHttpRequest) => void, audience: 'admin' | 'recipient' = 'recipient', purpose: UploadPurpose = 'memory') {
  return new Promise<MediaAsset>((resolve, reject) => {
    const signaturePath = audience === 'admin' ? '/admin/upload/signature' : '/recipient/upload/signature'
    api.post(signaturePath, { stageId, journeyId, purpose }).then(({ data: signature }) => {
      const resourceType = file.type.startsWith('video/') ? 'video' : 'image'
      const form = new FormData()
      form.append('file', file)
      form.append('api_key', signature.apiKey)
      form.append('timestamp', String(signature.timestamp))
      form.append('signature', signature.signature)
      form.append('folder', signature.folder)
      form.append('public_id', signature.publicId)
      form.append('type', signature.uploadType)
      form.append('allowed_formats', signature.allowedFormats || 'jpg,jpeg,png,webp,mp4,mov,webm')
      const xhr = new XMLHttpRequest()
      onRequest(xhr)
      xhr.open('POST', `https://api.cloudinary.com/v1_1/${signature.cloudName}/${resourceType}/upload`)
      xhr.upload.onprogress = event => {
        if (event.lengthComputable) onProgress(Math.round(event.loaded / event.total * 100))
      }
      xhr.onerror = () => reject(new Error('Cloudinary upload failed. Check your connection and retry.'))
      xhr.onabort = () => reject(new Error('Upload cancelled.'))
      xhr.onload = async () => {
        try {
          const uploaded = JSON.parse(xhr.responseText)
          if (xhr.status < 200 || xhr.status >= 300) throw new Error(uploaded.error?.message || 'Cloudinary rejected the upload.')
          const confirmPath = audience === 'admin' ? '/admin/media/confirm' : '/recipient/media/confirm'
          const { data: asset } = await api.post(confirmPath, {
            journeyId, stageId, purpose, publicId: signature.publicId, secureUrl: uploaded.secure_url,
            resourceType, title: file.name
          })
          resolve(asset)
        } catch (error) { reject(error) }
      }
      xhr.send(form)
    }).catch(reject)
  })
}

function Brand({ compact = false, onClick }: { compact?: boolean; onClick?: () => void }) {
  return <Link className="brand" to="/" onClick={onClick}><span className="brand-mark"><img src="/arisha-new-year-logo.jpg" alt="" /></span>{!compact && <span>The Secret Journey</span>}</Link>
}

function scrollToHash(event: React.MouseEvent<HTMLAnchorElement>, section: string) {
  event.preventDefault()
  window.history.replaceState(window.history.state, '', `#${section}`)
  document.getElementById(section)?.scrollIntoView({
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    block: 'start'
  })
}

const ARISHA_BOOKS: EliasBook[] = [
  {
    label: 'A New Year wish',
    title: 'A Year of Wonder',
    coverLines: ['A Year', 'of Wonder'],
    topics: ['Joy', 'New beginnings'],
    art: 'sunrise',
    colors: { cover: '#f4cdbb', type: '#382c32', spine: '#d98c9a' },
    chapter: 'A WISH FOR YOU',
    chapterTitle: 'A year filled with light',
    text: 'May this New Year bring you calm mornings, joyful surprises, and countless reasons to smile.'
  },
  {
    label: 'For your dreams',
    title: 'Dreams in Bloom',
    coverLines: ['Dreams', 'in Bloom'],
    topics: ['Hope', 'Courage'],
    art: 'path',
    colors: { cover: '#e9e1f4', type: '#382c32', spine: '#a88fbf' },
    chapter: 'FOR WHAT YOU HOPE FOR',
    chapterTitle: 'Keep reaching for more',
    text: 'May your dreams bloom with courage, your efforts open new doors, and every beginning bring fresh hope.'
  },
  {
    label: 'Little reminders',
    title: 'Beautiful Days',
    coverLines: ['Beautiful', 'Days'],
    topics: ['Peace', 'Little joys'],
    art: 'days',
    colors: { cover: '#f6e8c9', type: '#382c32', spine: '#c9a46a' },
    chapter: 'THE LITTLE THINGS',
    chapterTitle: 'Joy in the everyday',
    text: 'May you always find peace in your heart, warmth in the people around you, and magic in little moments.'
  },
  {
    label: 'Always cheering you on',
    title: 'Keep Shining',
    coverLines: ['Keep', 'Shining'],
    topics: ['Kindness', 'Happiness'],
    art: 'lamp',
    colors: { cover: '#f2dce2', type: '#382c32', spine: '#bd7185' },
    chapter: 'A NOTE FROM ABDUL SUBHAN',
    chapterTitle: 'You deserve the best',
    text: 'Arisha, keep shining just as you are. I hope the year ahead brings the happiness and success you deserve.'
  }
]

const ARISHA_LETTER: EliasLetter = {
  eyebrow: 'A little wish, written just for you',
  greeting: 'Dear Arisha,',
  stamp: 'Seal this wish',
  postmark: 'For you',
  seal: 'AS',
  sealing: 'With love, Abdul Subhan',
  messages: [
    'May this New Year bring you calm mornings, joyful surprises, and countless reasons to smile.',
    'May your dreams bloom with courage, your efforts open new doors, and every new beginning bring fresh hope.',
    'May you find peace in your heart, warmth in the people around you, and a little magic in every ordinary day.',
    'Arisha, keep shining just as you are. I hope the year ahead gives you the happiness and success you truly deserve.'
  ],
  counter: 'Wish'
}

function Landing() {
  return <>
    <Elias
      className="arisha-hero"
      brand={{ name: 'A wish for Arisha', href: '#top', imageSrc: '/arisha-new-year-logo.jpg' }}
      navLinks={{
        left: [{ label: 'Home', href: '#top', active: true }],
        right: [{ label: 'Our journey', href: '#first-clue' }]
      }}
      navCta={{ label: 'Creator access', href: '/login' }}
      navStatus={{ label: 'A New Year wish', detail: 'From Abdul Subhan' }}
      name={{ first: 'Abdul', last: 'Subhan' }}
      intro={{
        roles: ['A New Year wish', 'With love from Abdul Subhan'],
        headline: ['Happy New Year,', 'Arisha! May your', 'dreams bloom bright.'],
        description: 'May this year bring peace to your heart, joy to your days, and hope for every dream you cherish.'
      }}
      books={ARISHA_BOOKS}
      bookCard={{ href: '#first-clue', open: 'Read this wish', close: 'Close and show another wish', folio: 'For Arisha' }}
      letter={ARISHA_LETTER}
    />
    <div className="landing-content">
      <motion.section className="landing-clues" id="first-clue" aria-labelledby="clues-title" initial={{ opacity: 0, y: 24 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.2 }}>
        <div className="landing-section-inner">
          <span className="eyebrow clues-eyebrow"><Sparkles size={15} aria-hidden="true" /> A LITTLE TRAIL OF SURPRISES</span>
          <h2 id="clues-title">Three sweet little clues,<br /><em>one beautiful journey.</em></h2>
          <p className="clue-intro">A few gentle hints are waiting here, Arisha. Open them whenever you feel like exploring.</p>
          <div className="clue-list">
            <details className="clue-card">
              <summary><span>01</span><strong>A message was kept safe.</strong><ChevronDown size={18} /></summary>
              <p>A few words are waiting for the right moment to be read.</p>
            </details>
            <details className="clue-card">
              <summary><span>02</span><strong>A familiar memory may hold more.</strong><ChevronDown size={18} /></summary>
              <p>Look closely. The smallest details can lead to another chapter.</p>
            </details>
            <details className="clue-card">
              <summary><span>03</span><strong>The ending is still sealed.</strong><ChevronDown size={18} /></summary>
              <p>The final reveal stays hidden until the journey is complete.</p>
            </details>
          </div>
        </div>
      </motion.section>
      <motion.section className="landing-wishes" aria-labelledby="year-wishes-title" initial={{ opacity: 0, y: 24 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.2 }}>
        <div className="landing-wishes-inner">
          <span className="eyebrow wishes-eyebrow"><Heart size={15} aria-hidden="true" /> LITTLE WISHES FOR YOUR YEAR</span>
          <h2 id="year-wishes-title">May this year bring you<br /><em>the loveliest little things.</em></h2>
          <p className="wishes-intro">A few more heartfelt wishes to keep close, for today and every new beginning ahead.</p>
          <div className="year-wishes-grid">
            <article className="year-wish-card">
              <span className="year-wish-icon"><Sun size={20} aria-hidden="true" /></span>
              <h3>Soft, peaceful days</h3>
              <p>May calm mornings, kind people, and little moments of rest find their way to you.</p>
            </article>
            <article className="year-wish-card">
              <span className="year-wish-icon"><Heart size={20} aria-hidden="true" /></span>
              <h3>Reasons to smile</h3>
              <p>May laughter show up often, and may you always feel loved for exactly who you are.</p>
            </article>
            <article className="year-wish-card">
              <span className="year-wish-icon"><Sparkles size={20} aria-hidden="true" /></span>
              <h3>Dreams in bloom</h3>
              <p>May your hopes grow brighter with every brave step and every fresh beginning.</p>
            </article>
          </div>
        </div>
      </motion.section>
      <motion.section className="landing-finale" aria-labelledby="finale-title" initial={{ opacity: 0, y: 24 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.25 }}>
        <span className="finale-mark" aria-hidden="true"><Sparkles size={22} /></span>
        <span className="eyebrow">WHEN YOU'RE READY</span>
        <h2 id="finale-title">The next page is yours, Arisha.</h2>
        <p>Your private invitation opens the journey. The last surprise can wait until every chapter is complete.</p>
        <div className="finale-actions">
          <a className="text-button" href="#top">Return to the beginning <ArrowRight size={16} /></a>
          <a className="text-button" href="/login">Creator access <ArrowRight size={16} /></a>
        </div>
      </motion.section>
    </div>
  </>
}

function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const navigate = useNavigate()
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      const { data } = await api.post('/auth/login', { email: email.trim(), password })
      setSession(data.user)
      navigate(data.user.role === 'admin' ? '/admin' : '/recipient')
    } catch (error: any) {
      if (error.response?.status === 429) {
        const retryAfter = error.response.headers?.['retry-after']
        setError(retryAfter
          ? `Too many sign-in requests. Please wait ${retryAfter} seconds and try again.`
          : 'Too many sign-in requests. Please wait a few minutes before trying again.')
      } else if (!error.response) {
        setError('The sign-in service could not be reached. Check the backend connection and try again.')
      } else {
        setError(error.response.data?.message || 'Unable to sign in')
      }
    }
    finally { setSubmitting(false) }
  }
  return (
    <main className="auth-page">
      <Link className="auth-back" to="/">← Back to the journey</Link>
      <motion.form className="auth-card" onSubmit={submit} initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }}>
        <Brand /><span className="eyebrow">PRIVATE ACCESS</span>
        <h2>Welcome back</h2>
        <label>Email<input type="email" autoComplete="email" maxLength={254} value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" required /></label>
        <label>Password<span className="auth-password-wrap"><input className="auth-password-input" type={showPassword ? 'text' : 'password'} autoComplete="current-password" maxLength={72} value={password} onChange={e => setPassword(e.target.value)} placeholder="Your password" required /><button className="auth-password-toggle" type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button></span></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="gold-button full" type="submit" disabled={submitting}>{submitting ? 'Signing in…' : 'Enter'} {!submitting && <ArrowRight size={18} />}</button>
        <div className="auth-links"><Link to="/forgot-password">Forgot password?</Link><Link to="/setup">Initialize the first admin</Link></div>
      </motion.form>
    </main>
  )
}

function ForgotPassword() {
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [submitting, setSubmitting] = useState(false)
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setMessage('')
    setSubmitting(true)
    try {
      const { data } = await api.post('/auth/forgot-password', { email: email.trim() })
      setMessage(data.message)
    } catch (error: any) { setError(error.response?.data?.message || 'Password recovery is unavailable right now') }
    finally { setSubmitting(false) }
  }
  return <main className="auth-page">
    <Link className="auth-back" to="/login">← Back to sign in</Link>
    <motion.form className="auth-card" onSubmit={submit} initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }}>
      <Brand /><span className="eyebrow">ACCOUNT RECOVERY</span><h2>Forgot password?</h2>
      <p className="auth-copy">Enter your account email. If it is registered, we will send a secure reset link.</p>
      <label>Email<input type="email" autoComplete="email" maxLength={254} value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" required /></label>
      {error && <p className="error" role="alert">{error}</p>}
      {message && <p className="auth-success" role="status">{message}</p>}
      <button className="gold-button full" type="submit" disabled={submitting}>{submitting ? 'Sending…' : 'Send reset link'} {!submitting && <ArrowRight size={18} />}</button>
      <Link className="setup-link" to="/login">Return to sign in</Link>
    </motion.form>
  </main>
}

function ResetPassword() {
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('token') || '')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState(() => token ? '' : 'This password reset link is invalid or expired')
  const [complete, setComplete] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  useEffect(() => {
    if (window.location.hash.includes('token=')) window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`)
  }, [])
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    if (!token) return setError('This password reset link is invalid or expired')
    if (password !== confirmPassword) return setError('The passwords do not match')
    if (new TextEncoder().encode(password).length > 72) return setError('Password must be no more than 72 bytes')
    setSubmitting(true)
    try {
      await api.post('/auth/reset-password', { token, password })
      setComplete(true)
      setPassword('')
      setConfirmPassword('')
    } catch (error: any) { setError(error.response?.data?.message || 'This password reset link is invalid or expired') }
    finally { setSubmitting(false) }
  }
  return <main className="auth-page">
    <Link className="auth-back" to="/login">← Back to sign in</Link>
    <motion.form className="auth-card" onSubmit={submit} initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }}>
      <Brand /><span className="eyebrow">SECURE ACCOUNT RECOVERY</span><h2>Set a new password</h2>
      {!complete && <p className="auth-copy">Choose at least 12 characters. Reset links expire after 30 minutes.</p>}
      {complete ? <p className="auth-success" role="status">Your password has been updated. Sign in with your new password.</p> : <>
        <label>New password<input type="password" autoComplete="new-password" minLength={12} maxLength={72} value={password} onChange={e => setPassword(e.target.value)} required /></label>
        <label>Confirm new password<input type="password" autoComplete="new-password" minLength={12} maxLength={72} value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} required /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="gold-button full" type="submit" disabled={submitting || !token}>{submitting ? 'Updating…' : 'Update password'} {!submitting && <ArrowRight size={18} />}</button>
      </>}
      <Link className="setup-link" to="/login">{complete ? 'Continue to sign in' : 'Return to sign in'}</Link>
    </motion.form>
  </main>
}

function SetupAdmin() {
  const [error, setError] = useState('')
  const navigate = useNavigate()
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError('')
    const form = new FormData(e.currentTarget)
    try {
      const { data } = await api.post('/auth/register-admin', {
        name: form.get('name'),
        email: form.get('email'),
        password: form.get('password')
      }, { headers: { 'x-admin-setup-token': String(form.get('setupToken') || '') } })
      setSession(data.user)
      navigate('/admin')
    } catch (error: any) { setError(error.response?.data?.message || 'Admin setup failed') }
  }
  return <main className="auth-page"><Link className="auth-back" to="/login">← Back to login</Link><motion.form className="auth-card" onSubmit={submit} initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }}>
    <Brand /><span className="eyebrow">ONE-TIME SETUP</span><h2>Create admin</h2><p className="setup-copy">Use the setup token configured privately in server environment settings. This form is disabled after the first admin account is created.</p>
    <label>Setup token<input name="setupToken" type="password" autoComplete="off" required /></label><label>Your name<input name="name" autoComplete="name" required /></label><label>Email<input name="email" type="email" autoComplete="email" required /></label><label>Password (12+ characters)<input name="password" type="password" minLength={12} maxLength={72} autoComplete="new-password" required /></label>
    {error && <p className="error">{error}</p>}<button className="gold-button full" type="submit">Create secure admin <ArrowRight size={18} /></button>
  </motion.form></main>
}

function Invite() {
  const { token } = useParams()
  const readOnlyPreview = new URLSearchParams(window.location.search).get('preview') === '1'
  const [email, setEmail] = useState('')
  const [invitationCode, setInvitationCode] = useState('')
  const [recipientPassword, setRecipientPassword] = useState('')
  const [step, setStep] = useState<'scan' | 'verify' | 'opened'>('scan')
  const [scanError, setScanError] = useState('')
  const [verificationError, setVerificationError] = useState('')
  const [invitation, setInvitation] = useState<{ journeyTitle?: string; recipientName?: string; level?: 'journey' | 'chapter'; chapterId?: string | null; chapterTitle?: string | null } | null>(null)
  const [recipientDestination, setRecipientDestination] = useState('/recipient')
  const [scanComplete, setScanComplete] = useState(token === 'demo')
  const navigate = useNavigate()
  useEffect(() => {
    if (!token || token.length < 43) return
    const request = readOnlyPreview
      ? api.get(`/invitations/${token}/preview`)
      : api.post(`/invitations/${token}/scan`)
    request
      .then(({ data }) => { setInvitation(data); setScanComplete(true) })
      .catch((error: any) => setScanError(error.response?.data?.message || 'This invitation could not be verified'))
  }, [token, readOnlyPreview])
  async function verify(e: React.FormEvent) {
    e.preventDefault()
    if (readOnlyPreview) {
      setVerificationError('This is a read-only preview. It cannot verify or claim an invitation.')
      return
    }
    setVerificationError('')
    try {
      const { data } = await api.post(`/invitations/${token || 'demo'}/verify`, { email, invitationCode, password: recipientPassword })
      setSession(data.user)
      setRecipientDestination(data.redirectTo || '/recipient')
      setStep('opened')
    } catch (error: any) {
      setVerificationError(operationFailure(error, 'Invitation verification', 'Check the email and private code, then correct them before retrying.'))
    }
  }
  if (step === 'opened') return (
    <main className="invite-page"><motion.div className="envelope" initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}>
      <div className="wax"><Sparkles size={22} /></div><p>FOR</p><h1>{email}</h1>{invitation?.level === 'chapter' && invitation.chapterTitle && <p>Your surprise chapter: {invitation.chapterTitle}</p>}<button className="gold-button" onClick={() => navigate(recipientDestination)}>Open the Journey <ArrowRight size={18} /></button>
    </motion.div></main>
  )
  return (
    <main className="invite-page">
      <AnimatePresence mode="wait">
        {step === 'scan' ? <motion.section className="invite-card" key="scan" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
          <span className="seal"><Sparkles size={24} /></span><span className="eyebrow">{readOnlyPreview ? 'READ-ONLY LINK PREVIEW' : 'YOU HAVE BEEN INVITED'}</span><h1>{invitation?.recipientName ? `For ${invitation.recipientName}` : 'A secret is waiting to unfold.'}</h1><p>{invitation?.journeyTitle || 'Someone prepared a journey and chose you to experience it.'}</p>{readOnlyPreview && <p className="preview-mode-banner">PREVIEW MODE · No scan or claim will be recorded.</p>}{scanError && <p className="error" role="alert">{scanError}</p>}<button className="gold-button" disabled={!scanComplete} onClick={() => setStep('verify')}>{scanComplete ? readOnlyPreview ? 'Preview verification step' : 'Continue' : 'Checking invitation…'} <ArrowRight size={18} /></button>
        </motion.section> : readOnlyPreview ? <motion.section className="invite-card" key="readonly" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }}>
          <span className="eyebrow">PREVIEW MODE</span><h2>Verification step</h2><p>This is the live invitation page in read-only preview mode. No code can be submitted here, and this visit did not record a scan or claim.</p><button className="small-button" onClick={() => setStep('scan')}>Back to invitation</button>
        </motion.section> : <motion.form className="invite-card" key="verify" onSubmit={verify} initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }}>
          <LockKeyhole /><span className="eyebrow">PRIVATE VERIFICATION</span><h2>Confirm your invitation</h2><p>Enter your email, private code, and create a password for future sign-ins.</p><input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="Your email address" required /><input type="password" value={invitationCode} onChange={e => setInvitationCode(e.target.value)} placeholder="Private invitation code" required /><input type="password" value={recipientPassword} onChange={e => setRecipientPassword(e.target.value)} placeholder="Create password (12+ characters)" minLength={12} maxLength={72} required />{verificationError && <p className="error" role="alert">{verificationError}</p>}<button className="gold-button full" type="submit">Verify invitation <ArrowRight size={18} /></button><Link className="setup-link" to="/login">Already claimed it? Sign in</Link>
        </motion.form>}
      </AnimatePresence>
    </main>
  )
}

function Shell({ children, user }: { children: React.ReactNode; user: User }) {
  const [menu, setMenu] = useState(false)
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const [notifications, setNotifications] = useState<any[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [notificationError, setNotificationError] = useState('')
  const [logoutError, setLogoutError] = useState('')
  const [profileOpen, setProfileOpen] = useState(false)
  const location = useLocation()
  const navigate = useNavigate()
  const activeSection = ADMIN_SECTION_BY_PATH.get(location.pathname)
    || (location.pathname === '/admin' ? location.hash.slice(1) || 'overview' : '')
  async function loadNotifications() {
    try {
      const { data } = await api.get('/notifications')
      const items = data.notifications || []
      setNotifications(items)
      setUnreadCount(Number.isFinite(data.unreadCount) ? data.unreadCount : items.filter((item: any) => !item.read).length)
      setNotificationError('')
    }
    catch (error: any) { setNotificationError(error.response?.data?.message || 'Could not load notifications') }
  }
  useEffect(() => {
    loadNotifications()
    const timer = window.setInterval(loadNotifications, 30000)
    return () => window.clearInterval(timer)
  }, [])
  useEffect(() => {
    if (!menu) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setMenu(false)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [menu])
  async function logout() {
    try { await api.post('/auth/logout'); localStorage.removeItem('sj_user'); localStorage.removeItem('sj_token'); navigate('/login') }
    catch (error: any) { setLogoutError(error.response?.data?.message || 'Could not safely end the session') }
  }
  function openNotification(item: any) {
    const destination = notificationHref(item, user.role)
    if (!item.read) {
      setNotifications(current => current.map(notification => notification._id === item._id ? { ...notification, read: true } : notification))
      setUnreadCount(current => Math.max(0, current - 1))
      void api.post(`/notifications/${item._id}/read`)
        .then(() => loadNotifications())
        .catch((error: any) => {
          setNotificationError(error.response?.data?.message || 'Could not mark notification as read')
          void loadNotifications()
        })
    }
    setNotificationsOpen(false)
    setMenu(false)
    setProfileOpen(false)
    navigate(destination)
  }
  return <div className="app-shell">
    <aside className={menu ? 'sidebar open' : 'sidebar'} id="primary-navigation" aria-label="Primary navigation">
      <button className="sidebar-close-button" type="button" aria-label="Close side menu" onClick={() => setMenu(false)}><X size={20} /></button>
      <Brand compact onClick={() => setMenu(false)} />
      <nav>{user.role === 'admin' ? <>
        {ADMIN_NAV_ITEMS.map(item => <Link
          className={`${activeSection === item.section ? 'active ' : ''}${item.section === 'notifications' ? 'sidebar-nav-button' : ''}`}
          to={item.path}
          key={item.section}
          onClick={() => { setMenu(false); setProfileOpen(false); setNotificationsOpen(false) }}
        ><span>{item.number}</span> {item.label}{item.section === 'notifications' && unreadCount > 0 && <b className="notification-count">{unreadCount > 99 ? '99+' : unreadCount}</b>}</Link>)}
      </> : <>
        <Link to="/recipient" onClick={() => setMenu(false)}><span>01</span> My Journey</Link><a href="#journey-progress" onClick={event => { setMenu(false); scrollToHash(event, 'journey-progress') }}><span>02</span> Chapters</a><a href="#gift-hunt" onClick={event => { setMenu(false); scrollToHash(event, 'gift-hunt') }}><span>03</span> Gift Hunt</a><a href="#gallery" onClick={event => { setMenu(false); scrollToHash(event, 'gallery') }}><span>04</span> Memories</a><Link to="/recipient#help-request" onClick={() => setMenu(false)}><span>05</span> I Need a Little Help</Link>
      </>}</nav>
      <button className="profile" aria-expanded={profileOpen} aria-controls="profile-details" onClick={() => { setProfileOpen(open => !open); setNotificationsOpen(false) }}><span className="avatar">{user.name[0]}</span><span><b>{user.name}</b><small>{user.role} · Profile</small></span><ChevronDown className={profileOpen ? 'rotated' : ''} size={16} /></button>
      {profileOpen && <section className="profile-details" id="profile-details" aria-label="Profile details">
        <h2>Profile</h2>
        <dl><div><dt>Name</dt><dd>{user.name}</dd></div><div><dt>Email</dt><dd>{user.email}</dd></div><div><dt>Role</dt><dd>{user.role}</dd></div></dl>
        <button className="small-button" onClick={logout}>Sign out</button>
      </section>}
    </aside>
    <main className="workspace"><header><button className="menu-button" aria-label={menu ? 'Close navigation' : 'Open navigation'} aria-expanded={menu} aria-controls="primary-navigation" onClick={() => setMenu(open => !open)}>{menu ? <X /> : <Menu />}</button><div className="header-actions"><button className="icon-button" aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ''}`} aria-expanded={notificationsOpen} aria-controls="notification-popover" onClick={() => { const opening = !notificationsOpen; setNotificationsOpen(opening); setProfileOpen(false); if (opening) void loadNotifications() }}><Bell size={19} />{unreadCount > 0 && <span className="notification-unread-badge">{unreadCount > 99 ? '99+' : unreadCount}</span>}</button></div></header>{menu && <button className="sidebar-backdrop" type="button" aria-label="Dismiss navigation overlay" onClick={() => setMenu(false)} />}{logoutError && <div className="notice" role="alert">{logoutError}</div>}{notificationsOpen && <div className="notification-popover" id="notification-popover" role="region" aria-label="Notifications"><div className="panel-heading"><div><span>UPDATES</span><h2>Notifications</h2></div><button className="small-button" onClick={() => setNotificationsOpen(false)}>Close</button></div>{notificationError && <p className="error" role="alert">{notificationError}</p>}{notifications.length ? notifications.map(item => <button className={`notification-item ${item.read ? '' : 'unread'}`} key={item._id} onClick={() => openNotification(item)}><b>{item.title}</b><span>{item.message}</span><small>{new Date(item.createdAt).toLocaleString()}</small></button>) : <p className="empty-state">No notifications yet.</p>}</div>}{children}</main>
  </div>
}

function StageExperience({ stage: initialStage, journeyId, onClose, onRefresh, notificationType, notificationRecordId }: { stage: Stage; journeyId: string; onClose: () => void; onRefresh: () => Promise<void>; notificationType?: string; notificationRecordId?: string }) {
  const [detail, setDetail] = useState<any>(null)
  const [error, setError] = useState('')
  const [letterOpen, setLetterOpen] = useState(false)
  const [readSeconds, setReadSeconds] = useState(0)
  const [scrollProgress, setScrollProgress] = useState(0)
  const [uploads, setUploads] = useState<MediaAsset[]>([])
  const [participantMedia, setParticipantMedia] = useState<MediaAsset[]>([])
  const [participantName, setParticipantName] = useState('')
  const [participantNickname, setParticipantNickname] = useState('')
  const [participantMessage, setParticipantMessage] = useState('')
  const [consent, setConsent] = useState(false)
  const [uploadProgress, setUploadProgress] = useState<number | null>(null)
  const [quiz, setQuiz] = useState<any>(null)
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({})
  const [quizResult, setQuizResult] = useState<any>(null)
  const [quizIndex, setQuizIndex] = useState(0)
  const [revealedBlocks, setRevealedBlocks] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const xhrRef = useRef<XMLHttpRequest | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const scrollProgressRef = useRef(0)
  const progressRequestRef = useRef(false)

  const loadDetail = useCallback(async () => {
    const params: Record<string, string> = {}
    if (notificationRecordId && ['submission_approved', 'submission_review'].includes(notificationType || '')) params.submissionId = notificationRecordId
    if (notificationRecordId && notificationType === 'quiz_review') params.attemptId = notificationRecordId
    try { const { data } = await api.get(`/recipient/stages/${initialStage._id}`, Object.keys(params).length ? { params } : undefined); setDetail(data); setError('') }
    catch (err: any) { setError(err.response?.data?.message || 'Could not load this chapter') }
  }, [initialStage._id, notificationRecordId, notificationType])
  useEffect(() => { void loadDetail() }, [loadDetail])
  useEffect(() => {
    if (!detail || !notificationRecordId) return
    const target = document.getElementById(`notification-target-${notificationRecordId}`)
    if (!target) {
      if (notificationType === 'participant_review') setError('This family memory is no longer available. The related chapter remains open.')
      return
    }
    target.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' })
    target.classList.add('notification-highlight')
    const timer = window.setTimeout(() => target.classList.remove('notification-highlight'), 2200)
    return () => window.clearTimeout(timer)
  }, [detail, notificationRecordId])
  useEffect(() => {
    if (!letterOpen) return
    let active = true
    async function heartbeat(markedRead = false) {
      if (progressRequestRef.current || !active) return
      progressRequestRef.current = true
      try {
        const { data } = await api.post(`/recipient/letters/${initialStage._id}/progress`, { scrollProgress: scrollProgressRef.current, markedRead })
        if (active) {
          setReadSeconds(data.secondsSpent || 0)
          setDetail((current: any) => ({ ...current, letterProgress: data }))
        }
      } catch (err: any) {
        if (active) setError(err.response?.data?.message || 'Could not save reading progress')
      } finally { progressRequestRef.current = false }
    }
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') heartbeat()
    }, 5000)
    window.requestAnimationFrame(() => { recordScroll(); heartbeat() })
    return () => { active = false; window.clearInterval(timer) }
  }, [letterOpen, initialStage._id])
  useEffect(() => {
    const cancel = () => xhrRef.current?.abort()
    window.addEventListener('cancel-cloud-upload', cancel)
    return () => window.removeEventListener('cancel-cloud-upload', cancel)
  }, [])

  function recordScroll() {
    const element = scrollRef.current
    if (!element) return
    const range = element.scrollHeight - element.clientHeight
    const progress = range <= 0 ? 100 : Math.min(100, Math.round(element.scrollTop / range * 100))
    scrollProgressRef.current = progress
    setScrollProgress(progress)
  }
  async function markLetterRead() {
    try {
      const { data } = await api.post(`/recipient/letters/${initialStage._id}/progress`, { scrollProgress: scrollProgressRef.current, markedRead: true })
      setDetail((current: any) => ({ ...current, letterProgress: data }))
    } catch (err: any) { setError(err.response?.data?.message || 'Could not save reading progress') }
  }
  async function selectFiles(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files || [])
    event.target.value = ''
    for (const file of files) {
      if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) { setError('Choose an image or video file.'); continue }
      if (file.size > 100 * 1024 * 1024) { setError('Each file must be 100 MB or smaller.'); continue }
      setError('')
      setBusy(true)
      setUploadProgress(0)
      try {
        const asset = await uploadToCloudinary(file, initialStage._id, journeyId, setUploadProgress, xhr => { xhrRef.current = xhr })
        if (initialStage.participantRequirement) setParticipantMedia(current => [...current, asset])
        else setUploads(current => [...current, asset])
      } catch (err: any) { setError(err.message || err.response?.data?.message || 'Upload failed') }
      finally { setBusy(false); setUploadProgress(null); xhrRef.current = null }
    }
  }
  async function addParticipant(event: React.FormEvent) {
    event.preventDefault()
    const memoryDeadline = initialStage.memory?.deadline
    if (memoryDeadline && new Date(memoryDeadline).getTime() <= Date.now()) {
      setError('The memory submission deadline for this stage has passed.')
      return
    }
    const maximumParticipants = Number(initialStage.memory?.maximumParticipants || 0)
    if (maximumParticipants > 0 && Number(detail?.participantCount || 0) >= maximumParticipants) {
      setError(`This stage accepts at most ${maximumParticipants} participants.`)
      return
    }
    if (!consent || !participantMedia.length) { setError('Participant consent and at least one uploaded photo/video are required.'); return }
    setBusy(true)
    try {
      await api.post('/recipient/participants', {
        journeyId, stageId: initialStage._id, name: participantName, nickname: participantNickname,
        personalMessage: participantMessage, consentConfirmed: consent,
        mediaAssets: participantMedia.map(asset => asset._id)
      })
      setUploads(current => [...current, ...participantMedia])
      setParticipantMedia([])
      setParticipantName('')
      setParticipantNickname('')
      setParticipantMessage('')
      setParticipantMedia([])
      setConsent(false)
      await loadDetail()
    } catch (err: any) { setError(err.response?.data?.message || 'Could not register participant') }
    finally { setBusy(false) }
  }
  async function openQuiz() {
    setError('')
    try {
      const { data } = await api.get(`/recipient/quizzes/${initialStage._id}`)
      setQuiz(data)
      setQuizResult(null)
      setQuizIndex(0)
      setAnswers({})
    } catch (err: any) { setError(err.response?.data?.message || 'Could not load quiz') }
  }
  async function submitQuiz(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    try {
      const { data } = await api.post(`/recipient/quizzes/${initialStage._id}/attempt`, {
        answers: Object.entries(answers).map(([questionId, answer]) => ({ questionId, answer }))
      })
      setQuizResult(data)
      await loadDetail()
    } catch (err: any) { setError(err.response?.data?.message || 'Quiz submission failed') }
    finally { setBusy(false) }
  }
  async function submitStage() {
    setBusy(true)
    try {
      await api.post(`/recipient/stages/${initialStage._id}/submit`, { journeyId, media: uploads.map(asset => asset._id) })
      setError('')
      await loadDetail()
      await onRefresh()
    } catch (err: any) { setError(err.response?.data?.message || 'Could not submit this chapter') }
    finally { setBusy(false) }
  }
  const stage = detail?.stage || initialStage
  const letter = stage.letter
  const hasLetter = Boolean(letter?.heading || letter?.paragraphs?.length)
  const hasQuiz = Boolean(stage.quiz?.questions?.length)
  const experienceBlocks = (stage.experience?.blocks || []).filter((block: any) => block.enabled !== false)
  const hasBlockLayout = Boolean(stage.experience?.blocks?.length)
  const hasBlock = (type: string) => experienceBlocks.some((block: any) => block.type === type)
  const stageType = stage.type || 'mixed'
  const requireLetterRead = Boolean(stage.completionRules?.requireLetterRead ?? hasLetter)
  const requireQuizPassed = Boolean(stage.completionRules?.requireQuizPassed ?? hasQuiz)
  const showLetter = hasLetter && (
    stageType === 'story'
    || stageType === 'mixed' && (!hasBlockLayout || hasBlock('letter'))
    || requireLetterRead
  )
  const showQuiz = hasQuiz && (
    stageType === 'quiz'
    || stageType === 'mixed' && (!hasBlockLayout || hasBlock('quiz'))
    || !hasBlockLayout && stageType === 'story'
    || requireQuizPassed
  )
  const showMemory = stageType === 'memory'
    || stageType === 'mixed' && (!hasBlockLayout || hasBlock('memory'))
    || Boolean(stage.requiredUploads || stage.participantRequirement || stage.completionRules?.requiredUploads || stage.completionRules?.minimumApprovedParticipants)
  const requiredSeconds = letter?.requiredReadingSeconds ?? 20
  const readingPercent = requiredSeconds <= 0 ? 100 : Math.min(100, Math.round(readSeconds / requiredSeconds * 100))
  const letterRead = Boolean(detail?.letterProgress?.markedRead)
  const participantsNeeded = Math.max(Number(stage.participantRequirement || 0), Number(stage.completionRules?.minimumApprovedParticipants || 0))
  const participantsReady = Number(detail?.participantCount || 0) >= participantsNeeded
  const quizPassed = Boolean(detail?.latestAttempt?.passed)
  const completed = stage.status === 'completed'
  const requiredUploads = Math.max(Number(stage.requiredUploads || 0), Number(stage.completionRules?.requiredUploads || 0))
  const photoCount = uploads.filter(asset => asset.resourceType === 'image').length
  const videoCount = uploads.filter(asset => asset.resourceType === 'video').length
  const memoryUploadsReady = uploads.length >= requiredUploads
    && photoCount >= Number(stage.memory?.minimumPhotos || 0)
    && videoCount >= Number(stage.memory?.minimumVideos || 0)
  const creatorApprovalRequired = stage.completionRules?.requireCreatorApproval !== false
  const canSubmit = stage.status === 'active' && participantsReady && (!requireLetterRead || letterRead) && (!requireQuizPassed || quizPassed) && memoryUploadsReady && detail?.latestSubmission?.status !== 'submitted' && detail?.latestSubmission?.status !== 'pending_review'
  const rejectionReason = detail?.latestSubmission?.status === 'rejected' ? detail.latestSubmission.history?.at(-1)?.reason : ''
  const accentStyle = { '--stage-accent': stage.experience?.accentColor || '#d5a74e' } as CSSProperties
  const interactiveBlocks = experienceBlocks.filter((block: any) => !['letter', 'quiz', 'memory'].includes(block.type))
  const activeQuestion = quiz?.questions?.[quizIndex]
  const multiSelectQuestion = ['multiple_correct', 'multiple_select'].includes(activeQuestion?.type)
  const textAnswerQuestion = ['short_answer', 'fill_blank', 'riddle', 'secret_code', 'emoji_guess', 'personality'].includes(activeQuestion?.type)
  const activeAnswer = answers[activeQuestion?.id]
  const hasActiveAnswer = Array.isArray(activeAnswer) ? activeAnswer.length > 0 : Boolean(activeAnswer?.trim())
  const mixedLayout = stageType === 'mixed' && hasBlockLayout
  function toggleExperienceBlock(id: string) {
    setRevealedBlocks(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id])
  }
  function renderLetter(block?: any) {
    const body = block?.body ? [block.body] : letter?.paragraphs || []
    return <section className="letter-card" id={block ? undefined : 'letters'} key={block?.id || 'letter'}>
      <button className="letter-toggle" onClick={() => setLetterOpen(!letterOpen)}><span><span className="wax-small">✦</span><b>{block?.title || letter?.heading || 'A letter for you'}</b><small>{letterRead ? 'Marked as read' : 'A private note from the creator'}</small></span><ChevronDown className={letterOpen ? 'rotated' : ''} /></button>
      {letterOpen && <>{letter?.imageUrl && <img className="letter-illustration" src={letter.imageUrl} alt="Letter illustration" />}<div className="letter-scroll" ref={scrollRef} onScroll={recordScroll}><div className="letter-paper">{letter?.greeting && <p className="letter-greeting">{letter.greeting}</p>}{body.map((paragraph: string, index: number) => <p key={index}>{paragraph}</p>)}{letter?.highlights?.map((highlight: string, index: number) => <p className="letter-highlight" key={`highlight-${index}`}>{highlight}</p>)}{letter?.closing && <p>{letter.closing}</p>}{letter?.signature && <p className="letter-signature">{letter.signature}</p>}</div></div><div className="reading-footer"><span>{readingPercent}% reading time · {scrollProgress}% scroll</span><button className="small-button" disabled={letterRead || readSeconds < requiredSeconds || scrollProgress < 90} onClick={markLetterRead}>{letterRead ? 'Letter read ✓' : 'I have read this letter'}</button></div></>}
    </section>
  }
  function renderQuiz() {
    return <section className="quiz-area" key="quiz">
      <div className="panel-heading"><div><span>REFLECTION</span><h2>{stageType === 'quiz' ? 'Your chapter challenge' : 'Chapter quiz'}</h2></div><button className="small-button" disabled={completed || (requireLetterRead && !letterRead) || detail?.latestAttempt?.passed} onClick={openQuiz}>{detail?.latestAttempt?.passed ? 'Passed ✓' : 'Begin quiz'}</button></div>
      {quiz && !quizResult && activeQuestion && <form onSubmit={submitQuiz}>
        <div className="quiz-progress"><span>QUESTION {quizIndex + 1} OF {quiz.questions.length}</span><div><i style={{ width: `${((quizIndex + 1) / quiz.questions.length) * 100}%` }} /></div></div>
        <fieldset className="quiz-question" key={activeQuestion.id}>
          <legend>{activeQuestion.prompt} <small>({activeQuestion.marks} mark{activeQuestion.marks === 1 ? '' : 's'})</small></legend>
          {textAnswerQuestion
            ? <textarea value={typeof activeAnswer === 'string' ? activeAnswer : ''} onChange={event => setAnswers(current => ({ ...current, [activeQuestion.id]: event.target.value }))} required />
            : (activeQuestion.options || []).map((option: string) => <label className="quiz-option" key={option}><input
              type={multiSelectQuestion ? 'checkbox' : 'radio'}
              name={activeQuestion.id}
              value={option}
              checked={multiSelectQuestion ? Array.isArray(activeAnswer) && activeAnswer.includes(option) : activeAnswer === option}
              onChange={event => setAnswers(current => {
                if (!multiSelectQuestion) return { ...current, [activeQuestion.id]: option }
                const selected = Array.isArray(current[activeQuestion.id]) ? current[activeQuestion.id] as string[] : []
                return { ...current, [activeQuestion.id]: event.target.checked ? [...selected, option] : selected.filter(item => item !== option) }
              })}
              required={!multiSelectQuestion}
            />{option}</label>)}
        </fieldset>
        {stage.quiz?.enableHints && activeQuestion.hint && <details className="quiz-hint"><summary>Need a small hint?</summary><p>{activeQuestion.hint}</p></details>}
        <p className="quiz-attempts">{quiz.attemptsRemaining} attempt(s) remaining.{textAnswerQuestion ? ' This answer may be reviewed by the creator.' : ''}</p>
        <div className="quiz-navigation"><button className="small-button" type="button" disabled={quizIndex === 0} onClick={() => setQuizIndex(index => Math.max(0, index - 1))}>Previous</button>{quizIndex < quiz.questions.length - 1 ? <button className="gold-button" type="button" disabled={!hasActiveAnswer} onClick={() => setQuizIndex(index => Math.min(quiz.questions.length - 1, index + 1))}>Next question <ArrowRight size={16} /></button> : <button className="gold-button" type="submit" disabled={busy || !hasActiveAnswer}>{busy ? 'Checking…' : 'Submit answers'}</button>}</div>
      </form>}
      {quizResult && <div className="quiz-result"><b>{quizResult.needsReview ? 'Your written answer is with the creator for review.' : `${quizResult.earnedMarks}/${quizResult.totalMarks} marks — ${quizResult.passed ? 'You passed!' : 'You can try again.'}`}</b></div>}
    </section>
  }
  function renderMemory() {
    return <>
      {stage.memory?.recipientInstructions && <section className="memory-instructions"><span>MEMORY COLLECTION</span><p>{stage.memory.recipientInstructions}</p></section>}
      {participantsNeeded > 0 && <section className="participants-area">
        <div className="panel-heading"><div><span>FAMILY MEMORIES</span><h2>{detail?.participantCount || 0}/{participantsNeeded} approved</h2></div></div>
        <p>Each person should confirm they agree to share their memory. Ask before adding any photo or video.</p>
        {stage.memory?.participantInstructions && <p className="memory-participant-instructions">{stage.memory.participantInstructions}</p>}
        {stage.memory?.deadline && <p className="memory-deadline">Submission deadline: {new Date(stage.memory.deadline).toLocaleString()}</p>}
        {detail?.participants?.map((participant: any) => <div className="participant-line" id={`notification-target-${participant._id}`} key={participant._id}><span>{participant.nickname || participant.name}</span><small>{participant.status}</small></div>)}
        {completed ? <p className="completed-note">This chapter is complete. Its memories are now part of your journey.</p> : <form className="participant-form" onSubmit={addParticipant}><input value={participantName} onChange={event => setParticipantName(event.target.value)} placeholder="Participant name" required /><input value={participantNickname} onChange={event => setParticipantNickname(event.target.value)} placeholder="Nickname (optional)" /><textarea value={participantMessage} onChange={event => setParticipantMessage(event.target.value)} placeholder="A short message (optional)" /><label className="consent-check"><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} />I confirm this participant has consented to share these memories.</label><UploadPicker onChange={selectFiles} busy={busy} progress={uploadProgress} label="Add participant photo or video" /><button className="small-button" disabled={busy || !consent || !participantMedia.length}>Register participant</button></form>}
      </section>}
      {participantsNeeded === 0 && !completed && <section className="upload-area"><div><FileUp /><span><b>Share a memory for this chapter</b><small>Images and videos up to 100 MB are sent directly to private cloud storage.</small></span></div>{stage.memory?.categories?.length > 0 && <div className="memory-categories">{stage.memory.categories.map((category: any) => <span key={category.name} title={category.description}>{category.name}</span>)}</div>}{(requiredUploads > 0 || stage.memory?.minimumPhotos > 0 || stage.memory?.minimumVideos > 0) && <p className="memory-upload-requirements">Ready: {uploads.length}/{requiredUploads} uploads · {photoCount}/{Number(stage.memory?.minimumPhotos || 0)} photos · {videoCount}/{Number(stage.memory?.minimumVideos || 0)} videos</p>}<UploadPicker onChange={selectFiles} busy={busy} progress={uploadProgress} label="Choose photo or video" /></section>}
    </>
  }
  function renderMoment(block: any) {
    const revealed = revealedBlocks.includes(block.id)
    const requiresReveal = ['secret_message', 'hidden_envelope', 'surprise_reveal', 'video_reveal', 'audio_message'].includes(block.type)
    return <article className={`experience-moment moment-${block.type}`} key={block.id}>
      <span>{block.type.replace(/_/g, ' ')}</span><h3>{block.title || 'A little surprise'}</h3>
      {requiresReveal && !revealed
        ? <button className="small-button" type="button" onClick={() => toggleExperienceBlock(block.id)}>{block.type === 'hidden_envelope' ? 'Open the envelope' : 'Reveal this moment'}</button>
        : <motion.p initial={{ opacity: 0, y: 7 }} animate={{ opacity: 1, y: 0 }}>{block.body}</motion.p>}
      {revealed && requiresReveal && <button className="text-button" type="button" onClick={() => toggleExperienceBlock(block.id)}>Hide for now</button>}
    </article>
  }
  function renderMixedLayout() {
    const renderedModules = new Set<string>()
    return <div className="experience-sequence">
      {experienceBlocks.map((block: any) => {
        if (block.type === 'letter') {
          if (renderedModules.has('letter')) return null
          renderedModules.add('letter')
          return <div className="experience-sequence-item" key={block.id}>{showLetter || block.body || block.title ? renderLetter(block) : null}</div>
        }
        if (block.type === 'quiz') {
          if (renderedModules.has('quiz')) return null
          renderedModules.add('quiz')
          return <div className="experience-sequence-item" key={block.id}>{showQuiz && renderQuiz()}</div>
        }
        if (block.type === 'memory') {
          if (renderedModules.has('memory')) return null
          renderedModules.add('memory')
          return <div className="experience-sequence-item" key={block.id}>{showMemory && renderMemory()}</div>
        }
        return <div className="experience-sequence-item" key={block.id}>{renderMoment(block)}</div>
      })}
      {showLetter && !hasBlock('letter') && <div className="experience-sequence-item">{renderLetter()}</div>}
      {showQuiz && !hasBlock('quiz') && <div className="experience-sequence-item">{renderQuiz()}</div>}
      {showMemory && !hasBlock('memory') && <div className="experience-sequence-item">{renderMemory()}</div>}
      {showLetter && hasLetter && <Link className="small-button letter-reader-link" to={`/recipient/letter/${initialStage._id}`}>Read Your Secret Letter</Link>}
    </div>
  }

  return <div className="dialog-backdrop stage-backdrop" role="dialog" aria-modal="true" aria-label={stage.title}>
    <section className={`stage-dialog experience-stage experience-${stageType} theme-${stage.experience?.theme || 'midnight'}`} style={accentStyle}>
      <button className="dialog-close" onClick={onClose} aria-label="Close">×</button>
      <span className="eyebrow">CHAPTER {String(stage.number).padStart(2, '0')}</span>
      <h2>{stage.title}</h2>
      <span className="experience-type-label">{stageType === 'story' ? 'A STORY TO OPEN' : stageType === 'quiz' ? 'A CHALLENGE TO SOLVE' : stageType === 'memory' ? 'A MEMORY TO GATHER' : 'A CHAPTER OF SURPRISES'}</span>
      {stage.subtitle && <p className="stage-subtitle">{stage.subtitle}</p>}
      {stage.description && <p className="stage-intro">{stage.description}</p>}
      {stage.experience?.openingText && <p className="experience-opening">{stage.experience.openingText}</p>}
      {stage.instructions && <section className="stage-instructions"><b>Your next little step</b><p>{stage.instructions}</p></section>}
      {error && <p className="error stage-error" role="alert">{error}</p>}
      {stage.instructionVideoUrl && <div className="instruction-video"><video src={stage.instructionVideoUrl} controls playsInline controlsList="nodownload" /><span><Play size={14} /> Chapter instructions</span></div>}
      {stage.flyerUrl && <img className="chapter-flyer" src={stage.flyerUrl} alt={`${stage.title} flyer`} />}
      {mixedLayout ? renderMixedLayout() : <>
        {showLetter && renderLetter()}
        {showLetter && <Link className="small-button letter-reader-link" to={`/recipient/letter/${initialStage._id}`}>Read Your Secret Letter</Link>}
        {showQuiz && renderQuiz()}
        {interactiveBlocks.length > 0 && <section className="experience-moments" aria-label="Chapter moments">{interactiveBlocks.map(renderMoment)}</section>}
        {showMemory && renderMemory()}
      </>}
      {participantMedia.length > 0 && participantsNeeded > 0 && <p className="upload-summary">{participantMedia.length} participant file(s) ready to register</p>}
      {uploads.length > 0 && <div className="uploaded-list">{uploads.map(asset => <span key={asset._id}>{asset.resourceType === 'video' ? <Film size={14} /> : <Image size={14} />}{asset.title || 'Memory'} <small>{asset.approvalStatus || 'pending review'}</small></span>)}</div>}
      {rejectionReason && <div className="rejection-note"><b>Your moment deserves another try.</b><p>{rejectionReason}</p></div>}
      {detail?.latestAttempt && notificationType === 'quiz_review' && <p className="submission-status" id={`notification-target-${detail.latestAttempt._id}`}>Quiz attempt review: <b>{detail.latestAttempt.reviewStatus}</b>{detail.latestAttempt.reviewReason ? ` · ${detail.latestAttempt.reviewReason}` : ''}</p>}
      {detail?.latestSubmission && <p className="submission-status" id={`notification-target-${detail.latestSubmission._id}`}>Latest submission: <b>{detail.latestSubmission.status}</b></p>}
      {completed && stage.completionMessage && <p className="completed-note">{stage.completionMessage}</p>}
      <div className="stage-actions">{completed ? <><small>This chapter has been approved and completed.</small><Link className="gold-button" to="/recipient">Continue Your Journey <ArrowRight size={17} /></Link></> : canSubmit ? <button className="gold-button" disabled={busy} onClick={submitStage}>{busy ? 'Working…' : creatorApprovalRequired ? 'Submit chapter for review' : 'Complete this chapter'} <ArrowRight size={17} /></button> : <small>{detail?.latestSubmission?.status === 'submitted' || detail?.latestSubmission?.status === 'pending_review' ? 'Your chapter is waiting for the creator’s review.' : 'Complete this chapter’s requirements to submit it.'}</small>}</div>
    </section>
  </div>
}

function UploadPicker({ onChange, busy, progress, label }: { onChange: (event: React.ChangeEvent<HTMLInputElement>) => void; busy: boolean; progress: number | null; label: string }) {
  return <div className="upload-picker"><label className="small-button"><Upload size={15} />{busy && progress !== null ? `Uploading ${progress}%` : label}<input type="file" accept="image/*,video/*" multiple onChange={onChange} disabled={busy} /></label>{busy && <button className="text-button cancel-upload" onClick={() => window.dispatchEvent(new Event('cancel-cloud-upload'))}>Cancel</button>}</div>
}

function AdminSectionPlaceholder({ id, title, description }: { id: string; title: string; description: string }) {
  return <section className="panel admin-lower-panel admin-section-placeholder" id={id} aria-labelledby={`${id}-heading`}>
    <div className="panel-heading"><div><span>JOURNEY SETUP REQUIRED</span><h2 id={`${id}-heading`}>{title}</h2></div></div>
    <p>{description}</p>
  </section>
}

function generateStrongPrivateCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const randomValues = new Uint8Array(32)
  globalThis.crypto.getRandomValues(randomValues)
  return Array.from(randomValues, value => alphabet[value & 31]).join('')
}

function escapeXml(value: string) {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&apos;'
  })[character] || character)
}

function createInvitationCardSvg({ recipientName, headline, message, printedDate, qrPng }: {
  recipientName: string
  headline: string
  message: string
  printedDate: string
  qrPng: string
}) {
  const safeName = escapeXml(recipientName)
  const safeHeadline = escapeXml(headline)
  const safeMessage = escapeXml(message)
  const safeDate = escapeXml(printedDate)
  const safeQr = escapeXml(qrPng)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="600" viewBox="0 0 1200 600">
    <rect width="1200" height="600" rx="34" fill="#fbf8f0"/>
    <rect x="14" y="14" width="1172" height="572" rx="27" fill="none" stroke="#d7c49b" stroke-width="2"/>
    <path d="M840 18 C772 124 889 190 823 291 C778 363 874 443 828 582" fill="none" stroke="#c3a36a" stroke-width="3"/>
    <g fill="none" stroke="#bca477" stroke-width="2" opacity=".8">
      <path d="M42 526 C102 458 96 367 145 298 C177 252 200 209 206 151"/>
      <path d="M97 416 C61 385 56 356 64 335 C94 343 113 368 115 393"/>
      <path d="M125 356 C163 334 178 306 174 282 C144 287 123 310 118 337"/>
      <path d="M155 285 C123 257 119 231 130 210 C157 225 173 249 169 274"/>
      <path d="M177 222 C208 201 219 176 211 154 C184 166 171 189 169 213"/>
      <path d="M82 454 C49 449 30 429 30 408 C56 409 78 425 90 445"/>
      <path d="M51 485 C25 483 9 470 7 452 C29 452 46 463 58 478"/>
      <path d="M198 178 C220 149 224 121 213 102 C190 119 183 146 190 168"/>
      <circle cx="206" cy="112" r="25"/><circle cx="185" cy="128" r="22"/><circle cx="221" cy="137" r="20"/>
      <circle cx="206" cy="129" r="7" fill="#c6a86f"/>
      <path d="M260 180 C245 170 244 150 259 144 C273 140 279 156 260 180Z"/>
      <path d="M275 193 C289 180 309 182 311 197 C313 212 294 216 275 193Z"/>
      <path d="M240 213 C232 196 240 180 255 183 C269 187 263 205 240 213Z"/>
      <path d="M250 232 C269 228 282 240 275 253 C267 265 251 252 250 232Z"/>
      <circle cx="258" cy="207" r="6" fill="#c6a86f"/>
    </g>
    <text x="535" y="205" text-anchor="middle" fill="#9a7a4e" font-family="Georgia,serif" font-size="61" font-style="italic">${safeName}</text>
    <text x="535" y="255" text-anchor="middle" fill="#897452" font-family="Georgia,serif" font-size="24">&amp;</text>
    <text x="535" y="315" text-anchor="middle" fill="#796748" font-family="Georgia,serif" font-size="28">${safeHeadline}</text>
    ${safeMessage ? `<text x="535" y="359" text-anchor="middle" fill="#8a806e" font-family="Georgia,serif" font-size="17">${safeMessage}</text>` : ''}
    <path d="M400 405 H475 M595 405 H670" stroke="#c6aa75" stroke-width="1"/>
    <text x="535" y="411" text-anchor="middle" fill="#9a8055" font-family="Georgia,serif" font-size="16" letter-spacing="5">${safeDate}</text>
    <path d="M505 451 C517 435 535 445 535 458 C535 445 553 435 565 451 C578 468 553 483 535 496 C517 483 492 468 505 451Z" fill="none" stroke="#b59862" stroke-width="2"/>
    <path d="M963 162 C975 148 991 157 991 169 C991 157 1007 148 1019 162 C1032 178 1008 193 991 205 C974 193 950 178 963 162Z" fill="none" stroke="#b59862" stroke-width="2"/>
    <rect x="920" y="225" width="210" height="210" rx="8" fill="#fff" stroke="#bca477" stroke-width="2"/>
    <image href="${safeQr}" x="930" y="235" width="190" height="190" preserveAspectRatio="xMidYMid meet"/>
    <path d="M960 474 C988 490 1018 490 1046 474" fill="none" stroke="#bca477" stroke-width="2"/>
    <text x="1003" y="519" text-anchor="middle" fill="#8a7651" font-family="Georgia,serif" font-size="16">A little surprise awaits</text>
  </svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

function Admin() {
  const location = useLocation()
  const navigate = useNavigate()
  const focusedRoute = ADMIN_NAV_ITEMS.find(item => item.path === location.pathname)
  const focusedSection = focusedRoute && ADMIN_DASHBOARD_SECTIONS.has(focusedRoute.section) ? focusedRoute.section : undefined
  const requestedJourneyId = new URLSearchParams(location.search).get('journeyId') || ''
  const [data, setData] = useState<any>(null)
  const [selectedJourneyId, setSelectedJourneyId] = useState(() => /^[a-f\d]{24}$/i.test(requestedJourneyId) ? requestedJourneyId : '')
  const [dashboardLoaded, setDashboardLoaded] = useState(false)
  const [qr, setQr] = useState<{ label: string; recipientUrl: string; svg: string; png: string; cardSvg: string; invitationId: string; expiresAt?: string | null } | null>(null)
  const [qrFormOpen, setQrFormOpen] = useState(false)
  const [qrLabel, setQrLabel] = useState('')
  const [qrRecipientName, setQrRecipientName] = useState('')
  const [qrHeadline, setQrHeadline] = useState('')
  const [qrMessage, setQrMessage] = useState('')
  const [qrPrintedDate, setQrPrintedDate] = useState('')
  const [verificationCode, setVerificationCode] = useState('')
  const [showVerificationCode, setShowVerificationCode] = useState(false)
  const [qrExpiry, setQrExpiry] = useState('')
  const [qrError, setQrError] = useState('')
  const [creatingQR, setCreatingQR] = useState(false)
  const [dialog, setDialog] = useState<'journey' | 'editJourney' | 'stage' | 'editStage' | null>(null)
  const [editingStage, setEditingStage] = useState<Stage | null>(null)
  const [previewStage, setPreviewStage] = useState<Stage | null>(null)
  const [message, setMessage] = useState('')
  const [submissions, setSubmissions] = useState<any[]>([])
  const [helpConversations, setHelpConversations] = useState<any[]>([])
  const [participantEntries, setParticipantEntries] = useState<any[]>([])
  const [quizAttempts, setQuizAttempts] = useState<any[]>([])
  const [invitations, setInvitations] = useState<any[]>([])
  const [deliveryJourneys, setDeliveryJourneys] = useState<any[]>([])
  const [recipients, setRecipients] = useState<any[]>([])
  const [media, setMedia] = useState<MediaAsset[]>([])
  const [adminMediaQuery, setAdminMediaQuery] = useState('')
  const [adminMediaFilter, setAdminMediaFilter] = useState('all')
  const [approvedMedia, setApprovedMedia] = useState<MediaAsset[]>([])
  const [filmIds, setFilmIds] = useState<string[]>([])
  const [savedFilm, setSavedFilm] = useState<any>(null)
  const [filmTitle, setFilmTitle] = useState('OUR BEAUTIFUL SECRET JOURNEY')
  const [filmOpening, setFilmOpening] = useState('Every journey begins with a single moment...')
  const [filmEnding, setFilmEnding] = useState('Distance could never stop me from making every moment special. These memories will always belong to us.')
  const [filmCaptions, setFilmCaptions] = useState<Record<string, string>>({})
  const [filmDurations, setFilmDurations] = useState<Record<string, number>>({})
  const [filmTransitions, setFilmTransitions] = useState<Record<string, string>>({})
  const [finalVideoAsset, setFinalVideoAsset] = useState<MediaAsset | null>(null)
  const [adminUploadProgress, setAdminUploadProgress] = useState<number | null>(null)
  const [draggedStageId, setDraggedStageId] = useState<string | null>(null)
  const adminUploadRef = useRef<XMLHttpRequest | null>(null)
  useEffect(() => {
    if (/^[a-f\d]{24}$/i.test(requestedJourneyId)) setSelectedJourneyId(requestedJourneyId)
  }, [requestedJourneyId])
  const refresh = useCallback(async () => {
    setDashboardLoaded(false)
    const journeyIdToLoad = /^[a-f\d]{24}$/i.test(requestedJourneyId) ? requestedJourneyId : selectedJourneyId
    const response = await api.get('/admin/dashboard', journeyIdToLoad ? { params: { journeyId: journeyIdToLoad } } : undefined)
    setData(response.data)
    if (response.data.journey?._id) {
      const notificationParams = new URLSearchParams(location.search)
      const targetQuizId = notificationParams.get('notificationType') === 'quiz_submitted'
        && /^[a-f\d]{24}$/i.test(notificationParams.get('recordId') || '')
        ? notificationParams.get('recordId')
        : ''
      const [submissionResponse, participantResponse, quizResponse, qrResponse, filmResponse, recipientResponse, mediaResponse, helpResponse, deliveryResponse] = await Promise.all([
        api.get('/admin/submissions'), api.get('/admin/participants'), api.get('/admin/quiz-attempts', targetQuizId ? { params: { recordId: targetQuizId } } : undefined),
        api.get('/admin/qr'), api.get(`/admin/final-film/${response.data.journey._id}`),
        api.get('/admin/recipients'), api.get('/admin/media'), api.get('/admin/help'), api.get('/admin/delivery-status')
      ])
      setSubmissions(submissionResponse.data.submissions || [])
      setParticipantEntries(participantResponse.data.participants || [])
      setQuizAttempts(quizResponse.data.attempts || [])
      setInvitations(qrResponse.data.invitations || [])
      setDeliveryJourneys(deliveryResponse.data.journeys || [])
      setRecipients(recipientResponse.data.recipients || [])
      setMedia(mediaResponse.data.media || [])
      setHelpConversations(helpResponse.data.conversations || [])
      setApprovedMedia(filmResponse.data.approvedMedia || [])
      const saved = filmResponse.data.film || null
      setSavedFilm(saved)
      setFilmTitle(saved?.title || 'OUR BEAUTIFUL SECRET JOURNEY')
      setFilmOpening(saved?.openingMessage || 'Every journey begins with a single moment...')
      setFilmEnding(saved?.endingMessage || 'Distance could never stop me from making every moment special. These memories will always belong to us.')
      setFilmIds((saved?.timeline || []).map((item: any) => String(item.mediaAsset?._id || item.mediaAsset)))
      setFilmCaptions(Object.fromEntries((saved?.timeline || []).map((item: any) => [String(item.mediaAsset?._id || item.mediaAsset), item.caption || ''])))
      setFilmDurations(Object.fromEntries((saved?.timeline || []).map((item: any) => [String(item.mediaAsset?._id || item.mediaAsset), item.durationSeconds || 6])))
      setFilmTransitions(Object.fromEntries((saved?.timeline || []).map((item: any) => [String(item.mediaAsset?._id || item.mediaAsset), item.transition || 'fade'])))
      setFinalVideoAsset(filmResponse.data.renderedMedia || null)
      setDashboardLoaded(true)
    } else {
      setSubmissions([]); setParticipantEntries([]); setQuizAttempts([]); setInvitations([]); setDeliveryJourneys([]); setRecipients([]); setMedia([]); setHelpConversations([]); setApprovedMedia([]); setSavedFilm(null); setFilmIds([]); setFinalVideoAsset(null)
      setDashboardLoaded(true)
    }
  }, [location.search, requestedJourneyId, selectedJourneyId])
  useEffect(() => {
    refresh().catch((error: any) => {
      setData(null)
      setDashboardLoaded(true)
      setMessage(error.response?.data?.message || 'Could not load the admin dashboard')
    })
  }, [refresh])
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const section = params.get('section') || location.hash.slice(1)
    const recordId = params.get('recordId') || ''
    const messageId = params.get('messageId') || ''
    if (!section || !dashboardLoaded) return
    const target = messageId
      ? document.getElementById(`notification-message-${messageId}`)
      : recordId ? document.getElementById(`notification-target-${recordId}`) : null
    if (!target && (messageId || recordId)) setMessage('The linked notification record is no longer available. Showing its section.')
    const sectionElement = document.getElementById(section)
    const frame = window.requestAnimationFrame(() => {
      const element = target || sectionElement
      element?.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        block: 'center'
      })
      if (target) {
        target.classList.add('notification-highlight')
        window.setTimeout(() => target.classList.remove('notification-highlight'), 2200)
      }
    })
    return () => window.cancelAnimationFrame(frame)
  }, [dashboardLoaded, location.hash, location.search])
  async function createJourney(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    try {
      const response = await api.post('/admin/journey', { title: form.get('title'), recipientName: form.get('recipientName'), recipientEmail: form.get('recipientEmail') })
      setSelectedJourneyId(String(response.data._id))
      setDialog(null)
      setMessage('Journey created.')
      await refresh()
    } catch (error: any) { setMessage(error.response?.data?.message || 'Could not create journey') }
  }
  async function saveJourneySettings(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!data?.journey?._id) return
    const form = new FormData(e.currentTarget)
    try {
      await api.patch(`/admin/journey/${data.journey._id}`, {
        title: form.get('title'), recipientName: form.get('recipientName'),
        recipientEmail: form.get('recipientEmail'),
        minimumParticipants: Number(form.get('minimumParticipants')) || 4
      })
      setDialog(null)
      setMessage('Journey settings updated.')
      await refresh()
    } catch (error: any) { setMessage(error.response?.data?.message || 'Could not update journey settings') }
  }
  async function persistStage(draft: StageDraft, stageId?: string) {
    if (!data?.journey?._id) throw new Error('Create or select a journey before saving a chapter.')
    const payload = {
      title: draft.title,
      type: draft.type,
      subtitle: draft.subtitle,
      description: draft.description,
      instructions: draft.instructions,
      completionMessage: draft.completionMessage,
      participantRequirement: draft.participantRequirement,
      requiredUploads: draft.requiredUploads,
      letter: { ...draft.letter, ...(draft.letter.imageMediaId ? { imageMedia: draft.letter.imageMediaId } : {}) },
      quiz: draft.quiz,
      memory: draft.memory,
      experience: draft.experience,
      completionRules: draft.completionRules,
      ...(draft.coverMediaId ? { coverMedia: draft.coverMediaId } : {}),
      ...(draft.instructionMediaId ? { instructionMedia: draft.instructionMediaId } : {}),
      ...(draft.flyerMediaId ? { flyerMedia: draft.flyerMediaId } : {})
    }
    let savedStage: StageStudioStage
    if (stageId) {
      const { data: updatedStage } = await api.patch(`/admin/stages/${stageId}`, payload)
      savedStage = updatedStage
      if (editingStage?.status !== 'completed' && draft.status !== editingStage?.status) {
        await api.patch(`/admin/stages/${stageId}/status`, { status: draft.status })
      }
    } else {
      const { data: createdStage } = await api.post('/admin/stages', {
        journeyId: data.journey._id,
        ...payload,
        status: draft.status
      })
      savedStage = createdStage
    }
    await refresh()
    setMessage(`Chapter ${savedStage.number || editingStage?.number || ''} saved.`.trim())
    return { _id: String(savedStage._id || stageId) }
  }
  async function openStageEditor(stage: Stage) {
    try {
      const { data } = await api.get(`/admin/stages/${stage._id}`)
      setEditingStage(data.stage)
      setDialog('editStage')
    } catch (error: any) { setMessage(error.response?.data?.message || 'Could not load chapter editor') }
  }
  async function openStagePreview(stage: Stage) {
    try {
      const { data } = await api.get(`/admin/stages/${stage._id}`)
      setPreviewStage(data.stage)
    } catch (error: any) { setMessage(error.response?.data?.message || 'Could not load chapter preview') }
  }
  async function uploadStageAsset(stageId: string, purpose: 'instruction' | 'letter' | 'cover' | 'flyer', file: File) {
    if (!data?.journey?._id) throw new Error('Create or select a journey before uploading private media.')
    const expectedPrefix = purpose === 'instruction' ? 'video/' : 'image/'
    if (!file.type.startsWith(expectedPrefix)) throw new Error(`Choose a ${purpose === 'instruction' ? 'video' : 'photo'} file.`)
    if (file.size > 100 * 1024 * 1024) throw new Error('File must be 100 MB or smaller.')
    setAdminUploadProgress(0)
    try {
      return await uploadToCloudinary(file, stageId, data.journey._id, setAdminUploadProgress, xhr => { adminUploadRef.current = xhr }, 'admin', purpose)
    } catch (error: any) {
      throw new Error(error.response?.data?.message || error.message || 'Upload failed.')
    }
    finally { setAdminUploadProgress(null); adminUploadRef.current = null }
  }
  async function setJourneyStatus(status: 'active' | 'paused') {
    if (!data?.journey?._id) return
    try {
      await api.patch(`/admin/journey/${data.journey._id}/status`, { status })
      setMessage(status === 'active' ? 'Journey activated.' : 'Journey paused.')
      await refresh()
    } catch (error: any) { setMessage(error.response?.data?.message || 'Could not update journey status') }
  }
  function openQRForm() {
    if (!data?.journey) return
    if (data.journey.status !== 'active') {
      setMessage('Activate the journey before creating a QR invitation.')
      return
    }
    if (!data.stages.length) {
      setMessage('A QR invitation does not create a stage. Create a stage and choose “Publish now” first.')
      setDialog('stage')
      return
    }
    if (!data.stages.some((stage: Stage) => stage.status === 'active')) {
      setMessage('Publish a stage first, then create its QR invitation.')
      return
    }
    const recipientName = data.journey.recipientName?.trim().split(/\s+/)[0] || 'Arisha'
    const baseLabel = `${recipientName} — New Year Secret Invitation`
    const journeyId = String(data.journey._id)
    const existingLabels = new Set(invitations
      .filter((invitation: any) => String(invitation.journey?._id || invitation.journey || '') === journeyId)
      .map((invitation: any) => invitation.label).filter(Boolean))
    let invitationLabel = baseLabel
    let labelNumber = 2
    while (existingLabels.has(invitationLabel)) {
      invitationLabel = `${baseLabel} ${labelNumber}`
      labelNumber += 1
    }
    setQrLabel(invitationLabel)
    setQrRecipientName(recipientName)
    setQrHeadline(data.journey.title || 'A New Year Surprise')
    setQrMessage(data.stages.find((stage: Stage) => stage.status === 'active')?.subtitle || '')
    setQrPrintedDate('01.01.2027')
    const defaultExpiry = new Date(2027, 0, 7, 23, 59)
    setQrExpiry(defaultExpiry > new Date() ? '2027-01-07T23:59' : '')
    setQrError('')
    setShowVerificationCode(false)
    try {
      setVerificationCode(generateStrongPrivateCode())
    } catch {
      setVerificationCode('')
      setQrError('Secure code generation is unavailable in this browser. Enter a private code manually or try an updated browser.')
    }
    setQrFormOpen(true)
  }
  function regeneratePrivateCode() {
    try {
      setVerificationCode(generateStrongPrivateCode())
      setQrError('')
    } catch {
      setQrError('Secure code generation is unavailable in this browser. Enter a private code manually or try an updated browser.')
    }
  }
  async function createQR(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!data?.journey) return
    if (verificationCode.length < 10) {
      setQrError('The private invitation code must be at least 10 characters.')
      return
    }
    let expiresAt: string | undefined
    if (qrExpiry) {
      const expiryDate = new Date(qrExpiry)
      if (Number.isNaN(expiryDate.getTime()) || expiryDate <= new Date()) {
        setQrError('Choose a valid future expiry date and time, or leave expiry blank.')
        return
      }
      expiresAt = expiryDate.toISOString()
    }
    setCreatingQR(true)
    setQrError('')
    try {
      const response = await api.post('/admin/qr', { journeyId: data.journey._id, label: qrLabel.trim(), verificationCode, expiresAt })
      const cardSvg = createInvitationCardSvg({ recipientName: qrRecipientName.trim(), headline: qrHeadline.trim(), message: qrMessage.trim(), printedDate: qrPrintedDate.trim(), qrPng: response.data.png })
      setQr({ label: response.data.label, recipientUrl: response.data.recipientUrl, svg: response.data.svg, png: response.data.png, cardSvg, invitationId: response.data.invitationId, expiresAt: response.data.expiresAt })
      setShowVerificationCode(false)
      setQrFormOpen(false)
      setMessage('Invitation saved and its QR image is ready. Download the QR and share the private code separately.')
      try {
        await refresh()
      } catch (error: any) {
        setMessage(`Invitation and QR were created, but the history could not refresh. The QR remains available here. ${error.response?.data?.message || ''}`.trim())
      }
    } catch (error: any) {
      setQrError(operationFailure(error, 'QR invitation creation', 'Fix the reported issue before retrying. If the server connection dropped, close this form and refresh the invitation list first to avoid creating another invitation.'))
    } finally {
      setCreatingQR(false)
    }
  }
  async function copyInvitationLink() {
    if (!qr) return
    try {
      await navigator.clipboard.writeText(qr.recipientUrl)
      setMessage('Invitation link copied. Share the private access code separately.')
    } catch {
      setMessage('Could not copy the invitation link automatically. Use “Open invitation” and copy its address; share the private code separately.')
    }
  }
  async function copyPrivateAccessCode() {
    if (!verificationCode) {
      setMessage('The private code is no longer available in this page. Do not retry invitation creation; create a new invitation only if needed.')
      return
    }
    try {
      await navigator.clipboard.writeText(verificationCode)
      setMessage('Private access code copied. Keep it private and share it separately from the QR after creation.')
    } catch {
      setMessage('Could not copy the private access code automatically. Reveal it here and copy it manually.')
    }
  }
  function downloadInvitationCard() {
    if (!qr) return
    const cardImage = document.createElement('img')
    cardImage.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = 1200
      canvas.height = 600
      const context = canvas.getContext('2d')
      if (!context) {
        setMessage('The invitation was created, but this browser could not render the card PNG. Download the card SVG instead.')
        return
      }
      context.drawImage(cardImage, 0, 0, canvas.width, canvas.height)
      canvas.toBlob(blob => {
        if (!blob) {
          setMessage('The invitation was created, but the card PNG could not be exported. Download the card SVG instead.')
          return
        }
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = 'arisha-new-year-secret-invitation.png'
        link.click()
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
        setMessage('The browser was asked to download the invitation PNG. Check Downloads to confirm it was saved.')
      }, 'image/png')
    }
    cardImage.onerror = () => setMessage('The invitation was created, but the personalized card could not be rendered. Download the QR PNG instead.')
    cardImage.src = qr.cardSvg
  }
  function closeQR() {
    setQr(null)
    setVerificationCode('')
    setShowVerificationCode(false)
  }
  function closeQRForm() {
    setQrFormOpen(false)
    setVerificationCode('')
    setShowVerificationCode(false)
  }
  async function uploadWelcomeVideo(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !data?.journey?._id) return
    if (!file.type.startsWith('video/') || file.size > 100 * 1024 * 1024) { setMessage('Choose a video file no larger than 100 MB.'); return }
    setAdminUploadProgress(0)
    try {
      await uploadToCloudinary(file, '', data.journey._id, setAdminUploadProgress, xhr => { adminUploadRef.current = xhr }, 'admin', 'welcome')
      setMessage('Welcome video uploaded privately.')
      await refresh()
    } catch (error: any) { setMessage(error.message || error.response?.data?.message || 'Welcome video upload failed') }
    finally { setAdminUploadProgress(null); adminUploadRef.current = null }
  }
  async function reviewSubmission(id: string, status: 'approved' | 'rejected') {
    const reason = status === 'rejected' ? window.prompt('Please enter the feedback/reason for resubmission:') : ''
    if (status === 'rejected' && !reason?.trim()) return
    try { await api.post(`/admin/submissions/${id}/review`, { status, reason }); setMessage(`Submission ${status}.`); await refresh() }
    catch (error: any) { setMessage(error.response?.data?.message || 'Could not review submission') }
  }
  async function moveStage(stageId: string, direction: -1 | 1) {
    if (!data?.stages) return
    const order = [...data.stages]
    const index = order.findIndex((stage: Stage) => stage._id === stageId)
    const next = index + direction
    if (index < 0 || next < 0 || next >= order.length) return
    ;[order[index], order[next]] = [order[next], order[index]]
    await persistStageOrder(order)
  }
  async function persistStageOrder(order: Stage[]) {
    try {
      await api.post('/admin/stages/reorder', { journeyId: data.journey._id, stageIds: order.map(stage => stage._id) })
      await refresh()
    } catch (error: any) { setMessage(error.response?.data?.message || 'Could not reorder chapters') }
  }
  async function dropStage(sourceId: string, targetId: string) {
    if (!data?.stages || sourceId === targetId) return
    const order = [...data.stages]
    const sourceIndex = order.findIndex((stage: Stage) => stage._id === sourceId)
    const targetIndex = order.findIndex((stage: Stage) => stage._id === targetId)
    if (sourceIndex < 0 || targetIndex < 0) return
    const [dragged] = order.splice(sourceIndex, 1)
    order.splice(targetIndex, 0, dragged)
    await persistStageOrder(order)
  }
  async function duplicateStage(stage: Stage) {
    try {
      await api.post(`/admin/stages/${stage._id}/duplicate`)
      setMessage('Draft chapter duplicated. Add unique media, then publish when ready.')
      await refresh()
    } catch (error: any) { setMessage(error.response?.data?.message || 'Could not duplicate chapter') }
  }
  async function updateStageStatus(stage: Stage, status: 'draft' | 'active' | 'locked') {
    try {
      await api.patch(`/admin/stages/${stage._id}/status`, { status })
      setMessage(status === 'active' ? 'Chapter published/unlocked.' : status === 'locked' ? 'Chapter locked.' : 'Chapter saved as a draft.')
      await refresh()
    } catch (error: any) { setMessage(error.response?.data?.message || 'Could not update chapter status') }
  }
  async function deleteStage(stage: Stage) {
    if (!window.confirm(`Delete "${stage.title}"? This is only allowed if the chapter has no activity or media.`)) return
    try { await api.delete(`/admin/stages/${stage._id}`); setMessage('Chapter deleted.'); await refresh() }
    catch (error: any) { setMessage(error.response?.data?.message || 'Could not delete chapter') }
  }
  async function reviewParticipant(id: string, status: 'approved' | 'rejected') {
    const reason = status === 'rejected' ? window.prompt('Please enter feedback for this participant:') : ''
    if (status === 'rejected' && !reason?.trim()) return
    try { await api.post(`/admin/participants/${id}/review`, { status, reason }); setMessage(`Participant entry ${status}.`); await refresh() }
    catch (error: any) { setMessage(error.response?.data?.message || 'Could not review participant') }
  }
  async function reviewQuiz(id: string, status: 'approved' | 'rejected') {
    const reason = status === 'rejected' ? window.prompt('Please enter feedback for the answer:') : ''
    if (status === 'rejected' && !reason?.trim()) return
    try { await api.post(`/admin/quiz-attempts/${id}/review`, { status, reason }); setMessage(`Short answer ${status}.`); await refresh() }
    catch (error: any) { setMessage(error.response?.data?.message || 'Could not review quiz answer') }
  }
  async function cancelInvitation(id: string) {
    if (!window.confirm('Cancel this QR code? Arisha will no longer be able to use it. You can generate a new one anytime.')) return
    try { await api.patch(`/admin/invitations/${id}/cancel`); await refresh() }
    catch (error: any) { setMessage(error.response?.data?.message || 'Could not cancel invitation') }
  }
  function toggleFilmAsset(asset: MediaAsset, selected: boolean) {
    setFilmIds(current => selected ? [...current, asset._id] : current.filter(id => id !== asset._id))
    if (selected) {
      setFilmCaptions(current => ({ ...current, [asset._id]: current[asset._id] || '' }))
      setFilmDurations(current => ({ ...current, [asset._id]: current[asset._id] || 6 }))
      setFilmTransitions(current => ({ ...current, [asset._id]: current[asset._id] || 'fade' }))
    }
  }
  function moveFilmClip(mediaAsset: string, direction: -1 | 1) {
    setFilmIds(current => {
      const index = current.indexOf(mediaAsset)
      const target = index + direction
      if (index < 0 || target < 0 || target >= current.length) return current
      const reordered = [...current]
      ;[reordered[index], reordered[target]] = [reordered[target], reordered[index]]
      return reordered
    })
  }
  async function saveFilm() {
    if (!data?.journey?._id || !filmIds.length) return
    const timeline = filmIds.map((mediaAsset, order) => {
      const asset = approvedMedia.find(item => item._id === mediaAsset)
      return {
        mediaAsset,
        title: asset?.title || `Memory ${order + 1}`,
        caption: filmCaptions[mediaAsset] || '',
        stageNumber: asset?.stage?.number || 0,
        transition: filmTransitions[mediaAsset] || 'fade',
        durationSeconds: Number(filmDurations[mediaAsset]) || 6,
        order
      }
    })
    try {
      const { data: film } = await api.post('/admin/final-film', { journeyId: data.journey._id, title: filmTitle, openingMessage: filmOpening, endingMessage: filmEnding, timeline })
      setSavedFilm(film)
      setFinalVideoAsset(null)
      setMessage('Film timeline saved as a draft. Export it for local rendering; publishing stays locked until all chapters are complete.')
    } catch (error: any) { setMessage(error.response?.data?.message || 'Could not save final film') }
  }
  async function exportManifest() {
    if (!savedFilm) return
    const manifest = {
      title: filmTitle,
      openingMessage: filmOpening,
      endingMessage: filmEnding,
      timeline: filmIds.map((mediaAsset, order) => {
        const asset = approvedMedia.find(item => item._id === mediaAsset)
        const extension = asset?.title?.split('.').pop()?.match(/^[a-z0-9]{2,5}$/i)?.[0]
        return {
          localFile: `./clips/clip-${String(order + 1).padStart(2, '0')}.${extension || (asset?.resourceType === 'video' ? 'mp4' : 'jpg')}`,
          resourceType: asset?.resourceType || 'image',
          title: asset?.title || `Memory ${order + 1}`,
          caption: filmCaptions[mediaAsset] || '',
          durationSeconds: Number(filmDurations[mediaAsset]) || 6,
          transition: filmTransitions[mediaAsset] || 'fade',
          stageNumber: asset?.stage?.number || 0
        }
      })
    }
    const file = new File([JSON.stringify(manifest, null, 2)], 'our-beautiful-secret-journey-manifest.json', { type: 'application/json' })
    if (typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({
          files: [file],
          title: 'Our Beautiful Secret Journey',
          text: 'Final-film rendering manifest'
        })
        setMessage('Manifest shared successfully.')
        return
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          setMessage('Sharing cancelled. No file was sent.')
          return
        }
        const reason = error instanceof Error ? error.message : 'Unknown sharing error'
        setMessage(`Sharing failed (${reason}); downloading the manifest instead.`)
      }
    } else {
      setMessage('File sharing is not available in this browser; download the manifest and attach it manually.')
    }

    const url = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = url
    link.download = file.name
    link.click()
    URL.revokeObjectURL(url)
  }
  async function uploadFinalFilm(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !data?.journey?._id || !savedFilm) return
    if (file.type !== 'video/mp4' || file.size > 100 * 1024 * 1024) {
      setMessage('Choose a rendered MP4 no larger than 100 MB.')
      return
    }
    setAdminUploadProgress(0)
    try {
      const asset = await uploadToCloudinary(file, '', data.journey._id, setAdminUploadProgress, xhr => { adminUploadRef.current = xhr }, 'admin', 'final-film')
      setFinalVideoAsset(asset)
      setMessage('Rendered MP4 uploaded privately. Publish it after checking the preview.')
    } catch (error: any) { setMessage(error.response?.data?.message || error.message || 'Final film upload failed') }
    finally { setAdminUploadProgress(null); adminUploadRef.current = null }
  }
  async function publishFinalFilm() {
    if (!data?.journey?._id || !finalVideoAsset?._id) return
    try {
      await api.post(`/admin/final-film/${data.journey._id}/publish`, { mediaAssetId: finalVideoAsset._id })
      setMessage('Final reveal published privately for the verified recipient.')
      await refresh()
    } catch (error: any) { setMessage(error.response?.data?.message || 'Could not publish the final reveal') }
  }
  async function updateDownloadPermission(asset: MediaAsset, allowed: boolean) {
    try {
      const { data: updated } = await api.patch(`/admin/media/${asset._id}/download`, { allowed })
      setMedia(current => current.map(item => item._id === asset._id ? updated : item))
    } catch (error: any) { setMessage(error.response?.data?.message || 'Could not update download permission') }
  }
  const stats = data?.stats || {
    totalJourneys: 0, totalStages: 0, totalRecipients: 0, qrScans: 0, activeInvitations: 0,
    pendingApprovals: 0, approvedSubmissions: 0, rejectedSubmissions: 0, photos: 0,
    videos: 0, participants: 0, completedStages: 0, progress: 0
  }
  const selectedId = String(data?.journey?._id || '')
  const selectedDelivery = deliveryJourneys.find((journey: any) => String(journey._id) === selectedId)
  const belongsToSelectedJourney = (item: any) => String(item.journey?._id || item.journey || '') === selectedId
  const currentSubmissions = submissions.filter(belongsToSelectedJourney)
  const currentParticipants = participantEntries.filter(belongsToSelectedJourney)
  const currentQuizAttempts = quizAttempts.filter(belongsToSelectedJourney)
  const currentInvitations = invitations.filter(belongsToSelectedJourney)
  const currentRecipients = recipients.filter(belongsToSelectedJourney)
  const currentMedia = media.filter(belongsToSelectedJourney)
  const currentHelpConversations = helpConversations.filter(belongsToSelectedJourney)
  const filteredAdminMedia = useMemo(() => currentMedia.filter(asset => {
    const matchesText = `${asset.title || ''} ${asset.description || ''} ${asset.stage?.title || ''} ${asset.purpose || ''} ${(asset.tags || []).join(' ')}`.toLowerCase().includes(adminMediaQuery.trim().toLowerCase())
    const matchesFilter = adminMediaFilter === 'all' || adminMediaFilter === asset.resourceType || adminMediaFilter === asset.approvalStatus
    return matchesText && matchesFilter
  }), [currentMedia, adminMediaQuery, adminMediaFilter])
  const hasPublishedStage = Boolean(data?.stages?.some((stage: Stage) => stage.status === 'active'))
  const hasLiveInvitation = currentInvitations.some((invitation: any) => !invitation.revokedAt && !['cancelled', 'revoked', 'used', 'expired'].includes(invitation.status) && !invitation.usedAt && (!invitation.expiresAt || new Date(invitation.expiresAt) > new Date()))
  const invitationScanCount = currentInvitations.reduce((total: number, invitation: any) => total + (invitation.scans?.length || 0), 0)
  const qrWorkflowSteps = [
    { title: 'Step 1 — Activate Journey', status: data?.journey?.status === 'active' ? 'Complete' : 'Needs action', detail: data?.journey?.status === 'active' ? 'Journey is active.' : 'Activate the journey before inviting a recipient.' },
    { title: 'Step 2 — Create and Publish First Stage', status: hasPublishedStage ? 'Complete' : data?.stages?.length ? 'Needs publish' : 'Needs action', detail: hasPublishedStage ? 'A published stage is available.' : data?.stages?.length ? 'Publish one of the existing draft or locked stages.' : 'Create a stage and select “Publish now”.' },
    { title: 'Step 3 — Generate QR Invitation', status: hasLiveInvitation ? 'Complete' : hasPublishedStage ? 'Ready' : 'Waiting', detail: hasLiveInvitation ? 'An active invitation is saved.' : hasPublishedStage ? 'Ready to create an invitation.' : 'Requires an active journey and a published stage.' },
    { title: 'Step 4 — Download and Share QR', status: qr ? 'Ready now' : 'Waiting', detail: qr ? 'Download the PNG below and copy the invitation link. Share the access code separately.' : 'The generated QR and private link are shown immediately after creation.' },
    { title: 'Step 5 — Recipient Scans QR', status: invitationScanCount ? `${invitationScanCount} scan(s)` : 'Waiting', detail: invitationScanCount ? 'Scan event(s) have been recorded.' : 'A scan is recorded when the recipient opens the invitation.' }
  ]
  const unavailableSectionMessage = data
    ? 'Create a journey from Overview to unlock this section.'
    : message ? 'The dashboard could not load this section. Check the message above and retry.' : 'Your admin workspace is loading.'
  return <div className="admin-dashboard" data-admin-focus={focusedSection}>
    {focusedRoute && focusedSection !== 'overview' && <header className="admin-section-route-heading">
      <span className="eyebrow">YOUR PRIVATE CREATOR STUDIO</span>
      <h1>{focusedRoute.label}</h1>
      <p>{focusedRoute.description}</p>
    </header>}
    <div className="page-heading" id="overview"><div><span className="eyebrow">YOUR PRIVATE CREATOR STUDIO</span><h1>Good evening, {getSession()?.name?.split(' ')[0] || 'Creator'}.</h1></div><div className="heading-actions">
      {data?.journeys?.length > 1 && <label className="journey-selector">Journey<select aria-label="Select journey" value={selectedJourneyId || data.journey?._id || ''} onChange={event => { setSelectedJourneyId(event.target.value); navigate('/admin') }}>{data.journeys.map((journey: any) => <option key={journey._id} value={journey._id}>{journey.title} · {journey.status}</option>)}</select></label>}
      {data?.journey && <button className="small-button" onClick={() => setJourneyStatus(data.journey.status === 'active' ? 'paused' : 'active')}>{data.journey.status === 'active' ? 'Pause journey' : 'Activate journey'}</button>}
      {data?.journey && <button className="gold-button" disabled={data.journey.status !== 'active'} onClick={openQRForm}>{currentInvitations.length ? 'Create another QR invitation' : 'Create QR invitation'}</button>}
      <button className={data?.journey ? 'small-button' : 'gold-button'} onClick={() => setDialog('journey')}>{data?.journey ? 'Create another journey' : 'Create journey'}</button>
    </div></div>
    {message && <div className="notice" role="status">{message}<button onClick={() => setMessage('')} aria-label="Dismiss">×</button></div>}
    {data && !data.configuration?.cloudinaryConfigured && <div className="notice" role="status">Cloudinary is not configured. Media upload and playback are unavailable until private Cloudinary credentials are added to the server environment.</div>}
    {data?.journey && selectedDelivery && <section className={`delivery-state-banner ${selectedDelivery.published && selectedDelivery.hasQr && selectedDelivery.verifiedRecipientCount ? 'delivered' : ''}`} aria-live="polite">
      <div><b>Current delivery state</b><p>{!selectedDelivery.published ? selectedDelivery.status === 'paused' ? 'This journey is paused. Activate it before Arisha can enter.' : 'This journey is DRAFT. It will not appear to Arisha until published.' : !selectedDelivery.hasQr ? 'Published, but there is no active QR invitation yet.' : !selectedDelivery.verifiedRecipientCount ? 'QR is ready. Waiting for the recipient to scan and verify.' : `Fully delivered. ${selectedDelivery.verifiedRecipientCount} recipient account(s) verified; ${selectedDelivery.completedChapterCount} chapter(s) completed.`}</p></div>
      {!selectedDelivery.published ? <button className="small-button" onClick={() => void setJourneyStatus('active')}>{selectedDelivery.status === 'paused' ? 'Activate Now' : 'Publish Now'}</button> : !selectedDelivery.hasQr ? <Link className="small-button" to={`/admin/qr?journeyId=${encodeURIComponent(selectedId)}`}>Generate QR</Link> : <Link className="small-button" to={`/admin/delivery`}>View Delivery Status</Link>}
    </section>}
    {previewStage && <StagePreview stage={previewStage} onClose={() => setPreviewStage(null)} />}
    {(dialog === 'stage' || dialog === 'editStage') && data?.journey && <StageStudio
      initialStage={dialog === 'editStage' ? editingStage : null}
      onClose={() => { setDialog(null); setEditingStage(null) }}
      onSave={persistStage}
      onUpload={uploadStageAsset}
      onGenerateChapterQR={stageId => {
        setDialog(null)
        setEditingStage(null)
        navigate(`/admin/qr?journeyId=${encodeURIComponent(data.journey._id)}&chapterId=${encodeURIComponent(stageId)}`)
      }}
      uploadProgress={adminUploadProgress}
    />}
    {(dialog === 'journey' || dialog === 'editJourney') && <div className="dialog-backdrop"><form className="dialog-card editor-card" onSubmit={dialog === 'journey' ? createJourney : saveJourneySettings}>
      <button type="button" className="dialog-close" onClick={() => { setDialog(null); setEditingStage(null) }} aria-label="Close">×</button>
      <span className="eyebrow">{dialog === 'journey' ? 'BEGIN A NEW STORY' : 'JOURNEY SETTINGS'}</span><h2>{dialog === 'journey' ? 'Create your journey' : 'Edit journey details'}</h2>
      <label>Journey title<input name="title" defaultValue={dialog === 'editJourney' ? data?.journey?.title : ''} required placeholder="Our Beautiful Secret Journey" /></label>
      <label>Recipient name<input name="recipientName" defaultValue={data?.journey?.recipientName || ''} required placeholder="Recipient name" /></label>
      <label>Recipient email<input name="recipientEmail" defaultValue={data?.journey?.recipientEmail || ''} type="email" placeholder="Optional email" /></label>
      {dialog === 'editJourney' && <label>Minimum family participants<input name="minimumParticipants" type="number" min="1" defaultValue={data?.journey?.settings?.minimumParticipants || 4} /></label>}
      <button className="gold-button full" type="submit">{dialog === 'journey' ? 'Create journey' : 'Save journey details'}</button>
    </form></div>}
    {qrFormOpen && <div className="dialog-backdrop"><form className="dialog-card editor-card qr-create-card" onSubmit={createQR} aria-labelledby="qr-create-heading"><button type="button" className="dialog-close" onClick={closeQRForm} aria-label="Close">×</button><span className="eyebrow">PRIVATE ACCESS</span><h2 id="qr-create-heading">Create QR invitation</h2><p className="film-note">A private code is generated in this browser. The server stores only its verification hash; share the code separately from the QR.</p><label>Invitation label<input value={qrLabel} onChange={event => setQrLabel(event.target.value)} maxLength={100} required /></label><label>Name shown on the card<input value={qrRecipientName} onChange={event => setQrRecipientName(event.target.value)} maxLength={80} required /></label><label>Card heading<input value={qrHeadline} onChange={event => setQrHeadline(event.target.value)} maxLength={100} required /></label><label>Card message<input value={qrMessage} onChange={event => setQrMessage(event.target.value)} maxLength={140} /></label><label>Date printed on the card<input value={qrPrintedDate} onChange={event => setQrPrintedDate(event.target.value)} maxLength={40} /></label><div className="private-code-panel"><span>Strong private access code</span><strong>{showVerificationCode ? verificationCode : '••••••••••••••••'}</strong><div className="qr-actions"><button type="button" onClick={() => setShowVerificationCode(value => !value)}>{showVerificationCode ? 'Hide code' : 'Reveal code'}</button><button type="button" onClick={copyPrivateAccessCode} disabled={!verificationCode}>Copy code</button></div><small>Generated using browser cryptography. Closing this form clears it; the server stores only a hash.</small></div><button className="small-button qr-code-generate" type="button" onClick={regeneratePrivateCode}>Generate a new strong code</button><label>Expiry date and time (optional)<input type="datetime-local" value={qrExpiry} onChange={event => setQrExpiry(event.target.value)} /></label>{qrError && <p className="error" role="alert">{qrError}</p>}<button className="gold-button full" type="submit" disabled={creatingQR || verificationCode.length < 10}>{creatingQR ? 'Creating invitation…' : 'Generate QR and save invitation'}</button></form></div>}
    {qr && <div className="qr-modal qr-dialog" role="dialog" aria-label="QR invitation"><button className="qr-close" onClick={closeQR} aria-label="Close">×</button><img className="qr-card-preview" src={qr.cardSvg} alt={`Floral invitation card for ${qrRecipientName}`} /><b>{qr.label || 'Private invitation'} · Ready to Scan</b><small>{qr.expiresAt ? `Expires ${new Date(qr.expiresAt).toLocaleString()}` : 'No expiry'}</small><a href={`${qr.recipientUrl}?preview=1`} target="_blank" rel="noreferrer">Open live recipient link (read-only preview; no scan/claim)</a><div className="private-code-panel"><span>Private access code</span><strong>{showVerificationCode ? verificationCode : '••••••••••••••••'}</strong><div className="qr-actions"><button onClick={() => setShowVerificationCode(value => !value)}>{showVerificationCode ? 'Hide code' : 'Reveal code'}</button><button onClick={copyPrivateAccessCode}>Copy code</button></div><small>This code is held only in this admin page; closing it clears the code. The backend stores only a hash.</small></div><div className="qr-actions"><button onClick={downloadInvitationCard}>Download invitation card PNG</button><a href={qr.cardSvg} download="arisha-new-year-secret-invitation.svg">Card SVG</a><a href={qr.png} download="secret-journey-qr.png">QR PNG</a><a href={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr.svg)}`} download="secret-journey-qr.svg">QR SVG</a><button onClick={copyInvitationLink}>Copy link</button></div><small>Send the card/QR and private code in separate messages.</small></div>}
    <section className="stats-grid">{[
      ['Total journeys', stats.totalJourneys, 'Created by this admin'], ['Total chapters', stats.totalStages, 'Across your journeys'],
      ['Recipients', stats.totalRecipients, 'Verified accounts'], ['QR scans', stats.qrScans, 'Recorded invitation scans'],
      ['Active invitations', stats.activeInvitations, 'Ready to scan'], ['Pending approvals', stats.pendingApprovals, 'Needs your review'],
      ['Approved submissions', stats.approvedSubmissions, 'Ready for the gallery'], ['Rejected submissions', stats.rejectedSubmissions, 'Resubmissions retained'],
      ['Completed chapters', stats.completedStages, `${stats.progress}% overall completion`], ['Family participants', stats.participants, 'Registered participants'],
      ['Photos', stats.photos, 'Stored privately'], ['Videos', stats.videos, 'Stored privately']
    ].map(([title, value, note]) => <article className="stat-card" key={String(title)}><span>{title}</span><strong>{value}</strong><small>{note}</small></article>)}</section>
    {data?.journey && <section className="panel admin-lower-panel welcome-admin-panel"><div className="panel-heading"><div><span>THE FIRST HELLO</span><h2>Welcome video</h2></div></div>{data.journey.settings?.welcomeVideoUrl && <video src={data.journey.settings.welcomeVideoUrl} controls playsInline /> }<p className="film-note">Upload a private welcome video. This media is visible only to the invited recipient.</p><label className="small-button welcome-upload"><Upload size={15} />{adminUploadProgress === null ? data.journey.settings?.welcomeVideoUrl ? 'Replace welcome video' : 'Upload welcome video' : `Uploading ${adminUploadProgress}%`}<input type="file" accept="video/mp4,video/quicktime,video/webm" onChange={uploadWelcomeVideo} disabled={adminUploadProgress !== null} /></label></section>}
    <section className="admin-grid">
      <article className="panel" id="journeys"><div className="panel-heading"><div><span>STORY CHAPTERS · {data?.journey?.status || 'NO JOURNEY'}</span><h2>{data?.journey?.title || 'Surprise stages'}</h2><small>Drag chapters to reorder, or use the arrow controls.</small></div>{data?.journey && <div className="stage-manager-actions"><Link className="small-button" to={`/admin/preview?journeyId=${encodeURIComponent(data.journey._id)}`}>Preview as Recipient</Link><button className="small-button" onClick={() => setDialog('stage')}>+ Add stage</button></div>}</div>
        <div className="letters-quiz-shortcut" id="letters-quizzes"><div><h3>Letters &amp; quizzes</h3><p>Open a chapter editor to create its private letter and quiz.</p></div>{data?.stages?.[0] && <button className="small-button" onClick={() => openStageEditor(data.stages[0])}>Edit first chapter</button>}</div>
        {(data?.stages || []).map((stage: Stage, index: number) => <div
          className={`stage-row ${draggedStageId === stage._id ? 'dragging' : ''}`}
          id={`notification-target-${stage._id}`}
          key={stage._id}
          draggable
          onDragStart={() => setDraggedStageId(stage._id)}
          onDragOver={event => event.preventDefault()}
          onDrop={event => { event.preventDefault(); if (draggedStageId) void dropStage(draggedStageId, stage._id); setDraggedStageId(null) }}
          onDragEnd={() => setDraggedStageId(null)}
        >
          <b>{String(stage.number).padStart(2, '0')}</b><span><strong>{stage.title}</strong><small>{stage.type || 'mixed'}{stage.subtitle ? ` · ${stage.subtitle}` : ''}</small></span><em className={stage.status === 'active' ? 'status active' : 'status'}>{stage.status}</em>
          <div className="stage-row-actions">
            <button className="tiny-button" disabled={index === 0} onClick={() => moveStage(stage._id, -1)} aria-label="Move chapter up">↑</button>
            <button className="tiny-button" disabled={index === data.stages.length - 1} onClick={() => moveStage(stage._id, 1)} aria-label="Move chapter down">↓</button>
            {stage.status !== 'completed' && <button className="small-button" onClick={() => updateStageStatus(stage, stage.status === 'active' ? 'locked' : 'active')}>{stage.status === 'active' ? 'Lock' : 'Publish'}</button>}
            {stage.status !== 'completed' && <button className="small-button" onClick={() => updateStageStatus(stage, 'draft')}>Draft</button>}
            <button className="small-button" onClick={() => duplicateStage(stage)}>Duplicate</button>
            <button className="small-button" onClick={() => openStagePreview(stage)}>Preview</button>
            <button className="small-button" onClick={() => openStageEditor(stage)}>Edit</button>
            <button className="tiny-button reject-button" onClick={() => deleteStage(stage)} aria-label="Delete chapter">×</button>
          </div>
        </div>)}
        {data && !data.journey && <p className="empty-state">Create a journey to start adding private chapters.</p>}
      </article>
      <article className="panel" id="submissions"><div className="panel-heading"><div><span>WAITING ROOM</span><h2>Submission review</h2></div></div>
        {currentSubmissions.length ? currentSubmissions.map((submission: any) => <div className="review-card" id={`notification-target-${submission._id}`} key={submission._id}><b>{submission.stage?.title || 'Chapter submission'}</b><small>{submission.recipient?.name} · {new Date(submission.createdAt).toLocaleString()} · {submission.status}</small><div className="review-media">{submission.media?.map((asset: MediaAsset) => asset.resourceType === 'video' ? <video key={asset._id} src={asset.secureUrl} controls playsInline /> : <img key={asset._id} src={asset.secureUrl} alt={asset.title || 'Submission'} />)}</div>{submission.history?.length > 1 && <div className="review-history">{submission.history.map((entry: any, index: number) => <small key={`${entry.status}-${index}`}>{entry.status}{entry.reason ? `: ${entry.reason}` : ''}</small>)}</div>}{['submitted', 'pending_review'].includes(submission.status) && <div className="review-actions"><button className="small-button" onClick={() => reviewSubmission(submission._id, 'approved')}>Approve</button><button className="small-button reject-button" onClick={() => reviewSubmission(submission._id, 'rejected')}>Request resubmission</button></div>}</div>) : <p className="empty-state">No submissions received yet.</p>}
      </article>
    </section>
    {data?.journey && <section className="panel admin-lower-panel" id="recipients"><div className="panel-heading"><div><span>VERIFIED ACCESS</span><h2>Recipients</h2></div></div>{currentRecipients.length ? currentRecipients.map(recipient => <div className="review-inline" id={`notification-target-${recipient._id}`} key={recipient._id}><span><b>{recipient.name}</b><small>{recipient.email} · {recipient.journey?.title} · verified {new Date(recipient.verifiedAt).toLocaleDateString()}</small></span><small>{recipient.isActive ? 'Active' : 'Disabled'}</small></div>) : <p className="empty-state">Recipients will appear after verifying an invitation.</p>}</section>}
    {data?.journey && <section className="panel admin-lower-panel" id="participants"><div className="panel-heading"><div><span>CONSENTED FAMILY MEMORIES</span><h2>Participant approvals</h2></div></div>{currentParticipants.length ? currentParticipants.map((participant: any) => <div className="review-card" id={`notification-target-${participant._id}`} key={participant._id}><b>{participant.nickname || participant.name}</b><small>{participant.stage?.title} · {participant.status} · {new Date(participant.createdAt).toLocaleString()}</small><div className="review-media">{participant.mediaAssets?.map((asset: MediaAsset) => asset.resourceType === 'video' ? <video key={asset._id} src={asset.secureUrl} controls playsInline /> : <img key={asset._id} src={asset.secureUrl} alt={asset.title || participant.name} />)}</div>{participant.status === 'pending' && <div className="review-actions"><button className="small-button" onClick={() => reviewParticipant(participant._id, 'approved')}>Approve</button><button className="small-button reject-button" onClick={() => reviewParticipant(participant._id, 'rejected')}>Reject</button></div>}{participant.history?.map((entry: any, index: number) => <small key={`${entry.status}-${index}`} className="review-history-item">{entry.status}{entry.reason ? `: ${entry.reason}` : ''}</small>)}</div>) : <p className="empty-state">Consented family memories will appear here for review.</p>}</section>}
    {currentQuizAttempts.length > 0 && <section className="panel admin-lower-panel" id="notification-quiz-reviews"><div className="panel-heading"><div><span>MANUAL REVIEW</span><h2>Short-answer quiz responses</h2></div></div>{currentQuizAttempts.map((attempt: any) => <div className="review-inline" id={`notification-target-${attempt._id}`} key={attempt._id}><span><b>{attempt.stage?.title} · {attempt.recipient?.name}</b><small>{attempt.answers.map((answer: any) => String(answer.answer)).join(' · ')} · {attempt.reviewStatus}</small></span>{attempt.reviewStatus === 'pending' && <><button className="small-button" onClick={() => reviewQuiz(attempt._id, 'approved')}>Approve</button><button className="small-button reject-button" onClick={() => reviewQuiz(attempt._id, 'rejected')}>Request retry</button></>}</div>)}</section>}
    {data?.journey && <section className="panel admin-lower-panel" id="qr"><div className="panel-heading"><div><span>PRIVATE ACCESS</span><h2>QR &amp; Invitations</h2></div><Link className="small-button" to={`/admin/qr?journeyId=${encodeURIComponent(data.journey._id)}`}>Open QR Manager</Link></div><p className="film-note">Manage journey and chapter QRs, scan limits, recipient verification and cancellation from the dedicated invitation workspace.</p><div className="qr-workflow" aria-label="Journey invitation workflow">{qrWorkflowSteps.map(step => <article className="qr-workflow-step" key={step.title}><b>{step.title}</b><strong>{step.status}</strong><small>{step.detail}</small></article>)}</div>{currentInvitations.length ? currentInvitations.map((invitation: any) => <div className="review-card qr-history-card" id={`notification-target-${invitation._id}`} key={invitation._id}><b>{invitation.label || invitation.journey?.title || 'Journey invitation'}</b><small>Status: {invitation.status === 'cancelled' || invitation.revokedAt ? 'Cancelled' : invitation.status === 'used' || invitation.usedAt ? 'Already Scanned' : invitation.status === 'expired' || invitation.expiresAt && new Date(invitation.expiresAt) <= new Date() ? 'Expired' : 'Ready to Scan'} · {invitation.scans?.length || 0} scan(s) · {invitation.expiresAt ? `expires ${new Date(invitation.expiresAt).toLocaleString()}` : 'no expiry'}</small>{invitation.scans?.map((scan: any, index: number) => <small key={`${scan.at}-${index}`}>Scan {new Date(scan.at).toLocaleString()} · {scan.device}</small>)}{!invitation.revokedAt && !invitation.usedAt && <button className="small-button reject-button" onClick={() => cancelInvitation(invitation._id)}>Cancel Invitation</button>}</div>) : <p className="empty-state">No QR invitations for this journey yet. Open the QR Manager to create a journey or chapter invitation.</p>}</section>}
    {data?.journey && <section className="panel admin-lower-panel" id="media-gallery"><div className="panel-heading"><div><span>PRIVATE ASSETS</span><h2>Media gallery</h2></div></div>
      <div className="gallery-tools"><label className="gallery-search"><Search size={16} /><input value={adminMediaQuery} onChange={event => setAdminMediaQuery(event.target.value)} placeholder="Search title, chapter, purpose..." aria-label="Search admin media" /></label><label className="gallery-select"><span className="sr-only">Filter assets</span><select value={adminMediaFilter} onChange={event => setAdminMediaFilter(event.target.value)}><option value="all">All statuses and types</option><option value="image">Images</option><option value="video">Videos</option><option value="approved">Approved</option><option value="pending">Pending</option><option value="rejected">Rejected</option></select></label></div>
      {currentMedia.length ? filteredAdminMedia.length ? <div className="gallery-grid">{filteredAdminMedia.map(asset => <article className="gallery-item" key={asset._id}>{asset.resourceType === 'video' ? <video src={asset.secureUrl} controls playsInline /> : <img src={asset.secureUrl} alt={asset.title || 'Journey media'} loading="lazy" />}<b>{asset.title || asset.resourceType}</b><small>{asset.stage?.title || 'Welcome media'} · {asset.approvalStatus}</small>{asset.approvalStatus === 'approved' && <a className="download-link" href={`${apiBaseUrl}/admin/media/${asset._id}/download`}>Download private copy</a>}{asset.approvalStatus === 'approved' && asset.purpose !== 'final-film' && <button className="text-button download-permission" onClick={() => updateDownloadPermission(asset, !asset.downloadAllowed)}>{asset.downloadAllowed ? 'Disable recipient downloads' : 'Allow recipient downloads'}</button>}</article>)}</div> : <p className="empty-state">No media matches those filters.</p> : <p className="empty-state">Media will appear here after Cloudinary is configured and files are uploaded.</p>}</section>}
    {data?.journey && <section className="panel admin-lower-panel final-studio" id="final-film">
      <div className="panel-heading"><div><span>FINAL MEMORY STUDIO</span><h2>Our Beautiful Secret Journey</h2></div>{savedFilm && <button className="small-button" onClick={exportManifest}>Export / share render manifest</button>}</div>
      <p className="film-note">Build the timeline from approved memories, export it for local FFmpeg rendering, then upload and publish the finished MP4. Rendering never runs inside Vercel functions.</p>
      <label className="film-field">Opening title<input value={filmTitle} maxLength={120} onChange={event => setFilmTitle(event.target.value)} /></label>
      <label className="film-field">Opening message<textarea value={filmOpening} maxLength={500} onChange={event => setFilmOpening(event.target.value)} /></label>
      {approvedMedia.length ? <div className="film-select-list">{approvedMedia.map(asset => <div className="film-media-option" key={asset._id}>
        <label><input type="checkbox" checked={filmIds.includes(asset._id)} onChange={event => toggleFilmAsset(asset, event.target.checked)} />
          {asset.resourceType === 'video' ? <Film size={16} /> : <Image size={16} />}<span>{asset.title || asset.resourceType}<small>{asset.stage?.title || 'Journey memory'}</small></span>
        </label>
        <a className="download-link" href={`${apiBaseUrl}/admin/media/${asset._id}/download`}>Download local clip</a>
      </div>)}</div> : <p className="empty-state">Approved media will be available for the film timeline.</p>}
      {filmIds.length > 0 && <div className="film-timeline-editor"><h3>Timeline order and captions</h3>{filmIds.map((id, index) => {
        const asset = approvedMedia.find(item => item._id === id)
        if (!asset) return null
        return <article className="film-clip" key={id}>
          <div className="film-clip-heading"><b>{String(index + 1).padStart(2, '0')} · {asset.title || asset.resourceType}</b><div>
            <button className="small-button" aria-label={`Move clip ${index + 1} up`} disabled={index === 0} onClick={() => moveFilmClip(id, -1)}>↑</button>
            <button className="small-button" aria-label={`Move clip ${index + 1} down`} disabled={index === filmIds.length - 1} onClick={() => moveFilmClip(id, 1)}>↓</button>
          </div></div>
          <label>Caption<input value={filmCaptions[id] || ''} maxLength={240} onChange={event => setFilmCaptions(current => ({ ...current, [id]: event.target.value }))} /></label>
          <div className="film-clip-options"><label>Duration (seconds)<input type="number" min={1} max={120} value={filmDurations[id] || 6} onChange={event => setFilmDurations(current => ({ ...current, [id]: Number(event.target.value) }))} /></label>
            <label>Transition<select value={filmTransitions[id] || 'fade'} onChange={event => setFilmTransitions(current => ({ ...current, [id]: event.target.value }))}><option value="fade">Fade</option><option value="cut">Cut</option></select></label>
          </div>
        </article>
      })}</div>}
      <label className="film-field">Personal closing message<textarea value={filmEnding} maxLength={1000} onChange={event => setFilmEnding(event.target.value)} /></label>
      <div className="film-actions"><button className="gold-button" disabled={!filmIds.length} onClick={saveFilm}>Save timeline draft</button>{savedFilm && <small className="film-status">Status: {savedFilm.publishedAt ? 'Published' : savedFilm.exportStatus}</small>}</div>
      {savedFilm && <div className="rendered-film-upload">
        <label className="small-button"><Upload size={15} />{adminUploadProgress === null ? finalVideoAsset ? 'Replace rendered MP4' : 'Upload rendered MP4' : `Uploading ${adminUploadProgress}%`}<input type="file" accept="video/mp4" onChange={uploadFinalFilm} disabled={adminUploadProgress !== null} /></label>
        {finalVideoAsset && <><video src={finalVideoAsset.secureUrl} controls playsInline preload="metadata" /><small>{finalVideoAsset.title || 'Rendered final film'}{finalVideoAsset.durationSeconds ? ` · ${Math.round(finalVideoAsset.durationSeconds)} seconds` : ''}</small></>}
        <button className="gold-button" disabled={!finalVideoAsset?._id || !data.stages?.length || !data.stages.every((stage: Stage) => stage.status === 'completed')} onClick={publishFinalFilm}>Publish private final reveal</button>
        {!data.stages?.length || !data.stages.every((stage: Stage) => stage.status === 'completed') ? <small className="film-status">Complete every stage before publishing the recipient reveal.</small> : null}
      </div>}
    </section>}
    {data?.journey && <section className="panel admin-lower-panel journey-settings" id="settings">
      <div className="panel-heading"><div><span>SETTINGS</span><h2>Journey details</h2><small>Manage the recipient and participation requirements.</small></div><button className="small-button" onClick={() => setDialog('editJourney')}>Edit journey details</button></div>
      <p className="film-note">{data.journey.title} · Recipient: {data.journey.recipientName || 'Not set'}</p>
    </section>}
    {data?.journey && <AdminHelpRequests conversations={currentHelpConversations} onRefresh={refresh} />}
    {data?.journey && <AdminGiftHunt journeyId={data.journey._id} />}
    {!data?.journey && <>
      <AdminSectionPlaceholder id="qr" title="QR invitations" description={unavailableSectionMessage} />
      <AdminSectionPlaceholder id="recipients" title="Recipients" description={unavailableSectionMessage} />
      <AdminSectionPlaceholder id="participants" title="Family memories" description={unavailableSectionMessage} />
      <AdminSectionPlaceholder id="help-requests" title="Help requests" description={unavailableSectionMessage} />
      <AdminSectionPlaceholder id="media-gallery" title="Media gallery" description={unavailableSectionMessage} />
      <AdminSectionPlaceholder id="final-film" title="Final memory studio" description={unavailableSectionMessage} />
      <AdminSectionPlaceholder id="gift-map" title="The Secret Gift Map" description="Create a journey first, then prepare its private gift hunt." />
      <AdminSectionPlaceholder id="settings" title="Settings" description={unavailableSectionMessage} />
    </>}
  </div>
}

function AdminHelpRequests({ conversations, onRefresh }: { conversations: any[]; onRefresh: () => Promise<void> }) {
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')

  async function reply(conversationId: string) {
    const message = (drafts[conversationId] || '').trim()
    if (!message) return
    setBusy(conversationId)
    setError('')
    try {
      await api.post(`/admin/help/${conversationId}/messages`, { message })
      setDrafts(current => ({ ...current, [conversationId]: '' }))
      await onRefresh()
    } catch (requestError: any) {
      setError(operationFailure(requestError, 'Help reply', 'Check the conversation and retry; the existing history is preserved.'))
    } finally { setBusy('') }
  }

  async function resolve(conversationId: string) {
    setBusy(conversationId)
    setError('')
    try { await api.post(`/admin/help/${conversationId}/resolve`); await onRefresh() }
    catch (requestError: any) {
      setError(operationFailure(requestError, 'Resolve help request', 'Refresh the conversation status before retrying.'))
    } finally { setBusy('') }
  }

  return <section className="panel admin-lower-panel help-requests-panel" id="help-requests">
    <div className="panel-heading"><div><span>PRIVATE CONVERSATIONS</span><h2>Help requests</h2></div></div>
    {error && <p className="error" role="alert">{error}</p>}
    {conversations.length ? conversations.map(conversation => <article className="help-conversation" id={`notification-target-${conversation._id}`} key={conversation._id}>
      <header><span><b>{conversation.recipient?.name || 'Recipient'}</b><small>{conversation.journey?.title} · {conversation.status}</small></span><small>{new Date(conversation.updatedAt).toLocaleString()}</small></header>
      <div className="help-thread">{conversation.messages.map((message: any) => <div className={`help-message ${message.senderRole}`} id={`notification-message-${message._id}`} key={message._id}>
        <b>{message.senderRole === 'admin' ? 'You' : message.senderName}</b>
        {message.stage && <small>Chapter {String(message.stage.number).padStart(2, '0')} · {message.stage.title}</small>}
        <p>{message.body}</p>
        {message.attachment?.secureUrl && <a href={message.attachment.secureUrl} target="_blank" rel="noreferrer"><img src={message.attachment.secureUrl} alt="Private recipient help attachment" /></a>}
        <time>{new Date(message.createdAt).toLocaleString()}</time>
      </div>)}</div>
      <label>Reply to {conversation.recipient?.name || 'recipient'}<textarea value={drafts[conversation._id] || ''} maxLength={2000} onChange={event => setDrafts(current => ({ ...current, [conversation._id]: event.target.value }))} /></label>
      <div className="help-actions"><button className="small-button" disabled={busy === conversation._id || !(drafts[conversation._id] || '').trim()} onClick={() => void reply(conversation._id)}>{busy === conversation._id ? 'Sending…' : 'Send private reply'}</button>{conversation.status !== 'resolved' && <button className="small-button" disabled={busy === conversation._id} onClick={() => void resolve(conversation._id)}>Mark resolved</button>}</div>
    </article>) : <p className="empty-state">Private recipient help messages will appear here.</p>}
  </section>
}

function AdminNotifications() {
  const navigate = useNavigate()
  const [notifications, setNotifications] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState<'all' | 'unread'>('all')
  const [busyId, setBusyId] = useState('')

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const { data } = await api.get('/notifications')
      setNotifications(data.notifications || [])
      setError('')
    } catch (requestError: any) {
      setError(requestError.response?.data?.message || 'Could not load notifications.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  async function openNotification(notification: any) {
    setBusyId(notification._id)
    if (!notification.read) {
      try {
        await api.post(`/notifications/${notification._id}/read`)
        setNotifications(current => current.map(item => item._id === notification._id ? { ...item, read: true } : item))
      } catch (requestError: any) {
        setError(requestError.response?.data?.message || 'Could not mark this notification as read.')
        setBusyId('')
        return
      }
    }
    navigate(notificationHref(notification, 'admin'))
    setBusyId('')
  }

  const visibleNotifications = filter === 'unread'
    ? notifications.filter(notification => !notification.read)
    : notifications

  return <main className="qr-page admin-notifications-page">
    <header className="qr-page-heading">
      <div><span className="eyebrow">YOUR PRIVATE CREATOR STUDIO</span><h1>Notifications</h1><p>Updates about invitations, chapters, submissions and recipient messages.</p></div>
      <div className="qr-heading-actions"><button className="qr-secondary-button" type="button" onClick={() => void refresh()}>Refresh</button></div>
    </header>
    {error && <p className="qr-error" role="alert">{error}</p>}
    <section className="notification-page-toolbar" aria-label="Notification filters">
      <p>{notifications.filter(notification => !notification.read).length} unread</p>
      <div role="group" aria-label="Filter notifications">
        <button type="button" className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>All</button>
        <button type="button" className={filter === 'unread' ? 'active' : ''} onClick={() => setFilter('unread')}>Unread</button>
      </div>
    </section>
    {loading && <p className="qr-empty" role="status">Loading notifications…</p>}
    {!loading && visibleNotifications.length > 0 && <section className="notification-page-list" aria-label="Notifications">
      {visibleNotifications.map((notification, index) => <button
        className={`notification-item notification-page-item ${notification.read ? '' : 'unread'}`}
        key={notification._id || `${notification.createdAt}-${index}`}
        disabled={busyId === notification._id}
        onClick={() => void openNotification(notification)}
      >
        <b>{notification.title}</b>
        <span>{notification.message}</span>
        <small>{notification.createdAt ? new Date(notification.createdAt).toLocaleString() : 'Recently'}</small>
        {!notification.read && <em>Unread</em>}
      </button>)}
    </section>}
    {!loading && visibleNotifications.length === 0 && <p className="qr-empty">{filter === 'unread' ? 'You are all caught up.' : 'No notifications yet.'}</p>}
  </main>
}

function StagePreview({ stage, onClose }: { stage: Stage; onClose: () => void }) {
  const stageType = stage.type || 'mixed'
  const blocks = (stage.experience?.blocks || []).filter(block => block.enabled)
  const hasBlocks = Boolean(stage.experience?.blocks?.length)
  const hasLetter = Boolean(stage.letter?.heading || stage.letter?.paragraphs?.length)
  const showLetter = hasLetter && (stageType === 'story' || stageType === 'mixed' && (!hasBlocks || blocks.some(block => block.type === 'letter')) || stage.completionRules?.requireLetterRead)
  const showQuiz = Boolean(stage.quiz?.questions?.length) && (stageType === 'quiz' || stageType === 'mixed' && (!hasBlocks || blocks.some(block => block.type === 'quiz')) || !hasBlocks && stageType === 'story' || stage.completionRules?.requireQuizPassed)
  const showMemory = stageType === 'memory' || stageType === 'mixed' && (!hasBlocks || blocks.some(block => block.type === 'memory')) || Boolean(stage.requiredUploads || stage.participantRequirement || stage.completionRules?.requiredUploads || stage.completionRules?.minimumApprovedParticipants)
  const interactiveBlocks = blocks.filter(block => !['letter', 'quiz', 'memory'].includes(block.type))
  return <div className="dialog-backdrop stage-backdrop" role="dialog" aria-modal="true" aria-label={`${stage.title} preview`}>
    <section className={`stage-dialog preview-dialog experience-stage experience-${stageType} theme-${stage.experience?.theme || 'midnight'}`} style={{ '--stage-accent': stage.experience?.accentColor || '#d5a74e' } as CSSProperties}>
      <button className="dialog-close" onClick={onClose} aria-label="Close preview">×</button>
      <span className="eyebrow">RECIPIENT PREVIEW · CHAPTER {String(stage.number).padStart(2, '0')}</span>
      <h2>{stage.title}</h2>
      <span className="experience-type-label">{stageType === 'story' ? 'A STORY TO OPEN' : stageType === 'quiz' ? 'A CHALLENGE TO SOLVE' : stageType === 'memory' ? 'A MEMORY TO GATHER' : 'A CHAPTER OF SURPRISES'}</span>
      {stage.subtitle && <p className="stage-subtitle">{stage.subtitle}</p>}
      {stage.description && <p className="stage-intro">{stage.description}</p>}
      {stage.experience?.openingText && <p className="experience-opening">{stage.experience.openingText}</p>}
      {stage.instructions && <section className="stage-instructions"><b>Recipient instructions</b><p>{stage.instructions}</p></section>}
      {stage.coverImageUrl && <img className="preview-image" src={stage.coverImageUrl} alt="Chapter cover" />}
      {stage.flyerUrl && <img className="preview-image" src={stage.flyerUrl} alt="Chapter flyer" />}
      {stage.instructionVideoUrl && <video className="preview-image" src={stage.instructionVideoUrl} controls playsInline />}
      {showLetter && <section className="letter-card"><h3>{stage.letter?.heading || 'A letter for you'}</h3>{stage.letter?.greeting && <p>{stage.letter.greeting}</p>}{stage.letter?.paragraphs?.map((paragraph, index) => <p key={index}>{paragraph}</p>)}{stage.letter?.highlights?.map((highlight, index) => <p className="letter-highlight" key={index}>{highlight}</p>)}{stage.letter?.signature && <p>{stage.letter.signature}</p>}</section>}
      {showQuiz && <section className="quiz-area"><h3>{stageType === 'quiz' ? 'Your chapter challenge' : 'Chapter quiz'}</h3>{stage.quiz?.questions?.map((question: any, index: number) => <p key={question.id || index}>{index + 1}. {question.prompt}</p>)}</section>}
      {showMemory && <section className="memory-instructions"><span>MEMORY COLLECTION</span><p>{stage.memory?.recipientInstructions || 'Share a photo or video to add a memory to this chapter.'}</p>{stage.memory?.categories?.map(category => <small className="memory-category" key={category.name}>{category.name}</small>)}</section>}
      {interactiveBlocks.length > 0 && <section className="experience-moments">{interactiveBlocks.map(block => <article className="experience-moment" key={block.id}><span>{block.type.replace(/_/g, ' ')}</span><h3>{block.title || 'A little surprise'}</h3><p>{block.body}</p></article>)}</section>}
      {stage.completionMessage && <section className="completed-note"><b>Completion message</b><p>{stage.completionMessage}</p></section>}
      <p className="preview-requirements">{stage.completionRules?.requiredUploads ?? stage.requiredUploads ?? 0} recipient uploads · {stage.completionRules?.minimumApprovedParticipants ?? stage.participantRequirement ?? 0} approved family participants · {stage.completionRules?.requireCreatorApproval === false ? 'Automatic completion' : 'Creator review required'}</p>
      <small>This is a read-only content preview; recipient progress, consent, and quiz submissions are not simulated here.</small>
    </section>
  </div>
}

function RecipientLetterPage() {
  const { stageId } = useParams()
  const [detail, setDetail] = useState<any>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [opened, setOpened] = useState(false)
  const [scrollProgress, setScrollProgress] = useState(0)
  const [secondsSpent, setSecondsSpent] = useState(0)
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const scrollProgressRef = useRef(0)
  const requestInFlightRef = useRef(false)

  useEffect(() => {
    let active = true
    api.get(`/recipient/stages/${stageId}`)
      .then(({ data }) => {
        if (!active) return
        setDetail(data)
        setConfirmed(Boolean(data.letterProgress?.markedRead))
        setError('')
      })
      .catch((err: any) => {
        if (active) setError(err.response?.data?.message || 'Could not load this chapter')
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [stageId])

  const saveProgress = useCallback(async (markedRead = false) => {
    if (!stageId || requestInFlightRef.current) return null
    requestInFlightRef.current = true
    try {
      const { data } = await api.post(`/recipient/letters/${stageId}/progress`, {
        scrollProgress: scrollProgressRef.current,
        markedRead
      })
      setSecondsSpent(data.secondsSpent || 0)
      setConfirmed(Boolean(data.markedRead))
      setError('')
      return data
    } catch (err: any) {
      setError(err.response?.data?.message || 'Could not save your letter progress')
      return null
    } finally {
      requestInFlightRef.current = false
    }
  }, [stageId])

  useEffect(() => {
    if (!opened || confirmed) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void saveProgress()
    }, 5000)
    return () => window.clearInterval(timer)
  }, [opened, confirmed, saveProgress])

  function recordScroll() {
    const element = scrollRef.current
    if (!element) return
    const range = element.scrollHeight - element.clientHeight
    const progress = range <= 0 ? 100 : Math.min(100, Math.round(element.scrollTop / range * 100))
    scrollProgressRef.current = progress
    setScrollProgress(progress)
  }

  async function beginReading() {
    setBusy(true)
    const progress = await saveProgress()
    if (progress) {
      setOpened(true)
      window.requestAnimationFrame(recordScroll)
    }
    setBusy(false)
  }

  async function confirmRead() {
    setBusy(true)
    const progress = await saveProgress(true)
    if (progress && !progress.markedRead) setError('Keep reading until the time and scroll requirements are met, then confirm again.')
    setBusy(false)
  }

  const stage: Stage | undefined = detail?.stage
  const letter = stage?.letter
  const requiredSeconds = letter?.requiredReadingSeconds || 20

  return <main className="letter-reader-page">
    <Link className="final-reveal-back" to="/recipient"><ArrowRight size={16} /> Back to your journey</Link>
    {loading && <p className="empty-state">Opening your letter…</p>}
    {error && <div className="notice" role="alert">{error}</div>}
    {stage && <article className="secret-letter-reader">
      <span className="eyebrow">CHAPTER {String(stage.number).padStart(2, '0')} · A PRIVATE LETTER</span>
      <h1>{stage.title}</h1>
      {stage.subtitle && <p className="stage-subtitle">{stage.subtitle}</p>}
      {stage.flyerUrl && <img className="letter-reader-image" src={stage.flyerUrl} alt="Your chapter letter" />}
      {letter?.imageUrl && <img className="letter-reader-image" src={letter.imageUrl} alt="Illustration for your letter" />}
      {!letter?.heading && !letter?.paragraphs?.length && <p className="empty-state">A letter has not been added to this chapter yet.</p>}
      {!opened && letter && <button className="gold-button" disabled={busy} onClick={beginReading}>Read Your Secret Letter</button>}
      {opened && letter && <>
        <div className="letter-reader-scroll" ref={scrollRef} onScroll={recordScroll}>
          <h2>{letter.heading || 'A letter for you'}</h2>
          {(letter.paragraphs || []).map((paragraph: string, index: number) => <p key={index}>{paragraph}</p>)}
        </div>
        <p className="film-note">Progress records that the letter was opened and that you confirmed completion; it cannot prove that someone actually read it.</p>
        <p className="letter-reader-progress">{Math.min(100, Math.round(secondsSpent / requiredSeconds * 100))}% reading time · {scrollProgress}% scroll</p>
        {!confirmed && <button className="gold-button" disabled={busy || secondsSpent < requiredSeconds || scrollProgress < 90} onClick={confirmRead}>I’ve finished reading</button>}
      </>}
      {confirmed && <Link className="gold-button" to="/recipient">Continue Your Journey <ArrowRight size={17} /></Link>}
    </article>}
  </main>
}

function RecipientPreview() {
  const [data, setData] = useState<any>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [selectedStageId, setSelectedStageId] = useState('')
  const [showPublishedOnly, setShowPublishedOnly] = useState(false)
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop')

  useEffect(() => {
    let active = true
    async function loadPreview() {
      try {
        const params = new URLSearchParams(window.location.search)
        let journeyId = params.get('journeyId')
        if (!journeyId) {
          const dashboard = await api.get('/admin/dashboard')
          journeyId = dashboard.data.journey?._id || null
        }
        if (!journeyId) {
          setError('Create or select a journey before opening its recipient preview.')
          return
        }
        const { data: preview } = await api.get(`/admin/journey/${encodeURIComponent(journeyId)}/preview`)
        if (!active) return
        setData(preview)
        const requestedStageId = params.get('stageId')
        setSelectedStageId(
          preview.stages.some((stage: Stage) => stage._id === requestedStageId)
            ? requestedStageId
            : preview.stages.find((stage: Stage) => stage.status === 'active')?._id || preview.stages[0]?._id || ''
        )
        setError('')
      } catch (err: any) {
        if (active) setError(err.response?.data?.message || 'Could not load the recipient preview')
      } finally {
        if (active) setLoading(false)
      }
    }
    void loadPreview()
    return () => { active = false }
  }, [])

  const allStages: Stage[] = data?.stages || []
  const visibleStages = showPublishedOnly
    ? allStages.filter(stage => ['active', 'completed'].includes(stage.status))
    : allStages
  const selectedStage = allStages.find(stage => stage._id === selectedStageId)
  const selectedType = selectedStage?.type || 'mixed'
  const selectedBlocks = (selectedStage?.experience?.blocks || []).filter(block => block.enabled)
  const selectedHasBlocks = Boolean(selectedStage?.experience?.blocks?.length)
  const selectedHasLetter = Boolean(selectedStage?.letter?.heading || selectedStage?.letter?.paragraphs?.length)
  const showPreviewLetter = selectedHasLetter && (selectedType === 'story' || selectedType === 'mixed' && (!selectedHasBlocks || selectedBlocks.some(block => block.type === 'letter')) || selectedStage?.completionRules?.requireLetterRead)
  const showPreviewQuiz = Boolean(selectedStage?.quiz?.questions?.length) && (selectedType === 'quiz' || selectedType === 'mixed' && (!selectedHasBlocks || selectedBlocks.some(block => block.type === 'quiz')) || !selectedHasBlocks && selectedType === 'story' || selectedStage?.completionRules?.requireQuizPassed)
  const showPreviewMemory = selectedType === 'memory' || selectedType === 'mixed' && (!selectedHasBlocks || selectedBlocks.some(block => block.type === 'memory')) || Boolean(selectedStage?.requiredUploads || selectedStage?.participantRequirement || selectedStage?.completionRules?.requiredUploads || selectedStage?.completionRules?.minimumApprovedParticipants)
  const selectedInteractiveBlocks = selectedBlocks.filter(block => !['letter', 'quiz', 'memory'].includes(block.type))

  function previewFullJourney() {
    setShowPublishedOnly(false)
    setSelectedStageId(allStages.find(stage => stage.status === 'active')?._id || allStages[0]?._id || '')
    document.getElementById('recipient-preview-full')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  function viewPublishedJourney() {
    const publishedStages = allStages.filter(stage => ['active', 'completed'].includes(stage.status))
    setShowPublishedOnly(true)
    setSelectedStageId(publishedStages[0]?._id || '')
  }

  async function copyPreviewLink() {
    try {
      await navigator.clipboard.writeText(window.location.href)
      setError('')
    } catch {
      setError('Could not copy the preview link. Copy the address from the browser bar.')
    }
  }

  return <main className="recipient-preview-page">
    <div className="preview-page-heading">
      <div><span className="eyebrow">ADMIN · RECIPIENT EXPERIENCE</span><h1>Surprise Experience</h1></div>
      <Link className="small-button" to="/admin">Back to Admin Dashboard</Link>
    </div>
    <div className="preview-mode-banner" role="status"><b>PREVIEW MODE</b> · This is read-only. It does not record scans, claim invitations, or write recipient progress.</div>
    <div className="preview-toolbar" aria-label="Recipient preview controls">
      <button className="small-button" onClick={previewFullJourney}>Preview Full Journey</button>
      <button className="small-button" onClick={viewPublishedJourney}>View Published Journey</button>
      <label className="preview-chapter-picker">Preview Individual Chapters
        <select value={selectedStageId} onChange={event => setSelectedStageId(event.target.value)} disabled={!visibleStages.length}>
          {visibleStages.map(stage => <option key={stage._id} value={stage._id}>Chapter {String(stage.number).padStart(2, '0')} · {stage.title || 'Locked surprise'}</option>)}
        </select>
      </label>
      <div className="preview-device-controls" aria-label="Preview viewport">
        <button className={viewport === 'desktop' ? 'active' : ''} onClick={() => setViewport('desktop')}>Desktop</button>
        <button className={viewport === 'mobile' ? 'active' : ''} onClick={() => setViewport('mobile')}>Check Recipient View on Mobile</button>
      </div>
      <button className="small-button" onClick={copyPreviewLink}>Copy Preview URL</button>
    </div>
    {error && <div className="notice" role="alert">{error}</div>}
    {loading && <p className="empty-state">Loading saved journey content…</p>}
    {data && <div className={`recipient-preview-frame ${viewport}`} id="recipient-preview-full">
      <div className="recipient-preview-content">
        <header className="recipient-heading">
          <span className="eyebrow">YOUR JOURNEY · PREVIEW</span>
          <h1>Welcome, {data.journey.recipientName}.</h1>
          <p>{data.journey.title}</p>
        </header>
        {data.journey.settings?.welcomeVideoUrl && <section className="welcome-video"><span className="eyebrow">A MESSAGE FOR YOU</span><video src={data.journey.settings.welcomeVideoUrl} controls playsInline /></section>}
        <section className="journey-progress" aria-label="Journey progress preview"><span>Journey progress</span><div><i style={{ width: '0%' }} /></div><b>0%</b></section>
        <section className="preview-stage-grid" aria-label="Journey chapters">
          {visibleStages.map(stage => {
            const locked = !['active', 'completed'].includes(stage.status)
            return <button className={`memory-card ${locked ? 'locked' : stage.status} ${selectedStageId === stage._id ? 'selected' : ''}`} key={stage._id} onClick={() => setSelectedStageId(stage._id)} aria-pressed={selectedStageId === stage._id} disabled={locked}>
              <div className="card-art" style={!locked && stage.coverImageUrl ? { backgroundImage: `linear-gradient(0deg,rgba(0,0,0,.4),rgba(0,0,0,.08)),url("${stage.coverImageUrl}")`, backgroundSize: 'cover', backgroundPosition: 'center' } : undefined}>
                <span>{String(stage.number).padStart(2, '0')}</span>{locked && <LockKeyhole />}
              </div>
              <div className="card-copy"><span>CHAPTER {String(stage.number).padStart(2, '0')} · {locked ? 'LOCKED' : stage.status.toUpperCase()}</span><h2>{locked ? 'A surprise is waiting' : stage.title || 'A surprise is waiting'}</h2><p>{locked ? 'Complete the previous chapter to uncover it.' : stage.subtitle || ''}</p></div>
            </button>
          })}
        </section>
        {!visibleStages.length && <p className="empty-state">There are no published chapters to preview yet.</p>}
        {selectedStage && <section className={`preview-stage-detail experience-${selectedType} theme-${selectedStage.experience?.theme || 'midnight'}`} aria-live="polite" style={{ '--stage-accent': selectedStage.experience?.accentColor || '#d5a74e' } as CSSProperties}>
          <span className="eyebrow">CHAPTER {String(selectedStage.number).padStart(2, '0')} · {['active', 'completed'].includes(selectedStage.status) ? 'PUBLISHED PREVIEW' : 'LOCKED PREVIEW'}</span>
          <h2>{selectedStage.title || 'A surprise is waiting'}</h2>
          {selectedStage.status === 'locked' || selectedStage.status === 'draft'
            ? <p className="locked-preview-note">The next surprise is waiting to be unlocked. Only the backend can make this chapter available to the recipient.</p>
            : null}
          {selectedStage.subtitle && <p className="stage-subtitle">{selectedStage.subtitle}</p>}
          {selectedStage.description && <p className="stage-intro">{selectedStage.description}</p>}
          {selectedStage.experience?.openingText && <p className="experience-opening">{selectedStage.experience.openingText}</p>}
          {selectedStage.instructions && <section className="stage-instructions"><b>Instructions</b><p>{selectedStage.instructions}</p></section>}
          {selectedStage.coverImageUrl && <img className="preview-image" src={selectedStage.coverImageUrl} alt="Chapter cover" />}
          {selectedStage.flyerUrl && <img className="preview-image" src={selectedStage.flyerUrl} alt="Chapter flyer" />}
          {selectedStage.instructionVideoUrl && <video className="preview-image" src={selectedStage.instructionVideoUrl} controls playsInline />}
          {showPreviewLetter && <section className="letter-card"><h3>{selectedStage.letter?.heading || 'A letter for you'}</h3>{selectedStage.letter?.imageUrl && <img className="letter-illustration" src={selectedStage.letter.imageUrl} alt="Letter illustration" />}{selectedStage.letter?.greeting && <p>{selectedStage.letter.greeting}</p>}{selectedStage.letter?.paragraphs?.map((paragraph: string, index: number) => <p key={index}>{paragraph}</p>)}{selectedStage.letter?.highlights?.map((highlight: string, index: number) => <p className="letter-highlight" key={index}>{highlight}</p>)}{selectedStage.letter?.signature && <p>{selectedStage.letter.signature}</p>}</section>}
          {showPreviewQuiz && <section className="quiz-area"><h3>{selectedType === 'quiz' ? 'Your chapter challenge' : 'Chapter quiz'}</h3>{selectedStage.quiz?.questions?.map((question: any, index: number) => <p key={question.id || index}>{index + 1}. {question.prompt}</p>)}</section>}
          {showPreviewMemory && <section className="memory-instructions"><span>MEMORY COLLECTION</span><p>{selectedStage.memory?.recipientInstructions || 'Share a photo or video to add a memory to this chapter.'}</p>{selectedStage.memory?.categories?.map(category => <small className="memory-category" key={category.name}>{category.name}</small>)}</section>}
          {selectedInteractiveBlocks.length > 0 && <section className="experience-moments">{selectedInteractiveBlocks.map(block => <article className="experience-moment" key={block.id}><span>{block.type.replace(/_/g, ' ')}</span><h3>{block.title || 'A little surprise'}</h3><p>{block.body}</p></article>)}</section>}
          {(selectedStage.completionRules?.requiredUploads || selectedStage.requiredUploads || selectedStage.completionRules?.minimumApprovedParticipants || selectedStage.participantRequirement) ? <p className="preview-requirements">{selectedStage.completionRules?.requiredUploads ?? selectedStage.requiredUploads ?? 0} recipient uploads · {selectedStage.completionRules?.minimumApprovedParticipants ?? selectedStage.participantRequirement ?? 0} approved family participants</p> : null}
          {selectedStage.completionMessage && <section className="completed-note"><b>Completion message</b><p>{selectedStage.completionMessage}</p></section>}
        </section>}
        <section className="preview-final-reveal">
          <span className="eyebrow">FINAL REVEAL</span>
          {data.finalReveal?.available && data.finalReveal?.published ? <>
            <h2>{data.finalReveal.title || 'A moment made just for you'}</h2>
            {data.finalReveal.openingMessage && <p>{data.finalReveal.openingMessage}</p>}
            {data.finalReveal.video?.secureUrl && <video src={data.finalReveal.video.secureUrl} controls playsInline />}
            {data.finalReveal.endingMessage && <p>{data.finalReveal.endingMessage}</p>}
          </> : <p>The final surprise remains locked until the backend’s completion conditions are met and the creator publishes it.</p>}
        </section>
      </div>
    </div>}
  </main>
}

function RecipientHelp({ journeyId, stages }: { journeyId: string; stages: Stage[] }) {
  const location = useLocation()
  const [conversation, setConversation] = useState<any>(null)
  const [message, setMessage] = useState('')
  const [stageId, setStageId] = useState<string | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [attachment, setAttachment] = useState<MediaAsset | null>(null)
  const [uploadProgress, setUploadProgress] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const availableStages = stages.filter(stage => ['active', 'completed'].includes(stage.status))
  const selectedStageId = stageId === null
    ? availableStages.find(stage => stage.status === 'active')?._id || availableStages[0]?._id || ''
    : stageId

  useEffect(() => {
    let active = true
    api.get('/recipient/help')
      .then(({ data }) => {
        if (active) { setConversation(data.conversation); setError('') }
      })
      .catch((requestError: any) => {
        if (active) setError(operationFailure(requestError, 'Load help conversation', 'Reload the journey or sign in again before sending another message.'))
      })
    return () => { active = false }
  }, [])
  useEffect(() => {
    if (!conversation) return
    const params = new URLSearchParams(location.search)
    const messageId = params.get('messageId') || ''
    const recordId = params.get('recordId') || ''
    const target = document.getElementById(messageId
      ? `notification-message-${messageId}`
      : recordId ? `notification-target-${recordId}` : '')
    if (!target) {
      if (messageId || recordId) setError('That conversation item is no longer available. Showing the current conversation.')
      return
    }
    target.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' })
    target.classList.add('notification-highlight')
    const timer = window.setTimeout(() => target.classList.remove('notification-highlight'), 2200)
    return () => window.clearTimeout(timer)
  }, [conversation, location.search])

  async function sendMessage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!message.trim()) return
    setBusy(true)
    setError('')
    try {
      let uploadedAttachment = attachment
      if (file && !uploadedAttachment) {
        if (!selectedStageId) throw new Error('Choose an available chapter before attaching an image.')
        if (file.size > 10 * 1024 * 1024) throw new Error('Help attachments must be 10 MB or smaller.')
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Choose a JPG, PNG, or WebP image for the attachment.')
        setUploadProgress(0)
        uploadedAttachment = await uploadToCloudinary(
          file, selectedStageId, journeyId, setUploadProgress, () => {}, 'recipient', 'help-attachment'
        )
        setAttachment(uploadedAttachment)
        setFile(null)
      }
      const { data } = await api.post('/recipient/help', {
        message: message.trim(),
        ...(selectedStageId ? { stageId: selectedStageId } : {}),
        ...(uploadedAttachment?._id ? { attachmentId: uploadedAttachment._id } : {})
      })
      setConversation(data.conversation)
      setMessage('')
      setAttachment(null)
      setFile(null)
    } catch (requestError: any) {
      setError(operationFailure(requestError, 'Send help message', 'Your draft is still here. Check the message and connection before retrying.'))
    } finally { setBusy(false); setUploadProgress(null) }
  }

  return <section className="panel recipient-help-panel" id="help-request">
    <div className="panel-heading"><div><span>PRIVATE SUPPORT</span><h2>I Need a Little Help</h2></div><small>{conversation?.status === 'resolved' ? 'Resolved' : conversation ? 'Conversation open' : 'Private to your creator'}</small></div>
    <p className="film-note">Ask a question about a chapter or tell your creator what went wrong. Only you and your creator can see this conversation.</p>
    {error && <p className="error" role="alert">{error}</p>}
    {conversation?.messages?.length ? <div className="help-thread recipient-help-thread" id={`notification-target-${conversation._id}`}>{conversation.messages.map((item: any) => <article className={`help-message ${item.senderRole}`} id={`notification-message-${item._id}`} key={item._id}>
      <b>{item.senderRole === 'admin' ? 'Your creator' : 'You'}</b>
      {item.stage && <small>Chapter {String(item.stage.number).padStart(2, '0')} · {item.stage.title}</small>}
      <p>{item.body}</p>
      {item.attachment?.secureUrl && <a href={item.attachment.secureUrl} target="_blank" rel="noreferrer"><img src={item.attachment.secureUrl} alt="Your private help attachment" /></a>}
      <time>{new Date(item.createdAt).toLocaleString()}</time>
    </article>)}</div> : <p className="empty-state">If you get stuck, send a private message and your creator can help.</p>}
    <form className="recipient-help-form" onSubmit={sendMessage}>
      <label>Chapter reference<select value={selectedStageId} onChange={event => setStageId(event.target.value)}><option value="">Journey-wide question</option>{availableStages.map(stage => <option value={stage._id} key={stage._id}>Chapter {String(stage.number).padStart(2, '0')} · {stage.title}</option>)}</select></label>
      <label>Your message<textarea value={message} onChange={event => setMessage(event.target.value)} maxLength={2000} required placeholder="Tell your creator what you need help with..." /></label>
      <label className="help-attachment-picker">Optional image attachment<input type="file" accept="image/jpeg,image/png,image/webp" onChange={event => { setFile(event.target.files?.[0] || null); setAttachment(null) }} disabled={busy} /></label>
      {file && <small>{file.name} · upload is private and limited to 10 MB</small>}
      {attachment && <small>Private attachment ready: {attachment.title || 'image'}</small>}
      {uploadProgress !== null && <small>Uploading securely: {uploadProgress}%</small>}
      <button className="gold-button" type="submit" disabled={busy || !message.trim()}>{busy ? 'Sending securely…' : 'Send private message'}</button>
    </form>
  </section>
}

function Recipient() {
  const location = useLocation()
  const [data, setData] = useState<any>(null)
  const [journeys, setJourneys] = useState<any[]>([])
  const [selectedJourneyId, setSelectedJourneyId] = useState(() => new URLSearchParams(location.search).get('journeyId') || '')
  const [error, setError] = useState('')
  const [selectedStage, setSelectedStage] = useState<Stage | null>(null)
  const handledNotificationRef = useRef('')
  useEffect(() => {
    if (!selectedStage) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setSelectedStage(null)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [selectedStage])
  const refresh = useCallback(async () => {
    try {
      const journeyList = await api.get('/recipient/journeys')
      const available = journeyList.data.journeys || []
      setJourneys(available)
      const journeyId = selectedJourneyId || available[0]?._id || ''
      if (!journeyId) {
        setData(null)
        setError('')
        return
      }
      const { data } = await api.get('/recipient/journey', { params: { journeyId } })
      setSelectedJourneyId(journeyId)
      setData(data)
      setError('')
    }
    catch (err: any) { setData(null); setError(err.response?.data?.message || 'Could not load this journey') }
  }, [selectedJourneyId])
  useEffect(() => { void refresh() }, [refresh])
  const stages: Stage[] = data?.stages || []
  useEffect(() => {
    if (!data?.stages?.length) return
    const params = new URLSearchParams(location.search)
    const stageId = params.get('stageId') || ''
    const type = params.get('notificationType') || ''
    if (!['chapter_unlocked', 'submission_approved', 'submission_review', 'quiz_review', 'participant_review'].includes(type)) return
    const key = `${location.search}:${stageId}`
    if (!stageId || handledNotificationRef.current === key) return
    handledNotificationRef.current = key
    const stage = data.stages.find((item: Stage) => item._id === stageId)
    if (!stage || !['active', 'completed'].includes(stage.status)) {
      setError('This chapter is unavailable or still locked. Your journey remains unchanged.')
      return
    }
    setSelectedStage(stage)
  }, [data?.stages, location.search])
  useEffect(() => {
    if (!data) return
    const params = new URLSearchParams(location.search)
    const section = params.get('section') || location.hash.slice(1)
    const type = params.get('notificationType') || ''
    const recordId = params.get('recordId') || ''
    const messageId = params.get('messageId') || ''
    const targetId = messageId
      ? `notification-message-${messageId}`
      : type === 'gift_discovery_result' && params.get('giftId')
        ? `notification-target-${params.get('giftId')}`
        : recordId ? `notification-target-${recordId}` : ''
    const frame = window.requestAnimationFrame(() => {
      const target = targetId ? document.getElementById(targetId) : null
      const element = target || (section ? document.getElementById(section) : null)
      element?.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        block: 'center'
      })
      if (target) {
        target.classList.add('notification-highlight')
        window.setTimeout(() => target.classList.remove('notification-highlight'), 2200)
      }
    })
    return () => window.cancelAnimationFrame(frame)
  }, [data, location.hash, location.search])
  const percent = stages.length ? Math.round(stages.filter(stage => stage.status === 'completed').length / stages.length * 100) : 0
  return <><div className="recipient-heading"><span className="eyebrow">YOUR LITTLE WORLD</span><h1>Welcome, {data?.journey?.recipientName || getSession()?.name || 'beautiful soul'}.</h1><p>Every journey holds a different surprise. Choose where your heart wants to wander.</p></div>
    {journeys.length > 0 && <section className="recipient-journey-grid" aria-label="Your journeys">{journeys.map(journey => <article className={`recipient-journey-card ${journey.status === 'completed' ? 'completed' : ''} ${String(journey._id) === selectedJourneyId ? 'selected' : ''}`} key={journey._id}>
      <span className="recipient-journey-status">{journey.status === 'completed' ? 'Journey Completed ❤️' : journey.status === 'in_progress' ? 'In Progress' : 'New Journey'}</span>
      {journey.newChapterAvailable && <span className="new-chapter-badge">New chapter available</span>}
      <h2>{journey.title}</h2>
      {journey.description && <p>{journey.description}</p>}
      <small>{journey.completedChapterCount || 0} of {journey.stageCount || 0} chapters · {journey.progressPercentage || 0}% complete</small>
      {journey.status === 'completed' && journey.completedAt && <small>Completed on {new Date(journey.completedAt).toLocaleDateString()}</small>}
      {journey.status === 'completed' && journey.averageRating > 0 && <small>Your average: {journey.averageRating} / 5</small>}
      <div className="recipient-journey-progress"><i style={{ width: `${journey.progressPercentage || 0}%` }} /></div>
      <button className="gold-button" onClick={() => {
        if (journey.status === 'completed') {
          if (journey.allowRevisit) window.location.assign(`/recipient/journey/${journey._id}/celebration`)
          else window.location.assign(`/recipient?journeyId=${journey._id}`)
        } else {
          setSelectedJourneyId(String(journey._id))
          window.history.replaceState(null, '', `/recipient?journeyId=${journey._id}`)
        }
      }}>{journey.status === 'in_progress' ? 'Continue Journey' : journey.status === 'completed' ? (journey.allowRevisit ? 'Revisit' : 'View Journey') : 'Begin Your Story'} <ArrowRight size={15} /></button>
    </article>)}</section>}
    {error && <div className="notice" role="alert">{error}</div>}
    {data && <>{data.journey.settings?.welcomeVideoUrl && <WelcomeVideo src={data.journey.settings.welcomeVideoUrl} />}<section className="journey-progress" id="journey-progress"><span>Journey progress</span><div><i style={{ width: `${percent}%` }} /></div><b>{percent}%</b></section>
      {data.journey.giftHuntStatus === 'paused'
        ? <p className="gift-paused">The gift trail is taking a little pause. Your chapters are still ready.</p>
        : ['published', 'completed'].includes(data.journey.giftHuntStatus) && <RecipientGiftHunt journeyId={data.journey._id} />}
      {stages.length ? <>
        <section className="journey-map" aria-label="Journey chapter map"><ol>{stages.map((stage, index) => <li className={`journey-map-stop ${stage.status}`} key={stage._id}><span className="journey-map-marker">{stage.status === 'completed' ? <Check size={14} /> : stage.status === 'locked' ? <LockKeyhole size={13} /> : String(index + 1).padStart(2, '0')}</span><span><b>Chapter {String(index + 1).padStart(2, '0')}</b><small>{stage.status === 'completed' ? 'Memory kept' : stage.status === 'active' ? 'Ready when you are' : 'A secret awaits'}</small></span></li>)}</ol></section>
        <section className="stage-grid">{stages.map((stage, index) => {
          const locked = stage.status === 'locked'
          return <motion.article className={`memory-card experience-${stage.type || 'mixed'} ${stage.status}`} id={`notification-target-${stage._id}`} key={stage._id} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.08 }}>
            <div className="card-art" style={!locked && stage.coverImageUrl ? { backgroundImage: `linear-gradient(0deg,rgba(0,0,0,.4),rgba(0,0,0,.08)),url("${stage.coverImageUrl}")`, backgroundSize: 'cover', backgroundPosition: 'center' } : undefined}><span>{String(stage.number).padStart(2, '0')}</span>{locked && <LockKeyhole />}</div>                        <div className="card-copy"><span>CHAPTER {String(stage.number).padStart(2, '0')} · {locked ? 'LOCKED' : stage.type === 'story' ? 'STORY' : stage.type === 'quiz' ? 'CHALLENGE' : stage.type === 'memory' ? 'MEMORY' : 'EXPERIENCE'}</span><h2>{locked ? 'A secret awaits' : stage.title || 'A chapter awaits'}</h2><p>{locked ? 'Complete the previous chapter to unlock' : stage.subtitle || ''}</p>{locked ? <button className="text-gold" onClick={() => setError('Finish the previous chapter first to open this surprise ❤️')}><LockKeyhole size={14} /> Complete previous chapter</button> : <button className="text-gold" onClick={() => window.location.assign(`/recipient/journey/${data.journey._id}/chapter/${stage._id}`)}>{stage.status === 'completed' ? 'Revisit chapter' : 'Begin chapter'} <ArrowRight size={15} /></button>}{stage.latestSubmission && <small className="stage-review-status">Review: {stage.latestSubmission.status}</small>}</div>
          </motion.article>
        })}</section>
      </> : <p className="empty-state recipient-empty">Your creator is still preparing the chapters.</p>}
      {data.journey.finalRevealAvailable && <section className="final-reveal-invitation"><span className="eyebrow">A PRIVATE MOMENT, JUST FOR YOU</span><h2>Your final reveal is ready.</h2><Link className="gold-button" to="/recipient/final-reveal">Open your film <ArrowRight size={17} /></Link></section>}
      <MemoryGallery />
      <RecipientHelp journeyId={data.journey._id} stages={stages} />
    </>}
    {selectedStage && data?.journey && <StageExperience
      stage={selectedStage}
      journeyId={data.journey._id}
      onClose={() => setSelectedStage(null)}
      onRefresh={refresh}
      notificationType={new URLSearchParams(location.search).get('notificationType') || undefined}
      notificationRecordId={new URLSearchParams(location.search).get('recordId') || undefined}
    />}
  </>
}

function WelcomeVideo({ src }: { src: string }) {
  const [completed, setCompleted] = useState(false)
  const [error, setError] = useState('')
  const lastSentAtRef = useRef(0)
  const lastSentTimeRef = useRef(0)
  async function saveProgress(video: HTMLVideoElement, force = false) {
    if (!Number.isFinite(video.duration) || video.duration <= 0) return
    if (!force && video.currentTime - lastSentTimeRef.current < 5) return
    const now = Date.now()
    if (!force && now - lastSentAtRef.current < 4000) return
    lastSentAtRef.current = now
    lastSentTimeRef.current = video.currentTime
    try {
      const { data } = await api.post('/recipient/welcome-progress', { currentTime: video.currentTime, duration: video.duration })
      setCompleted(Boolean(data.completed))
      setError('')
    } catch (err: any) { setError(err.response?.data?.message || 'Could not save welcome video progress') }
  }
  return <section className="welcome-video">
    <span className="eyebrow">A MESSAGE FOR YOU</span>
    <video src={src} controls playsInline controlsList="nodownload" onPlay={event => saveProgress(event.currentTarget, true)} onTimeUpdate={event => saveProgress(event.currentTarget)} onEnded={event => saveProgress(event.currentTarget, true)} />
    {completed && <small className="video-complete">Welcome message completed.</small>}
    {error && <small className="error">{error}</small>}
  </section>
}

function FinalReveal() {
  const [film, setFilm] = useState<any>(null)
  const [error, setError] = useState('')
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const reduceMotion = useReducedMotion()
  useEffect(() => {
    api.get('/recipient/final-film')
      .then(({ data }) => { setFilm(data.film); setError('') })
      .catch((err: any) => {
        setError(err.response?.data?.message || 'Could not load the final reveal')
      })
  }, [])
  async function enterFullscreen() {
    if (videoRef.current && !document.fullscreenElement) await videoRef.current.requestFullscreen()
  }
  return <main className="final-reveal-page">
    <Link className="final-reveal-back" to="/recipient"><ArrowRight size={16} /> Back to your journey</Link>
    <motion.section className="final-reveal" initial={reduceMotion ? false : { opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: reduceMotion ? 0 : 0.8 }}>
      <span className="eyebrow">THE FINAL REVEAL</span>
      <h1>{film?.title || 'A moment made just for you'}</h1>
      {error ? <div className="notice" role="alert">{error}</div> : film ? <>
        <p className="final-opening-message">{film.openingMessage}</p>
        {film.renderedAsset?.secureUrl ? <div className="final-video-frame">
          <video ref={videoRef} src={film.renderedAsset.secureUrl} controls playsInline preload="metadata" controlsList="nodownload" />
          <button className="small-button" onClick={enterFullscreen}><Play size={15} /> Watch full screen</button>
        </div> : <p className="notice" role="alert">The published film is temporarily unavailable.</p>}
        <article className="final-letter"><Sparkles size={20} /><p>{film.endingMessage}</p><small>Every chapter brought us here. Keep this little piece of your journey close.</small></article>
      </> : <p className="empty-state">Preparing your private final film…</p>}
    </motion.section>
  </main>
}

function getMediaCategories(asset: MediaAsset) {
  const labels = ['Journey Highlights']
  if (asset.purpose === 'final-film') labels.push('Final Reveal')
  if (asset.purpose === 'letter') labels.push('Personal Letters')
  if (asset.resourceType === 'video') labels.push('Surprise Videos')
  if (asset.resourceType === 'image') labels.push('Special Photographs')
  if (asset.purpose === 'memory') labels.push('Family Memories')
  if (/gift|open/i.test(asset.stage?.title || '')) labels.push('Gift Opening Moments')
  return labels
}

function MemoryGallery() {
  const [media, setMedia] = useState<MediaAsset[]>([])
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('All memories')
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest')
  const [layout, setLayout] = useState<'grid' | 'timeline'>('grid')
  const [selected, setSelected] = useState<MediaAsset | null>(null)
  const lightboxVideoRef = useRef<HTMLVideoElement | null>(null)
  const categories = ['All memories', 'Family Memories', 'Surprise Videos', 'Gift Opening Moments', 'Personal Letters', 'Special Photographs', 'Journey Highlights', 'Final Reveal']
  useEffect(() => {
    api.get('/recipient/gallery').then(({ data }) => setMedia(data.media || [])).catch((err: any) => setError(err.response?.data?.message || 'Could not load the gallery'))
  }, [])
  useEffect(() => {
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setSelected(null)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [])
  useEffect(() => {
    if (!selected) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previousOverflow }
  }, [selected])
  const visibleMedia = useMemo(() => media
    .filter(asset => category === 'All memories' || getMediaCategories(asset).includes(category))
    .filter(asset => `${asset.title || ''} ${asset.description || ''} ${asset.stage?.title || ''}`.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((left, right) => {
      const difference = new Date(left.createdAt || 0).getTime() - new Date(right.createdAt || 0).getTime()
      return sortOrder === 'newest' ? -difference : difference
    }), [media, category, query, sortOrder])
  async function enterFullscreen() {
    if (lightboxVideoRef.current && !document.fullscreenElement) await lightboxVideoRef.current.requestFullscreen()
  }
  return <section className="gallery-section" id="gallery">
    <div className="panel-heading"><div><span>PRIVATE COLLECTION</span><h2>Memory Vault</h2></div></div>
    <div className="gallery-tools">
      <label className="gallery-search"><Search size={16} /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search memories, chapters..." aria-label="Search memory vault" /></label>
      <label className="gallery-select"><span className="sr-only">Category</span><select value={category} onChange={event => setCategory(event.target.value)}>{categories.map(value => <option key={value}>{value}</option>)}</select></label>
      <label className="gallery-select"><span className="sr-only">Sort memories</span><select value={sortOrder} onChange={event => setSortOrder(event.target.value as 'newest' | 'oldest')}><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></label>
      <div className="gallery-layout-toggle" role="group" aria-label="Gallery layout"><button className={layout === 'grid' ? 'active' : ''} onClick={() => setLayout('grid')}>Albums</button><button className={layout === 'timeline' ? 'active' : ''} onClick={() => setLayout('timeline')}>Timeline</button></div>
    </div>
    {error ? <p className="empty-state">{error}</p> : media.length ? visibleMedia.length ? <div className={layout === 'grid' ? 'gallery-grid' : 'gallery-timeline'}>{visibleMedia.map(asset => <article className="gallery-item" key={asset._id}>
      <button className="gallery-preview" onClick={() => setSelected(asset)} aria-label={`Open ${asset.title || 'memory'}`}>
        {asset.resourceType === 'video' ? <video src={asset.secureUrl} muted playsInline preload="metadata" /> : <img src={asset.secureUrl} alt={asset.title || 'Approved memory'} loading="lazy" />}
        <span>{asset.resourceType === 'video' ? 'Play memory' : 'View memory'}</span>
      </button>
      <div className="gallery-item-copy"><b>{asset.title || 'A precious memory'}</b><small>{asset.stage?.title || (asset.purpose === 'final-film' ? 'Final reveal' : 'Journey memory')}</small>
        <div className="gallery-tags">{getMediaCategories(asset).slice(1, 3).map(label => <span key={label}>{label}</span>)}</div>
        {asset.createdAt && <small>{new Date(asset.createdAt).toLocaleDateString()}</small>}
        {asset.downloadAllowed && <a className="download-link" href={`${apiBaseUrl}/recipient/media/${asset._id}/download`}>Download approved copy</a>}
      </div>
    </article>)}</div> : <p className="empty-state">No memories match those filters.</p> : <p className="empty-state">Approved photographs, letters, and videos will appear here.</p>}
    {selected && <div className="gallery-lightbox" role="dialog" aria-modal="true" aria-label={selected.title || 'Memory preview'} onClick={() => setSelected(null)}>
      <button className="gallery-lightbox-close" onClick={() => setSelected(null)} aria-label="Close memory preview"><X size={20} /></button>
      <div className="gallery-lightbox-content" onClick={event => event.stopPropagation()}>
        {selected.resourceType === 'video' ? <video ref={lightboxVideoRef} src={selected.secureUrl} controls autoPlay playsInline controlsList="nodownload" /> : <img src={selected.secureUrl} alt={selected.title || 'Approved memory'} />}
        <div><b>{selected.title || 'A precious memory'}</b><small>{selected.stage?.title || selected.description}</small>
          {selected.resourceType === 'video' && <button className="small-button" onClick={enterFullscreen}>Watch full screen</button>}
          {selected.downloadAllowed && <a className="download-link" href={`${apiBaseUrl}/recipient/media/${selected._id}/download`}>Download approved copy</a>}
        </div>
      </div>
    </div>}
  </section>
}
function Protected({ role, children }: { role: 'admin' | 'recipient'; children: React.ReactNode }) {
  const user = getSession()
  if (!user) return <Navigate to="/login" replace />
  if (user.role !== role) return <Navigate to={user.role === 'admin' ? '/admin' : '/recipient'} replace />
  return <Shell user={user}>{children}</Shell>
}

export default function App() {
  const [authReady, setAuthReady] = useState(() => !getSession())
  useEffect(() => {
    if (authReady) return
    api.get('/auth/me').then(({ data }) => localStorage.setItem('sj_user', JSON.stringify(data.user)))
      .catch(() => { localStorage.removeItem('sj_user'); localStorage.removeItem('sj_token') })
      .finally(() => setAuthReady(true))
  }, [authReady])
  if (!authReady) return <main className="auth-page"><span className="eyebrow">PREPARING YOUR PRIVATE JOURNEY</span></main>
  return <MotionConfig reducedMotion="user"><>
    <div className="floral-atmosphere" aria-hidden="true">
      <span className="ambient-orb orb-one" />
      <span className="ambient-orb orb-two" />
      <span className="floral-bloom bloom-one">✿</span>
      <span className="floral-bloom bloom-two">✾</span>
      <span className="floating-petal petal-one" />
      <span className="floating-petal petal-two" />
      <span className="floating-petal petal-three" />
      <span className="floating-petal petal-four" />
      <span className="floating-petal petal-five" />
    </div>
    <BrowserRouter><Routes>
    <Route path="/" element={<Landing />} /><Route path="/login" element={<Login />} /><Route path="/forgot-password" element={<ForgotPassword />} /><Route path="/reset-password" element={<ResetPassword />} /><Route path="/setup" element={<SetupAdmin />} /><Route path="/invite/:token" element={<Invite />} /><Route path="/journey/:token" element={<Invite />} />
    <Route path="/admin" element={<Protected role="admin"><Admin /></Protected>} />
    {ADMIN_NAV_ITEMS.filter(item => ADMIN_DASHBOARD_SECTIONS.has(item.section)).map(item => <Route key={item.path} path={item.path} element={<Protected role="admin"><Admin /></Protected>} />)}
    <Route path="/admin/qr" element={<Protected role="admin"><QrManager /></Protected>} />
    <Route path="/admin/delivery" element={<Protected role="admin"><JourneyDeliveryStatus /></Protected>} />
    <Route path="/admin/preview" element={<Protected role="admin"><RecipientPreview /></Protected>} />
    <Route path="/admin/notifications" element={<Protected role="admin"><AdminNotifications /></Protected>} />
    <Route path="/recipient" element={<Protected role="recipient"><Recipient /></Protected>} />
    <Route path="/recipient/journey/:journeyId/chapter/:chapterId" element={<Protected role="recipient"><RecipientChapterPlayer /></Protected>} />
    <Route path="/recipient/journey/:journeyId/celebration" element={<Protected role="recipient"><JourneyCompletionCelebration /></Protected>} />
    <Route path="/recipient/journey/:journeyId/revisit" element={<Protected role="recipient"><ReadOnlyJourneyView /></Protected>} />
    <Route path="/recipient/letter/:stageId" element={<Protected role="recipient"><RecipientLetterPage /></Protected>} />
    <Route path="/recipient/final-reveal" element={<Protected role="recipient"><FinalReveal /></Protected>} />
    <Route path="*" element={<Navigate to="/" replace />} />
    </Routes></BrowserRouter>
  </></MotionConfig>
}
