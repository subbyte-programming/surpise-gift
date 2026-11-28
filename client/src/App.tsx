import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BrowserRouter, Link, Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom'
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from 'framer-motion'
import { ArrowRight, Bell, ChevronDown, FileUp, Film, Heart, Image, LockKeyhole, Menu, Play, Search, Sparkles, Sun, Upload, X } from 'lucide-react'
import './App.css'
import { AdminGiftHunt, RecipientGiftHunt } from './GiftHunt'
import { api, apiBaseUrl } from './api'
import './cinematic-theme.css'
import Elias from './components/ui/elias-author-hero'
import type { EliasBook, EliasLetter } from './components/ui/elias-author-hero'

type User = { id: string; name: string; email: string; role: 'admin' | 'recipient' }
type Stage = { _id: string; number: number; title: string; subtitle?: string; description?: string; status: string; participantRequirement?: number; requiredUploads?: number; letter?: { heading?: string; paragraphs?: string[]; requiredReadingSeconds?: number; imageUrl?: string; imageMediaId?: string }; quiz?: { questions?: any[]; passingMarks?: number; maxAttempts?: number }; instructionVideo?: string; instructionVideoUrl?: string; instructionMediaId?: string; coverMediaId?: string; coverImageUrl?: string; flyerMediaId?: string; flyerUrl?: string; letterProgress?: { markedRead?: boolean }; approvedParticipants?: number; latestAttempt?: { passed?: boolean; earnedMarks?: number; totalMarks?: number; reviewStatus?: string }; latestSubmission?: { status?: string } }
type MediaAsset = { _id: string; title?: string; description?: string; tags?: string[]; secureUrl: string; resourceType: 'image' | 'video'; approvalStatus?: string; purpose?: string; durationSeconds?: number; createdAt?: string; downloadAllowed?: boolean; stage?: { _id?: string; number?: number; title?: string } }
type UploadPurpose = 'memory' | 'instruction' | 'letter' | 'cover' | 'flyer' | 'welcome' | 'final-film'

function setSession(user: User) {
  localStorage.removeItem('sj_token')
  localStorage.setItem('sj_user', JSON.stringify(user))
}

function getSession(): User | null {
  try { return JSON.parse(localStorage.getItem('sj_user') || 'null') } catch { return null }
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

function Brand({ compact = false }: { compact?: boolean }) {
  return <Link className="brand" to="/"><span className="brand-mark"><img src="/arisha-new-year-logo.jpg" alt="" /></span>{!compact && <span>The Secret Journey</span>}</Link>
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
    } catch (error: any) { setError(error.response?.data?.message || 'Unable to sign in') }
    finally { setSubmitting(false) }
  }
  return (
    <main className="auth-page">
      <Link className="auth-back" to="/">← Back to the journey</Link>
      <motion.form className="auth-card" onSubmit={submit} initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }}>
        <Brand /><span className="eyebrow">PRIVATE ACCESS</span>
        <h2>Welcome back</h2>
        <label>Email<input type="email" autoComplete="email" maxLength={254} value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" required /></label>
        <label>Password<input type="password" autoComplete="current-password" maxLength={72} value={password} onChange={e => setPassword(e.target.value)} placeholder="Your password" required /></label>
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
  const [email, setEmail] = useState('')
  const [invitationCode, setInvitationCode] = useState('')
  const [recipientPassword, setRecipientPassword] = useState('')
  const [step, setStep] = useState<'scan' | 'verify' | 'opened'>('scan')
  const [scanError, setScanError] = useState('')
  const [invitation, setInvitation] = useState<{ journeyTitle?: string; recipientName?: string } | null>(null)
  const [scanComplete, setScanComplete] = useState(token === 'demo')
  const navigate = useNavigate()
  useEffect(() => {
    if (!token || token.length < 43) return
    api.post(`/invitations/${token}/scan`)
      .then(({ data }) => { setInvitation(data); setScanComplete(true) })
      .catch((error: any) => setScanError(error.response?.data?.message || 'This invitation could not be verified'))
  }, [token])
  async function verify(e: React.FormEvent) {
    e.preventDefault()
    try {
      const { data } = await api.post(`/invitations/${token || 'demo'}/verify`, { email, invitationCode, password: recipientPassword })
      setSession(data.user)
      setStep('opened')
    } catch (error: any) { alert(error.response?.data?.message || 'Verification failed') }
  }
  if (step === 'opened') return (
    <main className="invite-page"><motion.div className="envelope" initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}>
      <div className="wax"><Sparkles size={22} /></div><p>FOR</p><h1>{email}</h1><button className="gold-button" onClick={() => navigate('/recipient')}>Open the Journey <ArrowRight size={18} /></button>
    </motion.div></main>
  )
  return (
    <main className="invite-page">
      <AnimatePresence mode="wait">
        {step === 'scan' ? <motion.section className="invite-card" key="scan" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
          <span className="seal"><Sparkles size={24} /></span><span className="eyebrow">YOU HAVE BEEN INVITED</span><h1>{invitation?.recipientName ? `For ${invitation.recipientName}` : 'A secret is waiting to unfold.'}</h1><p>{invitation?.journeyTitle || 'Someone prepared a journey and chose you to experience it.'}</p>{scanError && <p className="error">{scanError}</p>}<button className="gold-button" disabled={!scanComplete} onClick={() => setStep('verify')}>{scanComplete ? 'Continue' : 'Checking invitation…'} <ArrowRight size={18} /></button>
        </motion.section> : <motion.form className="invite-card" key="verify" onSubmit={verify} initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }}>
          <LockKeyhole /><span className="eyebrow">PRIVATE VERIFICATION</span><h2>Confirm your invitation</h2><p>Enter your email, private code, and create a password for future sign-ins.</p><input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="Your email address" required /><input type="password" value={invitationCode} onChange={e => setInvitationCode(e.target.value)} placeholder="Private invitation code" required /><input type="password" value={recipientPassword} onChange={e => setRecipientPassword(e.target.value)} placeholder="Create password (12+ characters)" minLength={12} maxLength={72} required /><button className="gold-button full" type="submit">Verify invitation <ArrowRight size={18} /></button><Link className="setup-link" to="/login">Already claimed it? Sign in</Link>
        </motion.form>}
      </AnimatePresence>
    </main>
  )
}

function Shell({ children, user }: { children: React.ReactNode; user: User }) {
  const [menu, setMenu] = useState(false)
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const [notifications, setNotifications] = useState<any[]>([])
  const [notificationError, setNotificationError] = useState('')
  const [logoutError, setLogoutError] = useState('')
  const [profileOpen, setProfileOpen] = useState(false)
  const [activeSection, setActiveSection] = useState(() => window.location.hash.slice(1) || 'overview')
  const navigate = useNavigate()
  function navigateSection(event: React.MouseEvent<HTMLAnchorElement>, section: string) {
    setActiveSection(section)
    setMenu(false)
    setProfileOpen(false)
    setNotificationsOpen(false)
    scrollToHash(event, section)
  }
  async function loadNotifications() {
    try { const { data } = await api.get('/notifications'); setNotifications(data.notifications || []); setNotificationError('') }
    catch (error: any) { setNotificationError(error.response?.data?.message || 'Could not load notifications') }
  }
  useEffect(() => {
    loadNotifications()
    const timer = window.setInterval(loadNotifications, 30000)
    return () => window.clearInterval(timer)
  }, [])
  async function logout() {
    try { await api.post('/auth/logout'); localStorage.removeItem('sj_user'); localStorage.removeItem('sj_token'); navigate('/login') }
    catch (error: any) { setLogoutError(error.response?.data?.message || 'Could not safely end the session') }
  }
  async function markRead(id: string) {
    try { await api.post(`/notifications/${id}/read`); await loadNotifications() }
    catch (error: any) { setNotificationError(error.response?.data?.message || 'Could not mark notification as read') }
  }
  return <div className="app-shell">
    <aside className={menu ? 'sidebar open' : 'sidebar'}>
      <Brand compact />
      <nav>{user.role === 'admin' ? <>
        <a className={activeSection === 'overview' ? 'active' : ''} href="#overview" onClick={event => navigateSection(event, 'overview')}><span>01</span> Overview</a>
        <a className={activeSection === 'journeys' ? 'active' : ''} href="#journeys" onClick={event => navigateSection(event, 'journeys')}><span>02</span> Journeys &amp; stages</a>
        <a className={activeSection === 'letters-quizzes' ? 'active' : ''} href="#letters-quizzes" onClick={event => navigateSection(event, 'letters-quizzes')}><span>03</span> Letters &amp; quizzes</a>
        <a className={activeSection === 'qr' ? 'active' : ''} href="#qr" onClick={event => navigateSection(event, 'qr')}><span>04</span> QR invitations</a>
        <a className={activeSection === 'recipients' ? 'active' : ''} href="#recipients" onClick={event => navigateSection(event, 'recipients')}><span>05</span> Recipients</a>
        <a className={activeSection === 'participants' ? 'active' : ''} href="#participants" onClick={event => navigateSection(event, 'participants')}><span>06</span> Family memories</a>
        <a className={activeSection === 'media-gallery' ? 'active' : ''} href="#media-gallery" onClick={event => navigateSection(event, 'media-gallery')}><span>07</span> Media gallery</a>
        <a className={activeSection === 'submissions' ? 'active' : ''} href="#submissions" onClick={event => navigateSection(event, 'submissions')}><span>08</span> Submission reviews</a>
        <a className={activeSection === 'final-film' ? 'active' : ''} href="#final-film" onClick={event => navigateSection(event, 'final-film')}><span>09</span> Final memory studio</a>
        <a className={activeSection === 'gift-map' ? 'active' : ''} href="#gift-map" onClick={event => navigateSection(event, 'gift-map')}><span>10</span> The Secret Gift Map</a>
        <a className={activeSection === 'settings' ? 'active' : ''} href="#settings" onClick={event => navigateSection(event, 'settings')}><span>11</span> Settings</a>
        <button className={`sidebar-nav-button ${notificationsOpen ? 'active' : ''}`} aria-expanded={notificationsOpen} aria-controls="notification-popover" onClick={() => { setMenu(false); setProfileOpen(false); setNotificationsOpen(true); void loadNotifications() }}><span>12</span> Notifications</button>
      </> : <>
        <Link to="/recipient" onClick={() => setMenu(false)}><span>01</span> My Journey</Link><a href="#journey-progress" onClick={event => { setMenu(false); scrollToHash(event, 'journey-progress') }}><span>02</span> Chapters</a><a href="#gift-hunt" onClick={event => { setMenu(false); scrollToHash(event, 'gift-hunt') }}><span>03</span> Gift Hunt</a><a href="#gallery" onClick={event => { setMenu(false); scrollToHash(event, 'gallery') }}><span>04</span> Memories</a>
      </>}</nav>
      <button className="profile" aria-expanded={profileOpen} aria-controls="profile-details" onClick={() => { setProfileOpen(open => !open); setNotificationsOpen(false) }}><span className="avatar">{user.name[0]}</span><span><b>{user.name}</b><small>{user.role} · Profile</small></span><ChevronDown className={profileOpen ? 'rotated' : ''} size={16} /></button>
      {profileOpen && <section className="profile-details" id="profile-details" aria-label="Profile details">
        <h2>Profile</h2>
        <dl><div><dt>Name</dt><dd>{user.name}</dd></div><div><dt>Email</dt><dd>{user.email}</dd></div><div><dt>Role</dt><dd>{user.role}</dd></div></dl>
        <button className="small-button" onClick={logout}>Sign out</button>
      </section>}
    </aside>
    <main className="workspace"><header><button className="menu-button" aria-label={menu ? 'Close navigation' : 'Open navigation'} onClick={() => setMenu(!menu)}>{menu ? <X /> : <Menu />}</button><div className="header-actions"><button className="icon-button" aria-label="Notifications" aria-expanded={notificationsOpen} aria-controls="notification-popover" onClick={() => { const opening = !notificationsOpen; setNotificationsOpen(opening); setProfileOpen(false); if (opening) void loadNotifications() }}><Bell size={19} />{notifications.some(item => !item.read) && <i />}</button></div></header>{logoutError && <div className="notice" role="alert">{logoutError}</div>}{notificationsOpen && <div className="notification-popover" id="notification-popover" role="region" aria-label="Notifications"><div className="panel-heading"><div><span>UPDATES</span><h2>Notifications</h2></div><button className="small-button" onClick={() => setNotificationsOpen(false)}>Close</button></div>{notificationError && <p className="error" role="alert">{notificationError}</p>}{notifications.length ? notifications.map(item => <button className={`notification-item ${item.read ? '' : 'unread'}`} key={item._id} onClick={() => markRead(item._id)}><b>{item.title}</b><span>{item.message}</span><small>{new Date(item.createdAt).toLocaleString()}</small></button>) : <p className="empty-state">No notifications yet.</p>}</div>}{children}</main>
  </div>
}

function StageExperience({ stage: initialStage, journeyId, onClose, onRefresh }: { stage: Stage; journeyId: string; onClose: () => void; onRefresh: () => Promise<void> }) {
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
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [quizResult, setQuizResult] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const xhrRef = useRef<XMLHttpRequest | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const scrollProgressRef = useRef(0)
  const progressRequestRef = useRef(false)

  const loadDetail = useCallback(async () => {
    try { const { data } = await api.get(`/recipient/stages/${initialStage._id}`); setDetail(data); setError('') }
    catch (err: any) { setError(err.response?.data?.message || 'Could not load this chapter') }
  }, [initialStage._id])
  useEffect(() => { void loadDetail() }, [loadDetail])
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
  const requiredSeconds = letter?.requiredReadingSeconds || 20
  const letterRead = Boolean(detail?.letterProgress?.markedRead)
  const participantsNeeded = Number(stage.participantRequirement || 0)
  const participantsReady = Number(detail?.participantCount || 0) >= participantsNeeded
  const quizPassed = Boolean(detail?.latestAttempt?.passed)
  const completed = stage.status === 'completed'
  const canSubmit = stage.status === 'active' && participantsReady && (!hasLetter || letterRead) && (!stage.quiz?.questions?.length || quizPassed) && detail?.latestSubmission?.status !== 'submitted' && detail?.latestSubmission?.status !== 'pending_review'
  const rejectionReason = detail?.latestSubmission?.status === 'rejected' ? detail.latestSubmission.history?.at(-1)?.reason : ''

  return <div className="dialog-backdrop stage-backdrop" role="dialog" aria-modal="true" aria-label={stage.title}>
    <section className="stage-dialog">
      <button className="dialog-close" onClick={onClose} aria-label="Close">×</button>
      <span className="eyebrow">CHAPTER {String(stage.number).padStart(2, '0')}</span>
      <h2>{stage.title}</h2><p className="stage-intro">{stage.description || stage.subtitle}</p>
      {error && <p className="error stage-error" role="alert">{error}</p>}
      {stage.instructionVideoUrl && <div className="instruction-video"><video src={stage.instructionVideoUrl} controls playsInline controlsList="nodownload" /><span><Play size={14} /> Chapter instructions</span></div>}
      {stage.flyerUrl && <img className="chapter-flyer" src={stage.flyerUrl} alt={`${stage.title} flyer`} />}
      {hasLetter && <section className="letter-card" id="letters">
        <button className="letter-toggle" onClick={() => setLetterOpen(!letterOpen)}><span><span className="wax-small">✦</span><b>{letter.heading || 'A letter for you'}</b><small>{letterRead ? 'Marked as read' : 'A private note from the creator'}</small></span><ChevronDown className={letterOpen ? 'rotated' : ''} /></button>
        {letterOpen && <>{letter.imageUrl && <img className="letter-illustration" src={letter.imageUrl} alt="Letter illustration" />}<div className="letter-scroll" ref={scrollRef} onScroll={recordScroll}><div className="letter-paper">{(letter.paragraphs || []).map((paragraph: string, index: number) => <p key={index}>{paragraph}</p>)}</div></div><div className="reading-footer"><span>{Math.min(100, Math.round(readSeconds / requiredSeconds * 100))}% reading time · {scrollProgress}% scroll</span><button className="small-button" disabled={letterRead || readSeconds < requiredSeconds || scrollProgress < 90} onClick={markLetterRead}>{letterRead ? 'Letter read ✓' : 'I have read this letter'}</button></div></>}
      </section>}
      {stage.quiz?.questions?.length > 0 && <section className="quiz-area">
        <div className="panel-heading"><div><span>REFLECTION</span><h2>Chapter quiz</h2></div><button className="small-button" disabled={completed || (!letterRead && hasLetter) || detail?.latestAttempt?.passed} onClick={openQuiz}>{detail?.latestAttempt?.passed ? 'Passed ✓' : 'Begin quiz'}</button></div>
        {quiz && !quizResult && <form onSubmit={submitQuiz}>{quiz.questions.map((question: any, index: number) => <fieldset className="quiz-question" key={question.id}><legend>{index + 1}. {question.prompt} <small>({question.marks} mark{question.marks === 1 ? '' : 's'})</small></legend>{question.type === 'short_answer' ? <textarea value={answers[question.id] || ''} onChange={event => setAnswers(current => ({ ...current, [question.id]: event.target.value }))} required /> : (question.options || []).map((option: string) => <label className="quiz-option" key={option}><input type="radio" name={question.id} value={option} checked={answers[question.id] === option} onChange={event => setAnswers(current => ({ ...current, [question.id]: event.target.value }))} required />{option}</label>)}</fieldset>)}<p className="quiz-attempts">{quiz.attemptsRemaining} attempt(s) remaining. Short answers are reviewed by the creator.</p><button className="gold-button" type="submit" disabled={busy}>Submit answers</button></form>}
        {quizResult && <div className="quiz-result"><b>{quizResult.needsReview ? 'Your written answer is with the creator for review.' : `${quizResult.earnedMarks}/${quizResult.totalMarks} marks — ${quizResult.passed ? 'You passed!' : 'You can try again.'}`}</b></div>}
      </section>}
      {participantsNeeded > 0 && <section className="participants-area">
        <div className="panel-heading"><div><span>FAMILY MEMORIES</span><h2>{detail?.participantCount || 0}/{participantsNeeded} approved</h2></div></div>
        <p>Each person should confirm they agree to share their memory. Ask before adding any photo or video.</p>
        {detail?.participants?.map((participant: any) => <div className="participant-line" key={participant._id}><span>{participant.nickname || participant.name}</span><small>{participant.status}</small></div>)}
        {completed ? <p className="completed-note">This chapter is complete. Its memories are now part of your journey.</p> : <form className="participant-form" onSubmit={addParticipant}><input value={participantName} onChange={event => setParticipantName(event.target.value)} placeholder="Participant name" required /><input value={participantNickname} onChange={event => setParticipantNickname(event.target.value)} placeholder="Nickname (optional)" /><textarea value={participantMessage} onChange={event => setParticipantMessage(event.target.value)} placeholder="A short message (optional)" /><label className="consent-check"><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} />I confirm this participant has consented to share these memories.</label><UploadPicker onChange={selectFiles} busy={busy} progress={uploadProgress} label="Add participant photo or video" /><button className="small-button" disabled={busy || !consent || !participantMedia.length}>Register participant</button></form>}
      </section>}
      {participantsNeeded === 0 && !completed && <section className="upload-area"><div><FileUp /><span><b>Share a memory for this chapter</b><small>Images and videos up to 100 MB are sent directly to private cloud storage.</small></span></div><UploadPicker onChange={selectFiles} busy={busy} progress={uploadProgress} label="Choose photo or video" /></section>}
      {participantMedia.length > 0 && participantsNeeded > 0 && <p className="upload-summary">{participantMedia.length} participant file(s) ready to register</p>}
      {uploads.length > 0 && <div className="uploaded-list">{uploads.map(asset => <span key={asset._id}>{asset.resourceType === 'video' ? <Film size={14} /> : <Image size={14} />}{asset.title || 'Memory'} <small>{asset.approvalStatus || 'pending review'}</small></span>)}</div>}
      {rejectionReason && <div className="rejection-note"><b>Your moment deserves another try.</b><p>{rejectionReason}</p></div>}
      {detail?.latestSubmission && <p className="submission-status">Latest submission: <b>{detail.latestSubmission.status}</b></p>}
      <div className="stage-actions">{completed ? <small>This chapter has been approved and completed.</small> : canSubmit ? <button className="gold-button" disabled={busy} onClick={submitStage}>{busy ? 'Working…' : 'Submit chapter for review'} <ArrowRight size={17} /></button> : <small>{detail?.latestSubmission?.status === 'submitted' || detail?.latestSubmission?.status === 'pending_review' ? 'Your chapter is waiting for the creator’s review.' : 'Complete this chapter’s requirements to submit it.'}</small>}</div>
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

function Admin() {
  const [data, setData] = useState<any>(null)
  const [qr, setQr] = useState<{ recipientUrl: string; svg: string; png: string; invitationId: string; expiresAt?: string | null } | null>(null)
  const [dialog, setDialog] = useState<'journey' | 'editJourney' | 'stage' | 'editStage' | null>(null)
  const [editingStage, setEditingStage] = useState<Stage | null>(null)
  const [previewStage, setPreviewStage] = useState<Stage | null>(null)
  const [message, setMessage] = useState('')
  const [submissions, setSubmissions] = useState<any[]>([])
  const [participantEntries, setParticipantEntries] = useState<any[]>([])
  const [quizAttempts, setQuizAttempts] = useState<any[]>([])
  const [invitations, setInvitations] = useState<any[]>([])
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
  const pendingSectionRef = useRef(window.location.hash.slice(1))
  const initialSectionHandledRef = useRef(false)
  const refresh = useCallback(async () => {
    const response = await api.get('/admin/dashboard')
    setData(response.data)
    if (response.data.journey?._id) {
      const [submissionResponse, participantResponse, quizResponse, qrResponse, filmResponse, recipientResponse, mediaResponse] = await Promise.all([
        api.get('/admin/submissions'), api.get('/admin/participants'), api.get('/admin/quiz-attempts'),
        api.get('/admin/qr'), api.get(`/admin/final-film/${response.data.journey._id}`),
        api.get('/admin/recipients'), api.get('/admin/media')
      ])
      setSubmissions(submissionResponse.data.submissions || [])
      setParticipantEntries(participantResponse.data.participants || [])
      setQuizAttempts(quizResponse.data.attempts || [])
      setInvitations(qrResponse.data.invitations || [])
      setRecipients(recipientResponse.data.recipients || [])
      setMedia(mediaResponse.data.media || [])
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
    } else {
      setSubmissions([]); setParticipantEntries([]); setQuizAttempts([]); setInvitations([]); setRecipients([]); setMedia([]); setApprovedMedia([]); setSavedFilm(null); setFilmIds([]); setFinalVideoAsset(null)
    }
  }, [])
  useEffect(() => {
    refresh().catch((error: any) => {
      setData(null)
      setMessage(error.response?.data?.message || 'Could not load the admin dashboard')
    })
  }, [refresh])
  useEffect(() => {
    if (initialSectionHandledRef.current || !pendingSectionRef.current || (!data && !message)) return
    const frame = window.requestAnimationFrame(() => {
      document.getElementById(pendingSectionRef.current)?.scrollIntoView({ block: 'start' })
      initialSectionHandledRef.current = true
    })
    return () => window.cancelAnimationFrame(frame)
  }, [data, message])
  async function createJourney(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    try {
      await api.post('/admin/journey', { title: form.get('title'), recipientName: form.get('recipientName'), recipientEmail: form.get('recipientEmail') })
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
  async function createStage(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    try {
      const content = contentFromForm(form)
      await api.post('/admin/stages', {
        journeyId: data?.journey?._id, title: form.get('title'), subtitle: form.get('subtitle'),
        description: form.get('description'), participantRequirement: Number(form.get('participantRequirement')) || 0,
        requiredUploads: content.requiredUploads, letter: content.letter, quiz: content.quiz, status: form.get('status')
      })
      setDialog(null)
      setMessage('Stage added.')
      await refresh()
    } catch (error: any) { setMessage(error.response?.data?.message || 'Could not create stage') }
  }
  function contentFromForm(form: FormData) {
    const paragraphs = String(form.get('letterParagraphs') || '').split(/\n\s*\n/).map(value => value.trim()).filter(Boolean)
    const letter = paragraphs.length || String(form.get('letterHeading') || '').trim()
      ? { heading: String(form.get('letterHeading') || ''), paragraphs, requiredReadingSeconds: Number(form.get('requiredReadingSeconds')) || 20 }
      : { heading: '', paragraphs: [], requiredReadingSeconds: Number(form.get('requiredReadingSeconds')) || 20 }
    let quiz = { questions: [], passingMarks: 0, maxAttempts: 3 } as any
    const quizJson = String(form.get('quizJson') || '').trim()
    if (quizJson) {
      quiz = JSON.parse(quizJson)
      if (!Array.isArray(quiz.questions)) throw new Error('Quiz JSON must include a questions array.')
    }
    return {
      letter, quiz, participantRequirement: Number(form.get('participantRequirement')) || 0,
      requiredUploads: Number(form.get('requiredUploads')) || 0
    }
  }
  async function saveStageContent(stageId: string, form: FormData) {
    const content = contentFromForm(form)
    await api.patch(`/admin/stages/${stageId}`, {
      title: form.get('title'), subtitle: form.get('subtitle'), description: form.get('description'),
      participantRequirement: content.participantRequirement,
      requiredUploads: content.requiredUploads,
      letter: { ...content.letter, ...(editingStage?.letter?.imageMediaId ? { imageMedia: editingStage.letter.imageMediaId } : {}) },
      quiz: content.quiz
    })
  }
  async function saveExistingStage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editingStage) return
    const form = new FormData(event.currentTarget)
    try {
      await saveStageContent(editingStage._id, form)
      setDialog(null)
      setEditingStage(null)
      setMessage('Chapter content saved.')
      await refresh()
    } catch (error: any) { setMessage(error.response?.data?.message || error.message || 'Could not save this chapter') }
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
  async function uploadStageAsset(event: React.ChangeEvent<HTMLInputElement>, purpose: 'instruction' | 'letter' | 'cover' | 'flyer') {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !editingStage || !data?.journey?._id) return
    const expectedPrefix = purpose === 'instruction' ? 'video/' : 'image/'
    if (!file.type.startsWith(expectedPrefix)) { setMessage(`Choose a ${purpose === 'instruction' ? 'video' : 'photo'} file.`); return }
    if (file.size > 100 * 1024 * 1024) { setMessage('File must be 100 MB or smaller.'); return }
    setAdminUploadProgress(0)
    try {
      const asset = await uploadToCloudinary(file, editingStage._id, data.journey._id, setAdminUploadProgress, xhr => { adminUploadRef.current = xhr }, 'admin', purpose)
      setEditingStage(current => current ? {
        ...current,
        ...(purpose === 'instruction' ? { instructionMediaId: asset._id, instructionVideoUrl: asset.secureUrl } : {}),
        ...(purpose === 'cover' ? { coverMediaId: asset._id, coverImageUrl: asset.secureUrl } : {}),
        ...(purpose === 'flyer' ? { flyerMediaId: asset._id, flyerUrl: asset.secureUrl } : {}),
        ...(purpose === 'letter' ? { letter: { ...current.letter, imageMediaId: asset._id, imageUrl: asset.secureUrl } } : {})
      } : current)
      setMessage(`${purpose[0].toUpperCase()}${purpose.slice(1)} uploaded privately.`)
    } catch (error: any) { setMessage(error.message || error.response?.data?.message || 'Upload failed') }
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
  async function createQR() {
    const verificationCode = window.prompt('Create a private invitation code (10+ characters); share it separately from the QR:')
    if (!verificationCode || verificationCode.length < 10) return
    const expiryInput = window.prompt('Optional expiry date/time (e.g. 2026-12-01T18:00), or leave blank for no expiry:')
    let expiresAt: string | undefined
    if (expiryInput?.trim()) {
      const expiryDate = new Date(expiryInput)
      if (Number.isNaN(expiryDate.getTime()) || expiryDate <= new Date()) {
        setMessage('Enter a valid future expiry date.')
        return
      }
      expiresAt = expiryDate.toISOString()
    }
    try {
      const response = await api.post('/admin/qr', { journeyId: data?.journey?._id, verificationCode, expiresAt })
      setQr({ recipientUrl: response.data.recipientUrl, svg: response.data.svg, png: response.data.png, invitationId: response.data.invitationId, expiresAt: response.data.expiresAt })
      await refresh()
    } catch (e: any) { alert(e.response?.data?.message || 'Unable to create QR') }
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
  async function revokeInvitation(id: string) {
    if (!window.confirm('Revoke this invitation? Existing invitation links will stop working.')) return
    try { await api.post(`/admin/qr/${id}/revoke`); await refresh() }
    catch (error: any) { setMessage(error.response?.data?.message || 'Could not revoke invitation') }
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
  const filteredAdminMedia = useMemo(() => media.filter(asset => {
    const matchesText = `${asset.title || ''} ${asset.description || ''} ${asset.stage?.title || ''} ${asset.purpose || ''} ${(asset.tags || []).join(' ')}`.toLowerCase().includes(adminMediaQuery.trim().toLowerCase())
    const matchesFilter = adminMediaFilter === 'all' || adminMediaFilter === asset.resourceType || adminMediaFilter === asset.approvalStatus
    return matchesText && matchesFilter
  }), [media, adminMediaQuery, adminMediaFilter])
  const currentQuiz = editingStage?.quiz?.questions?.length ? JSON.stringify(editingStage.quiz, null, 2) : ''
  const unavailableSectionMessage = data
    ? 'Create a journey from Overview to unlock this section.'
    : message ? 'The dashboard could not load this section. Check the message above and retry.' : 'Your admin workspace is loading.'
  return <>
    <div className="page-heading" id="overview"><div><span className="eyebrow">YOUR PRIVATE CREATOR STUDIO</span><h1>Good evening, {getSession()?.name?.split(' ')[0] || 'Creator'}.</h1></div><div className="heading-actions">
      {data?.journey && <button className="small-button" onClick={() => setJourneyStatus(data.journey.status === 'active' ? 'paused' : 'active')}>{data.journey.status === 'active' ? 'Pause journey' : 'Activate journey'}</button>}
      {data?.journey && <button className="gold-button" disabled={data.journey.status !== 'active'} onClick={createQR}>Create QR invitation</button>}
      {!data?.journey && <button className="gold-button" onClick={() => setDialog('journey')}>Create journey</button>}
    </div></div>
    {message && <div className="notice" role="status">{message}<button onClick={() => setMessage('')} aria-label="Dismiss">×</button></div>}
    {data && !data.configuration?.cloudinaryConfigured && <div className="notice" role="status">Cloudinary is not configured. Media upload and playback are unavailable until private Cloudinary credentials are added to the server environment.</div>}
    {previewStage && <StagePreview stage={previewStage} onClose={() => setPreviewStage(null)} />}
    {dialog && <div className="dialog-backdrop"><form className="dialog-card editor-card" onSubmit={dialog === 'journey' ? createJourney : dialog === 'editJourney' ? saveJourneySettings : dialog === 'editStage' ? saveExistingStage : createStage}>
      <button type="button" className="dialog-close" onClick={() => { setDialog(null); setEditingStage(null) }} aria-label="Close">×</button>
      <span className="eyebrow">{dialog === 'journey' ? 'BEGIN A NEW STORY' : dialog === 'editJourney' ? 'JOURNEY SETTINGS' : dialog === 'editStage' ? 'CHAPTER EDITOR' : 'ADD A CHAPTER'}</span><h2>{dialog === 'journey' ? 'Create your journey' : dialog === 'editJourney' ? 'Edit journey details' : dialog === 'editStage' ? 'Edit chapter' : 'Create a stage'}</h2>
      <label>{dialog === 'journey' || dialog === 'editJourney' ? 'Journey title' : 'Stage title'}<input name="title" defaultValue={dialog === 'editJourney' ? data?.journey?.title : editingStage?.title || ''} required placeholder={dialog === 'journey' ? 'Our Beautiful Secret Journey' : 'The Secret Begins'} /></label>
      {dialog === 'journey' || dialog === 'editJourney' ? <><label>Recipient name<input name="recipientName" defaultValue={data?.journey?.recipientName || ''} required placeholder="Recipient name" /></label><label>Recipient email<input name="recipientEmail" defaultValue={data?.journey?.recipientEmail || ''} type="email" placeholder="Optional email" /></label>{dialog === 'editJourney' && <label>Minimum family participants<input name="minimumParticipants" type="number" min="1" defaultValue={data?.journey?.settings?.minimumParticipants || 4} /></label>}</> : <>
        <label>Subtitle<input name="subtitle" defaultValue={editingStage?.subtitle || ''} placeholder="A little mystery, just for you" /></label>
        <label>Description<textarea name="description" defaultValue={editingStage?.description || ''} rows={3} placeholder="What awaits in this chapter?" /></label>
        <label>Required approved family participants<input name="participantRequirement" type="number" min="0" defaultValue={editingStage?.participantRequirement ?? 4} /></label>
        <label>Required recipient uploads<input name="requiredUploads" type="number" min="0" max="20" defaultValue={editingStage?.requiredUploads ?? 0} /></label>
        {dialog === 'stage' && <label>Initial chapter state<select name="status" defaultValue="draft"><option value="draft">Save as draft</option><option value="active">Publish now</option><option value="locked">Create locked</option></select></label>}
        {dialog === 'editStage' && editingStage && <>
          <label>Chapter cover image<input type="file" accept="image/*" onChange={event => uploadStageAsset(event, 'cover')} disabled={adminUploadProgress !== null} /></label>
          {editingStage.coverImageUrl && <img className="editor-preview" src={editingStage.coverImageUrl} alt="Chapter cover preview" />}
          <label>Chapter flyer<input type="file" accept="image/*" onChange={event => uploadStageAsset(event, 'flyer')} disabled={adminUploadProgress !== null} /></label>
          {editingStage.flyerUrl && <img className="editor-preview" src={editingStage.flyerUrl} alt="Chapter flyer preview" />}
          <label>Instruction video<input type="file" accept="video/mp4,video/quicktime,video/webm" onChange={event => uploadStageAsset(event, 'instruction')} disabled={adminUploadProgress !== null} /></label>
          {adminUploadProgress !== null && <small className="upload-progress-label">Uploading directly to private storage: {adminUploadProgress}%</small>}
          {editingStage.instructionVideoUrl && <video className="editor-preview" src={editingStage.instructionVideoUrl} controls playsInline />}
        </>}
        <label>Letter heading<input name="letterHeading" defaultValue={editingStage?.letter?.heading || ''} placeholder="A letter for you" /></label>
        <label>Letter paragraphs<textarea name="letterParagraphs" defaultValue={editingStage?.letter?.paragraphs?.join('\n\n') || ''} rows={5} placeholder="Separate paragraphs with a blank line." /></label>
        {dialog === 'editStage' && editingStage && <><label>Letter illustration<input type="file" accept="image/*" onChange={event => uploadStageAsset(event, 'letter')} disabled={adminUploadProgress !== null} /></label>{editingStage.letter?.imageUrl && <img className="editor-preview" src={editingStage.letter.imageUrl} alt="Letter illustration preview" />}</>}
        <label>Minimum reading time (seconds)<input name="requiredReadingSeconds" type="number" min="5" defaultValue={editingStage?.letter?.requiredReadingSeconds || 20} /></label>
        <label>Quiz configuration (JSON, correct answers stay server-side)<textarea name="quizJson" defaultValue={currentQuiz} rows={9} placeholder={'{"questions":[{"prompt":"Your question","type":"multiple_choice","options":["A","B"],"answer":"A","marks":1}],"passingMarks":1,"maxAttempts":3}'} /></label>
      </>}
      <button className="gold-button full" type="submit">{dialog === 'journey' ? 'Create journey' : dialog === 'editJourney' ? 'Save journey details' : dialog === 'editStage' ? 'Save chapter' : 'Add chapter'}</button>
    </form></div>}
    {qr && <div className="qr-modal qr-dialog" role="dialog" aria-label="QR invitation"><button className="qr-close" onClick={() => setQr(null)} aria-label="Close">×</button><div dangerouslySetInnerHTML={{ __html: qr.svg }} /><b>Private invitation ready</b><a href={qr.recipientUrl} target="_blank" rel="noreferrer">Open invitation</a>{qr.expiresAt && <small>Expires {new Date(qr.expiresAt).toLocaleString()}</small>}<div className="qr-actions"><a href={qr.png} download="secret-journey-invitation.png">Download PNG</a><a href={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr.svg)}`} download="secret-journey-invitation.svg">Download SVG</a><button onClick={() => window.print()}>Print</button></div><small>Share the private access code separately from this QR.</small></div>}
    <section className="stats-grid">{[
      ['Total journeys', stats.totalJourneys, 'Created by this admin'], ['Total chapters', stats.totalStages, 'Across your journeys'],
      ['Recipients', stats.totalRecipients, 'Verified accounts'], ['QR scans', stats.qrScans, 'Recorded invitation scans'],
      ['Active invitations', stats.activeInvitations, 'Not expired or revoked'], ['Pending approvals', stats.pendingApprovals, 'Needs your review'],
      ['Approved submissions', stats.approvedSubmissions, 'Ready for the gallery'], ['Rejected submissions', stats.rejectedSubmissions, 'Resubmissions retained'],
      ['Completed chapters', stats.completedStages, `${stats.progress}% overall completion`], ['Family participants', stats.participants, 'Registered participants'],
      ['Photos', stats.photos, 'Stored privately'], ['Videos', stats.videos, 'Stored privately']
    ].map(([title, value, note]) => <article className="stat-card" key={String(title)}><span>{title}</span><strong>{value}</strong><small>{note}</small></article>)}</section>
    {data?.journey && <section className="panel admin-lower-panel welcome-admin-panel"><div className="panel-heading"><div><span>THE FIRST HELLO</span><h2>Welcome video</h2></div></div>{data.journey.settings?.welcomeVideoUrl && <video src={data.journey.settings.welcomeVideoUrl} controls playsInline /> }<p className="film-note">Upload a private welcome video. This media is visible only to the invited recipient.</p><label className="small-button welcome-upload"><Upload size={15} />{adminUploadProgress === null ? data.journey.settings?.welcomeVideoUrl ? 'Replace welcome video' : 'Upload welcome video' : `Uploading ${adminUploadProgress}%`}<input type="file" accept="video/mp4,video/quicktime,video/webm" onChange={uploadWelcomeVideo} disabled={adminUploadProgress !== null} /></label></section>}
    <section className="admin-grid">
      <article className="panel" id="journeys"><div className="panel-heading"><div><span>STORY CHAPTERS · {data?.journey?.status || 'NO JOURNEY'}</span><h2>{data?.journey?.title || 'Surprise stages'}</h2><small>Drag chapters to reorder, or use the arrow controls.</small></div>{data?.journey && <button className="small-button" onClick={() => setDialog('stage')}>+ Add stage</button>}</div>
        <div className="letters-quiz-shortcut" id="letters-quizzes"><div><h3>Letters &amp; quizzes</h3><p>Open a chapter editor to create its private letter and quiz.</p></div>{data?.stages?.[0] && <button className="small-button" onClick={() => openStageEditor(data.stages[0])}>Edit first chapter</button>}</div>
        {(data?.stages || []).map((stage: Stage, index: number) => <div
          className={`stage-row ${draggedStageId === stage._id ? 'dragging' : ''}`}
          key={stage._id}
          draggable
          onDragStart={() => setDraggedStageId(stage._id)}
          onDragOver={event => event.preventDefault()}
          onDrop={event => { event.preventDefault(); if (draggedStageId) void dropStage(draggedStageId, stage._id); setDraggedStageId(null) }}
          onDragEnd={() => setDraggedStageId(null)}
        >
          <b>{String(stage.number).padStart(2, '0')}</b><span><strong>{stage.title}</strong><small>{stage.subtitle}</small></span><em className={stage.status === 'active' ? 'status active' : 'status'}>{stage.status}</em>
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
        {submissions.length ? submissions.map((submission: any) => <div className="review-card" key={submission._id}><b>{submission.stage?.title || 'Chapter submission'}</b><small>{submission.recipient?.name} · {new Date(submission.createdAt).toLocaleString()} · {submission.status}</small><div className="review-media">{submission.media?.map((asset: MediaAsset) => asset.resourceType === 'video' ? <video key={asset._id} src={asset.secureUrl} controls playsInline /> : <img key={asset._id} src={asset.secureUrl} alt={asset.title || 'Submission'} />)}</div>{submission.history?.length > 1 && <div className="review-history">{submission.history.map((entry: any, index: number) => <small key={`${entry.status}-${index}`}>{entry.status}{entry.reason ? `: ${entry.reason}` : ''}</small>)}</div>}{['submitted', 'pending_review'].includes(submission.status) && <div className="review-actions"><button className="small-button" onClick={() => reviewSubmission(submission._id, 'approved')}>Approve</button><button className="small-button reject-button" onClick={() => reviewSubmission(submission._id, 'rejected')}>Request resubmission</button></div>}</div>) : <p className="empty-state">No submissions received yet.</p>}
      </article>
    </section>
    {data?.journey && <section className="panel admin-lower-panel" id="recipients"><div className="panel-heading"><div><span>VERIFIED ACCESS</span><h2>Recipients</h2></div></div>{recipients.length ? recipients.map(recipient => <div className="review-inline" key={recipient._id}><span><b>{recipient.name}</b><small>{recipient.email} · {recipient.journey?.title} · verified {new Date(recipient.verifiedAt).toLocaleDateString()}</small></span><small>{recipient.isActive ? 'Active' : 'Disabled'}</small></div>) : <p className="empty-state">Recipients will appear after verifying an invitation.</p>}</section>}
    {data?.journey && <section className="panel admin-lower-panel" id="participants"><div className="panel-heading"><div><span>CONSENTED FAMILY MEMORIES</span><h2>Participant approvals</h2></div></div>{participantEntries.length ? participantEntries.map((participant: any) => <div className="review-card" key={participant._id}><b>{participant.nickname || participant.name}</b><small>{participant.stage?.title} · {participant.status} · {new Date(participant.createdAt).toLocaleString()}</small><div className="review-media">{participant.mediaAssets?.map((asset: MediaAsset) => asset.resourceType === 'video' ? <video key={asset._id} src={asset.secureUrl} controls playsInline /> : <img key={asset._id} src={asset.secureUrl} alt={asset.title || participant.name} />)}</div>{participant.status === 'pending' && <div className="review-actions"><button className="small-button" onClick={() => reviewParticipant(participant._id, 'approved')}>Approve</button><button className="small-button reject-button" onClick={() => reviewParticipant(participant._id, 'rejected')}>Reject</button></div>}{participant.history?.map((entry: any, index: number) => <small key={`${entry.status}-${index}`} className="review-history-item">{entry.status}{entry.reason ? `: ${entry.reason}` : ''}</small>)}</div>) : <p className="empty-state">Consented family memories will appear here for review.</p>}</section>}
    {quizAttempts.length > 0 && <section className="panel admin-lower-panel"><div className="panel-heading"><div><span>MANUAL REVIEW</span><h2>Short-answer quiz responses</h2></div></div>{quizAttempts.map((attempt: any) => <div className="review-inline" key={attempt._id}><span><b>{attempt.stage?.title} · {attempt.recipient?.name}</b><small>{attempt.answers.map((answer: any) => String(answer.answer)).join(' · ')}</small></span><button className="small-button" onClick={() => reviewQuiz(attempt._id, 'approved')}>Approve</button><button className="small-button reject-button" onClick={() => reviewQuiz(attempt._id, 'rejected')}>Request retry</button></div>)}</section>}
    {data?.journey && <section className="panel admin-lower-panel" id="qr"><div className="panel-heading"><div><span>PRIVATE ACCESS</span><h2>QR invitations</h2></div><button className="small-button" disabled={data.journey.status !== 'active' || !data.stages.some((stage: Stage) => stage.status === 'active')} onClick={createQR}>Create invitation</button></div>{invitations.length ? invitations.map((invitation: any) => <div className="review-card qr-history-card" key={invitation._id}><b>{invitation.journey?.title || 'Journey invitation'}</b><small>{invitation.scans?.length || 0} unique scan(s) · {invitation.revokedAt ? 'revoked' : invitation.usedAt ? 'claimed' : invitation.expiresAt ? `expires ${new Date(invitation.expiresAt).toLocaleDateString()}` : 'no expiry'}</small>{invitation.scans?.map((scan: any, index: number) => <small key={`${scan.at}-${index}`}>Scan {new Date(scan.at).toLocaleString()} · {scan.device}</small>)}{!invitation.revokedAt && !invitation.usedAt && <button className="small-button reject-button" onClick={() => revokeInvitation(invitation._id)}>Revoke</button>}</div>) : <p className="empty-state">Create a private QR after activating the journey and publishing an available chapter.</p>}</section>}
    {data?.journey && <section className="panel admin-lower-panel" id="media-gallery"><div className="panel-heading"><div><span>PRIVATE ASSETS</span><h2>Media gallery</h2></div></div>
      <div className="gallery-tools"><label className="gallery-search"><Search size={16} /><input value={adminMediaQuery} onChange={event => setAdminMediaQuery(event.target.value)} placeholder="Search title, chapter, purpose..." aria-label="Search admin media" /></label><label className="gallery-select"><span className="sr-only">Filter assets</span><select value={adminMediaFilter} onChange={event => setAdminMediaFilter(event.target.value)}><option value="all">All statuses and types</option><option value="image">Images</option><option value="video">Videos</option><option value="approved">Approved</option><option value="pending">Pending</option><option value="rejected">Rejected</option></select></label></div>
      {media.length ? filteredAdminMedia.length ? <div className="gallery-grid">{filteredAdminMedia.map(asset => <article className="gallery-item" key={asset._id}>{asset.resourceType === 'video' ? <video src={asset.secureUrl} controls playsInline /> : <img src={asset.secureUrl} alt={asset.title || 'Journey media'} loading="lazy" />}<b>{asset.title || asset.resourceType}</b><small>{asset.stage?.title || 'Welcome media'} · {asset.approvalStatus}</small>{asset.approvalStatus === 'approved' && <a className="download-link" href={`${apiBaseUrl}/admin/media/${asset._id}/download`}>Download private copy</a>}{asset.approvalStatus === 'approved' && asset.purpose !== 'final-film' && <button className="text-button download-permission" onClick={() => updateDownloadPermission(asset, !asset.downloadAllowed)}>{asset.downloadAllowed ? 'Disable recipient downloads' : 'Allow recipient downloads'}</button>}</article>)}</div> : <p className="empty-state">No media matches those filters.</p> : <p className="empty-state">Media will appear here after Cloudinary is configured and files are uploaded.</p>}</section>}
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
    {data?.journey && <AdminGiftHunt journeyId={data.journey._id} />}
    {!data?.journey && <>
      <AdminSectionPlaceholder id="qr" title="QR invitations" description={unavailableSectionMessage} />
      <AdminSectionPlaceholder id="recipients" title="Recipients" description={unavailableSectionMessage} />
      <AdminSectionPlaceholder id="participants" title="Family memories" description={unavailableSectionMessage} />
      <AdminSectionPlaceholder id="media-gallery" title="Media gallery" description={unavailableSectionMessage} />
      <AdminSectionPlaceholder id="final-film" title="Final memory studio" description={unavailableSectionMessage} />
      <AdminSectionPlaceholder id="gift-map" title="The Secret Gift Map" description="Create a journey first, then prepare its private gift hunt." />
      <AdminSectionPlaceholder id="settings" title="Settings" description={unavailableSectionMessage} />
    </>}
  </>
}

function StagePreview({ stage, onClose }: { stage: Stage; onClose: () => void }) {
  return <div className="dialog-backdrop stage-backdrop" role="dialog" aria-modal="true" aria-label={`${stage.title} preview`}>
    <section className="stage-dialog preview-dialog">
      <button className="dialog-close" onClick={onClose} aria-label="Close preview">×</button>
      <span className="eyebrow">RECIPIENT PREVIEW · CHAPTER {String(stage.number).padStart(2, '0')}</span>
      <h2>{stage.title}</h2><p className="stage-intro">{stage.description || stage.subtitle}</p>
      {stage.coverImageUrl && <img className="preview-image" src={stage.coverImageUrl} alt="Chapter cover" />}
      {stage.flyerUrl && <img className="preview-image" src={stage.flyerUrl} alt="Chapter flyer" />}
      {stage.instructionVideoUrl && <video className="preview-image" src={stage.instructionVideoUrl} controls playsInline />}
      {stage.letter?.heading && <section className="letter-card"><h3>{stage.letter.heading}</h3>{stage.letter.paragraphs?.map((paragraph, index) => <p key={index}>{paragraph}</p>)}</section>}
      {stage.quiz?.questions?.length ? <section className="quiz-area"><h3>Chapter quiz</h3>{stage.quiz.questions.map((question: any, index: number) => <p key={index}>{index + 1}. {question.prompt}</p>)}</section> : null}
      <p className="preview-requirements">{stage.requiredUploads || 0} recipient uploads · {stage.participantRequirement || 0} approved family participants · Creator review required</p>
      <small>This is a read-only content preview; recipient progress, consent, and quiz submissions are not simulated here.</small>
    </section>
  </div>
}

function Recipient() {
  const [data, setData] = useState<any>(null)
  const [error, setError] = useState('')
  const [selectedStage, setSelectedStage] = useState<Stage | null>(null)
  const refresh = useCallback(async () => {
    try { const { data } = await api.get('/recipient/journey'); setData(data); setError('') }
    catch (err: any) { setData(null); setError(err.response?.data?.message || 'Could not load this journey') }
  }, [])
  useEffect(() => { void refresh() }, [refresh])
  const stages: Stage[] = data?.stages || []
  const percent = stages.length ? Math.round(stages.filter(stage => stage.status === 'completed').length / stages.length * 100) : 0
  return <><div className="recipient-heading"><span className="eyebrow">YOUR JOURNEY</span><h1>Welcome, {data?.journey?.recipientName || getSession()?.name || 'beautiful soul'}.</h1><p>{data?.journey?.title || 'Your private story is being prepared.'}</p></div>
    {error && <div className="notice" role="alert">{error}</div>}
    {data && <>{data.journey.settings?.welcomeVideoUrl && <WelcomeVideo src={data.journey.settings.welcomeVideoUrl} />}<section className="journey-progress" id="journey-progress"><span>Journey progress</span><div><i style={{ width: `${percent}%` }} /></div><b>{percent}%</b></section>
      {data.journey._id && <RecipientGiftHunt journeyId={data.journey._id} />}
      {stages.length ? <section className="stage-grid">{stages.map((stage, index) => <motion.article className={`memory-card ${stage.status}`} key={stage._id} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.08 }}>
        <div className="card-art" style={stage.coverImageUrl ? { backgroundImage: `linear-gradient(0deg,rgba(0,0,0,.4),rgba(0,0,0,.08)),url("${stage.coverImageUrl}")`, backgroundSize: 'cover', backgroundPosition: 'center' } : undefined}><span>{String(stage.number).padStart(2, '0')}</span>{stage.status === 'locked' && <LockKeyhole />}</div><div className="card-copy"><span>CHAPTER {String(stage.number).padStart(2, '0')}</span><h2>{stage.title || 'A chapter awaits'}</h2><p>{stage.subtitle || (stage.status === 'locked' ? 'A secret, not yet revealed' : '')}</p>{stage.status === 'locked' ? <small>Completes the previous chapter</small> : <button className="text-gold" onClick={() => setSelectedStage(stage)}>{stage.status === 'completed' ? 'Revisit chapter' : 'Begin chapter'} <ArrowRight size={15} /></button>}{stage.latestSubmission && <small className="stage-review-status">Review: {stage.latestSubmission.status}</small>}</div>
      </motion.article>)}</section> : <p className="empty-state recipient-empty">Your creator is still preparing the chapters.</p>}
      {data.journey.finalRevealAvailable && <section className="final-reveal-invitation"><span className="eyebrow">A PRIVATE MOMENT, JUST FOR YOU</span><h2>Your final reveal is ready.</h2><Link className="gold-button" to="/recipient/final-reveal">Open your film <ArrowRight size={17} /></Link></section>}
      <MemoryGallery />
    </>}
    {selectedStage && data?.journey && <StageExperience stage={selectedStage} journeyId={data.journey._id} onClose={() => setSelectedStage(null)} onRefresh={refresh} />}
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
    <Route path="/" element={<Landing />} /><Route path="/login" element={<Login />} /><Route path="/forgot-password" element={<ForgotPassword />} /><Route path="/reset-password" element={<ResetPassword />} /><Route path="/setup" element={<SetupAdmin />} /><Route path="/invite/:token" element={<Invite />} />
    <Route path="/admin" element={<Protected role="admin"><Admin /></Protected>} />
    <Route path="/recipient" element={<Protected role="recipient"><Recipient /></Protected>} />
    <Route path="/recipient/final-reveal" element={<Protected role="recipient"><FinalReveal /></Protected>} />
    <Route path="*" element={<Navigate to="/" replace />} />
    </Routes></BrowserRouter>
  </></MotionConfig>
}
