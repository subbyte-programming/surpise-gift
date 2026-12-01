import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowDown, ArrowUp, Check, Copy, Eye, Plus, Save, Trash2, Upload, X } from 'lucide-react'
import { api } from './api'
import './StageStudio.css'

export type StageType = 'story' | 'quiz' | 'memory' | 'mixed'
export type ExperienceBlockType =
  | 'welcome_screen' | 'cinematic_intro' | 'romantic_letter' | 'story_timeline'
  | 'photo_gallery' | 'video_message' | 'memory_cards' | 'interactive_quiz'
  | 'question_answer' | 'family_messages' | 'family_photo_upload'
  | 'personal_video_upload' | 'secret_message' | 'countdown' | 'puzzle_challenge'
  | 'gift_reveal' | 'hidden_clue' | 'interactive_map' | 'audio_message'
  | 'special_animation' | 'chapter_rating' | 'completion_screen'
  | 'letter' | 'quiz' | 'memory' | 'image_gallery' | 'video_reveal' | 'audio_message'
  | 'riddle' | 'personal_wish' | 'family_message' | 'timeline'
  | 'hidden_envelope' | 'surprise_reveal' | 'content' | 'celebration'

export interface ExperienceBlock {
  id: string
  type: ExperienceBlockType
  title: string
  body: string
  enabled: boolean
  optional: boolean
  required: boolean
  config?: Record<string, unknown>
  ratingSettings?: Record<string, unknown>
}

export interface QuizQuestionDraft {
  id?: string
  title: string
  description: string
  prompt: string
  type: string
  options: string[]
  answer: unknown
  explanation: string
  difficulty: string
  timeLimit?: number
  marks: number
  hint: string
  incorrectMessage: string
  correctMessage: string
}

export interface StageDraft {
  title: string
  type: StageType
  subtitle: string
  description: string
  instructions: string
  completionMessage: string
  status: string
  participantRequirement: number
  requiredUploads: number
  letter: {
    heading: string
    greeting: string
    paragraphs: string[]
    highlights: string[]
    signature: string
    closing: string
    requiredReadingSeconds: number
    imageMedia?: string
    imageMediaId?: string
    imageUrl?: string
  }
  quiz: {
    questions: QuizQuestionDraft[]
    passingMarks: number
    maxAttempts: number
    enableHints: boolean
    shuffleQuestions: boolean
    completionMessage: string
  }
  memory: {
    recipientInstructions: string
    participantInstructions: string
    categories: { name: string; description: string }[]
    minimumPhotos: number
    minimumVideos: number
    maximumParticipants: number
    captionsRequired: boolean
    descriptionsRequired: boolean
    approvalRequired: boolean
    deadline: string
  }
  experience: {
    theme: 'midnight' | 'ivory' | 'rose' | 'lavender'
    accentColor: string
    typography: 'serif' | 'sans' | 'handwritten'
    transition: 'fade' | 'dissolve' | 'none'
    openingText: string
    estimatedMinutes: number
    blocks: ExperienceBlock[]
  }
  completionRules: {
    requireLetterRead: boolean
    requireQuizPassed: boolean
    requiredUploads: number
    minimumApprovedParticipants: number
    requireCreatorApproval: boolean
    requiredBlockIds: string[]
    ratingRequired: boolean
    ratingPrompt: string
    ratingSettings?: Record<string, unknown>
  }
  coverMedia?: string
  coverMediaId?: string
  coverImageUrl?: string
  flyerMedia?: string
  flyerMediaId?: string
  flyerUrl?: string
  instructionMedia?: string
  instructionMediaId?: string
  instructionVideoUrl?: string
  _id?: string
  number?: number
}

export interface StageStudioStage extends Omit<Partial<StageDraft>, 'letter' | 'quiz' | 'memory' | 'experience' | 'completionRules'> {
  title: string
  _id?: string
  type?: StageType
  letter?: Partial<StageDraft['letter']>
  quiz?: Partial<StageDraft['quiz']>
  memory?: Partial<StageDraft['memory']>
  experience?: Partial<StageDraft['experience']>
  completionRules?: Partial<StageDraft['completionRules']>
}

interface StageTemplate {
  _id: string
  name: string
  type: StageType
  archived?: boolean
  config: Partial<StageDraft>
  updatedAt?: string
}

interface UploadedAsset {
  _id: string
  secureUrl: string
}

interface StageStudioProps {
  initialStage: StageStudioStage | null
  onClose: () => void
  onSave: (draft: StageDraft, stageId?: string) => Promise<{ _id: string }>
  onUpload: (stageId: string, purpose: 'cover' | 'flyer' | 'instruction' | 'letter', file: File) => Promise<UploadedAsset>
  onGenerateChapterQR?: (stageId: string) => void
  uploadProgress: number | null
}

const TYPES: { id: StageType; title: string; subtitle: string; detail: string; icon: string; theme: StageDraft['experience']['theme'] }[] = [
  { id: 'story', title: 'Story / Letter', subtitle: 'A private note from the heart', detail: 'Compose a cinematic letter with personal paragraphs, highlights and a gentle reading moment.', icon: '✉', theme: 'rose' },
  { id: 'quiz', title: 'Quiz Challenge', subtitle: 'A playful little mystery', detail: 'Build a question-by-question challenge with private answers, hints and a personal result.', icon: '✦', theme: 'midnight' },
  { id: 'memory', title: 'Memory Collection', subtitle: 'Our people, our moments', detail: 'Invite photos, videos and family contributions into a consent-led private collection.', icon: '❋', theme: 'ivory' },
  { id: 'mixed', title: 'Mixed Experience', subtitle: 'A world of little surprises', detail: 'Arrange story, challenge, memory and reveal blocks into one continuous chapter.', icon: '✧', theme: 'lavender' }
]

const BLOCKS: { id: ExperienceBlockType; title: string; description: string }[] = [
  { id: 'welcome_screen', title: 'Welcome Screen', description: 'A cinematic opening message.' },
  { id: 'cinematic_intro', title: 'Cinematic Intro', description: 'A timed animated introduction.' },
  { id: 'romantic_letter', title: 'Romantic Letter', description: 'A deeply personal long-form letter.' },
  { id: 'story_timeline', title: 'Story Timeline', description: 'A sequence of meaningful moments.' },
  { id: 'photo_gallery', title: 'Photo Gallery', description: 'A private curated image gallery.' },
  { id: 'video_message', title: 'Video Message', description: 'A personal video reveal.' },
  { id: 'memory_cards', title: 'Memory Cards', description: 'Touchable cards containing memories.' },
  { id: 'interactive_quiz', title: 'Interactive Quiz', description: 'MCQ, true-false or multi-select activity.' },
  { id: 'question_answer', title: 'Question & Answer', description: 'A free-text personal response.' },
  { id: 'family_messages', title: 'Family Messages', description: 'Messages recorded by family members.' },
  { id: 'family_photo_upload', title: 'Family Photo Upload', description: 'Invite a loved one to upload a photo.' },
  { id: 'personal_video_upload', title: 'Personal Video Upload', description: 'Invite a private recipient video.' },
  { id: 'puzzle_challenge', title: 'Puzzle Challenge', description: 'A clue or puzzle before the next moment.' },
  { id: 'gift_reveal', title: 'Gift Reveal', description: 'Reveal a configured gift or next step.' },
  { id: 'hidden_clue', title: 'Hidden Clue', description: 'A clue revealed only when unlocked.' },
  { id: 'interactive_map', title: 'Interactive Map', description: 'An interactive journey map or location.' },
  { id: 'special_animation', title: 'Special Animation', description: 'Decorative particles or cinematic motion.' },
  { id: 'chapter_rating', title: 'Chapter Rating', description: 'Stars, emoji and favorite-part feedback.' },
  { id: 'completion_screen', title: 'Completion Screen', description: 'A personal chapter-complete celebration.' },
  { id: 'letter', title: 'Story / Letter', description: 'A personal note or long-form story.' },
  { id: 'quiz', title: 'Quiz Challenge', description: 'A question for the recipient.' },
  { id: 'memory', title: 'Memory Upload', description: 'Invite a photo, video or family contribution.' },
  { id: 'image_gallery', title: 'Image Gallery', description: 'Introduce a collection of private moments.' },
  { id: 'video_reveal', title: 'Video Reveal', description: 'Set up a personal video reveal.' },
  { id: 'audio_message', title: 'Audio Message', description: 'Add a spoken-message moment.' },
  { id: 'secret_message', title: 'Secret Message', description: 'Reveal a hidden note with a tap.' },
  { id: 'countdown', title: 'Countdown', description: 'Build anticipation for a date or reveal.' },
  { id: 'riddle', title: 'Riddle', description: 'Offer a clue before the next moment.' },
  { id: 'personal_wish', title: 'Personal Wish', description: 'Share a wish for the year ahead.' },
  { id: 'family_message', title: 'Family Message', description: 'Invite a contributor to share a greeting.' },
  { id: 'timeline', title: 'Interactive Timeline', description: 'Arrange meaningful moments in sequence.' },
  { id: 'hidden_envelope', title: 'Hidden Envelope', description: 'Open a sealed note with a simple interaction.' },
  { id: 'surprise_reveal', title: 'Surprise Reveal', description: 'Reveal a final message or next step.' },
  { id: 'content', title: 'Visual Content', description: 'Add a title, paragraph and optional instruction.' },
  { id: 'celebration', title: 'Final Celebration', description: 'Close this chapter with a personal message.' }
]

const QUESTION_TYPES = [
  ['multiple_choice', 'Multiple choice'],
  ['single_choice', 'Single choice'],
  ['true_false', 'True or false'],
  ['fill_blank', 'Fill in the blank'],
  ['short_answer', 'Short answer (creator review)'],
  ['image_based', 'Image-based question'],
  ['audio_based', 'Audio-based question'],
  ['guess_memory', 'Guess the memory'],
  ['arrange_events', 'Arrange the events'],
  ['match_pairs', 'Match the pairs'],
  ['emoji_guess', 'Emoji guess'],
  ['secret_code', 'Secret code'],
  ['riddle', 'Riddle'],
  ['multiple_correct', 'Multiple correct answers'],
  ['personality', 'Personality question (creator review)']
]

const emptyQuestion = (): QuizQuestionDraft => ({
  id: crypto.randomUUID(),
  title: '',
  description: '',
  prompt: '',
  type: 'multiple_choice',
  options: ['', ''],
  answer: '',
  explanation: '',
  difficulty: 'gentle',
  timeLimit: 0,
  marks: 1,
  hint: '',
  incorrectMessage: '',
  correctMessage: ''
})

const defaultDraft = (): StageDraft => ({
  title: '',
  type: 'story',
  subtitle: '',
  description: '',
  instructions: '',
  completionMessage: '',
  status: 'draft',
  participantRequirement: 0,
  requiredUploads: 0,
  letter: {
    heading: 'A letter for you',
    greeting: 'Dear you,',
    paragraphs: [''],
    highlights: [],
    signature: '',
    closing: '',
    requiredReadingSeconds: 20
  },
  quiz: {
    questions: [],
    passingMarks: 1,
    maxAttempts: 3,
    enableHints: true,
    shuffleQuestions: false,
    completionMessage: ''
  },
  memory: {
    recipientInstructions: '',
    participantInstructions: '',
    categories: [{ name: 'Our Beautiful Moments', description: '' }],
    minimumPhotos: 0,
    minimumVideos: 0,
    maximumParticipants: 20,
    captionsRequired: false,
    descriptionsRequired: false,
    approvalRequired: true,
    deadline: ''
  },
  experience: {
    theme: 'midnight',
    accentColor: '#c9a46a',
    typography: 'serif',
    transition: 'fade',
    openingText: '',
    estimatedMinutes: 5,
    blocks: []
  },
  completionRules: {
    requireLetterRead: false,
    requireQuizPassed: false,
    requiredUploads: 0,
    minimumApprovedParticipants: 0,
    requireCreatorApproval: true,
    requiredBlockIds: [],
    ratingRequired: false,
    ratingPrompt: 'What was your favorite part?',
    ratingSettings: {}
  }
})

function draftFromStage(stage: StageStudioStage | null): StageDraft {
  const defaults = defaultDraft()
  if (!stage) return defaults
  return {
    ...defaults,
    ...stage,
    type: stage.type || 'mixed',
    letter: { ...defaults.letter, ...stage.letter, paragraphs: stage.letter?.paragraphs?.length ? [...stage.letter.paragraphs] : [''], highlights: stage.letter?.highlights || [] },
    quiz: { ...defaults.quiz, ...stage.quiz, questions: (stage.quiz?.questions || []).map((question: any) => ({ ...emptyQuestion(), ...question, id: question.id || question._id || crypto.randomUUID(), options: question.options || [], answer: question.answer ?? '' })) },
    memory: { ...defaults.memory, ...stage.memory, categories: stage.memory?.categories?.length ? [...stage.memory.categories] : defaults.memory.categories },
    experience: { ...defaults.experience, ...stage.experience, blocks: (stage.experience?.blocks || []).map(block => ({ ...block })) },
    completionRules: {
      ...defaults.completionRules,
      ...stage.completionRules,
      requireLetterRead: stage.completionRules?.requireLetterRead ?? Boolean(stage.letter?.paragraphs?.length),
      requireQuizPassed: stage.completionRules?.requireQuizPassed ?? Boolean(stage.quiz?.questions?.length),
      requiredUploads: stage.completionRules?.requiredUploads ?? stage.requiredUploads ?? defaults.completionRules.requiredUploads,
      minimumApprovedParticipants: stage.completionRules?.minimumApprovedParticipants ?? stage.participantRequirement ?? defaults.completionRules.minimumApprovedParticipants,
      requiredBlockIds: stage.completionRules?.requiredBlockIds || [],
      ratingRequired: stage.completionRules?.ratingRequired ?? false,
      ratingPrompt: stage.completionRules?.ratingPrompt || defaults.completionRules.ratingPrompt,
      ratingSettings: stage.completionRules?.ratingSettings || {}
    },
    requiredUploads: stage.requiredUploads ?? defaults.requiredUploads,
    participantRequirement: stage.participantRequirement ?? defaults.participantRequirement,
    status: stage.status || defaults.status
  }
}

function configForTemplate(draft: StageDraft): Partial<StageDraft> {
  const letter = { ...draft.letter }
  delete letter.imageMedia
  delete letter.imageMediaId
  delete letter.imageUrl
  return {
    subtitle: draft.subtitle,
    description: draft.description,
    instructions: draft.instructions,
    completionMessage: draft.completionMessage,
    participantRequirement: draft.participantRequirement,
    requiredUploads: draft.requiredUploads,
    letter,
    quiz: draft.quiz,
    memory: draft.memory,
    experience: draft.experience,
    completionRules: draft.completionRules
  }
}

function moveItem<T>(items: T[], index: number, offset: -1 | 1) {
  const target = index + offset
  if (target < 0 || target >= items.length) return items
  const result = [...items]
  ;[result[index], result[target]] = [result[target], result[index]]
  return result
}

function StageStudio({ initialStage, onClose, onSave, onUpload, onGenerateChapterQR, uploadProgress }: StageStudioProps) {
  const [draft, setDraft] = useState(() => draftFromStage(initialStage))
  const [step, setStep] = useState(0)
  const [stageId, setStageId] = useState(initialStage?._id)
  const [templates, setTemplates] = useState<StageTemplate[]>([])
  const [templateError, setTemplateError] = useState('')
  const [templateName, setTemplateName] = useState('')
  const [templateToEdit, setTemplateToEdit] = useState<StageTemplate | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [discardPrompt, setDiscardPrompt] = useState(false)
  const [previewMode, setPreviewMode] = useState<'desktop' | 'mobile'>('desktop')
  const [revealedBlocks, setRevealedBlocks] = useState<string[]>([])
  const [dirty, setDirty] = useState(false)

  useEffect(() => {
    let active = true
    api.get('/admin/stage-templates')
      .then(({ data }) => { if (active) setTemplates(data.templates || []) })
      .catch((err: any) => { if (active) setTemplateError(err.response?.data?.message || 'Could not load experience templates.') })
    return () => { active = false }
  }, [])

  const currentType = TYPES.find(type => type.id === draft.type) || TYPES[0]
  const steps = ['Choose experience', 'Chapter identity', 'Build experience', 'Personalize', 'Completion rules', 'Preview', 'Save & publish']
  const visibleTemplates = useMemo(() => templates.filter(template => showArchived || !template.archived), [templates, showArchived])

  function update<K extends keyof StageDraft>(key: K, value: StageDraft[K]) {
    setDirty(true)
    setDraft(current => ({ ...current, [key]: value }))
  }

  function updateLetter<K extends keyof StageDraft['letter']>(key: K, value: StageDraft['letter'][K]) {
    setDirty(true)
    setDraft(current => ({ ...current, letter: { ...current.letter, [key]: value } }))
  }

  function updateQuiz<K extends keyof StageDraft['quiz']>(key: K, value: StageDraft['quiz'][K]) {
    setDirty(true)
    setDraft(current => ({ ...current, quiz: { ...current.quiz, [key]: value } }))
  }

  function updateMemory<K extends keyof StageDraft['memory']>(key: K, value: StageDraft['memory'][K]) {
    setDirty(true)
    setDraft(current => ({ ...current, memory: { ...current.memory, [key]: value } }))
  }

  function updateExperience<K extends keyof StageDraft['experience']>(key: K, value: StageDraft['experience'][K]) {
    setDirty(true)
    setDraft(current => ({ ...current, experience: { ...current.experience, [key]: value } }))
  }

  function updateCompletion<K extends keyof StageDraft['completionRules']>(key: K, value: StageDraft['completionRules'][K]) {
    setDirty(true)
    setDraft(current => ({ ...current, completionRules: { ...current.completionRules, [key]: value } }))
  }

  async function persist(status = draft.status) {
    if (!draft.title.trim()) throw new Error('Add a chapter title before saving.')
    if (draft.type === 'story' && !draft.letter.paragraphs.some(paragraph => paragraph.trim())) throw new Error('Add at least one letter paragraph to your Story chapter.')
    if (draft.type === 'quiz' && !draft.quiz.questions.length) throw new Error('Add at least one question to your Quiz chapter.')
    if (draft.type === 'mixed' && !draft.experience.blocks.some(block => block.enabled)) throw new Error('Add at least one enabled block to your Mixed chapter.')
    const completedDraft = {
      ...draft,
      status,
      requiredUploads: draft.completionRules.requiredUploads,
      participantRequirement: draft.completionRules.minimumApprovedParticipants,
      quiz: {
        ...draft.quiz,
        questions: draft.quiz.questions.map(question => ({
          ...question,
          id: undefined,
          options: question.options.filter(option => option.trim()),
          timeLimit: question.timeLimit || undefined
        }))
      }
    }
    setSaving(true)
    setError('')
    try {
      const saved = await onSave(completedDraft, stageId)
      setStageId(saved._id)
      setDirty(false)
      return saved
    } finally {
      setSaving(false)
    }
  }

  async function saveAndClose(status = draft.status) {
    try {
      await persist(status)
      onClose()
    } catch (err: any) {
      setError(err.response?.data?.message || err.message || 'Could not save this chapter.')
    }
  }

  async function uploadAsset(purpose: 'cover' | 'flyer' | 'instruction' | 'letter', file?: File) {
    if (!file) return
    const mimeMatches = purpose === 'instruction' ? file.type.startsWith('video/') : file.type.startsWith('image/')
    if (!mimeMatches) { setError(purpose === 'instruction' ? 'Choose a video file.' : 'Choose an image file.'); return }
    if (file.size > 100 * 1024 * 1024) { setError('Files must be 100 MB or smaller.'); return }
    setError('')
    try {
      let id = stageId
      if (!id) {
        const saved = await persist('draft')
        id = saved._id
      }
      const asset = await onUpload(id, purpose, file)
      setDirty(true)
      if (purpose === 'cover') setDraft(current => ({ ...current, coverMedia: asset._id, coverMediaId: asset._id, coverImageUrl: asset.secureUrl }))
      if (purpose === 'flyer') setDraft(current => ({ ...current, flyerMedia: asset._id, flyerMediaId: asset._id, flyerUrl: asset.secureUrl }))
      if (purpose === 'instruction') setDraft(current => ({ ...current, instructionMedia: asset._id, instructionMediaId: asset._id, instructionVideoUrl: asset.secureUrl }))
      if (purpose === 'letter') setDraft(current => ({ ...current, letter: { ...current.letter, imageMedia: asset._id, imageMediaId: asset._id, imageUrl: asset.secureUrl } }))
    } catch (err: any) {
      setError(err.response?.data?.message || err.message || 'Upload failed.')
    }
  }

  function applyTemplate(template: StageTemplate) {
    const base = draftFromStage({ ...draft, ...template.config, type: template.type })
    setDraft(current => ({
      ...base,
      title: current.title,
      status: current.status,
      _id: current._id,
      number: current.number,
      coverMedia: current.coverMedia,
      coverMediaId: current.coverMediaId,
      coverImageUrl: current.coverImageUrl,
      flyerMedia: current.flyerMedia,
      flyerMediaId: current.flyerMediaId,
      flyerUrl: current.flyerUrl,
      instructionMedia: current.instructionMedia,
      instructionMediaId: current.instructionMediaId,
      instructionVideoUrl: current.instructionVideoUrl,
      letter: {
        ...base.letter,
        imageMedia: current.letter.imageMedia,
        imageMediaId: current.letter.imageMediaId,
        imageUrl: current.letter.imageUrl
      }
    }))
    setDirty(true)
    setError('')
  }

  async function createTemplate() {
    if (!templateName.trim()) { setTemplateError('Name your template before saving.'); return }
    try {
      const { data } = await api.post('/admin/stage-templates', { name: templateName.trim(), type: draft.type, config: configForTemplate(draft) })
      setTemplates(current => [data.template, ...current])
      setTemplateName('')
      setTemplateError('')
    } catch (err: any) { setTemplateError(err.response?.data?.message || 'Could not save this template.') }
  }

  async function saveTemplateEdits() {
    if (!templateToEdit || !templateName.trim()) return
    try {
      const { data } = await api.patch(`/admin/stage-templates/${templateToEdit._id}`, {
        name: templateName.trim(), type: draft.type, config: configForTemplate(draft)
      })
      setTemplates(current => current.map(template => template._id === templateToEdit._id ? data.template : template))
      setTemplateToEdit(null)
      setTemplateName('')
      setTemplateError('')
    } catch (err: any) { setTemplateError(err.response?.data?.message || 'Could not update this template.') }
  }

  async function duplicateTemplate(template: StageTemplate) {
    try {
      const { data } = await api.post(`/admin/stage-templates/${template._id}/duplicate`)
      setTemplates(current => [data.template, ...current])
      setTemplateError('')
    } catch (err: any) { setTemplateError(err.response?.data?.message || 'Could not duplicate this template.') }
  }

  async function archiveTemplate(template: StageTemplate) {
    try {
      const { data } = await api.patch(`/admin/stage-templates/${template._id}`, { archived: !template.archived })
      setTemplates(current => current.map(item => item._id === template._id ? data.template : item))
      setTemplateError('')
    } catch (err: any) { setTemplateError(err.response?.data?.message || 'Could not update this template.') }
  }

  function closeStudio() {
    if (dirty) { setDiscardPrompt(true); return }
    onClose()
  }

  const advance = () => { setError(''); setStep(current => Math.min(steps.length - 1, current + 1)) }

  return <div className="dialog-backdrop studio-backdrop" role="dialog" aria-modal="true" aria-label="Chapter experience studio">
    <section className="stage-studio">
      <header className="studio-header">
        <div><span className="eyebrow">{initialStage ? `CHAPTER ${String(initialStage.number || '').padStart(2, '0')} · EXPERIENCE STUDIO` : 'YOUR PRIVATE CREATOR STUDIO'}</span><h2>{initialStage ? 'Shape this chapter' : 'Create a chapter'}</h2></div>
        <button type="button" className="studio-close" onClick={closeStudio} aria-label="Close chapter studio"><X size={20} /></button>
      </header>
      <nav className="studio-steps" aria-label="Chapter creation steps">
        {steps.map((label, index) => <button type="button" key={label} className={index === step ? 'active' : index < step ? 'complete' : ''} onClick={() => { setError(''); setStep(index) }} aria-current={index === step ? 'step' : undefined}><span>{index < step ? <Check size={12} /> : String(index + 1).padStart(2, '0')}</span>{label}</button>)}
      </nav>
      <div className="studio-body">
        {error && <p className="studio-error" role="alert">{error}</p>}
        <AnimatePresence mode="wait">
          <motion.div key={step} className="studio-step-content" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.18 }}>
            {step === 0 && <section className="studio-step">
              <span className="eyebrow">01 · CHOOSE THE EXPERIENCE</span><h3>What kind of chapter are you creating?</h3>
              <div className="experience-type-grid">{TYPES.map(type => <button type="button" key={type.id} className={`experience-type-card ${type.id} ${draft.type === type.id ? 'selected' : ''}`} onClick={() => { update('type', type.id); updateExperience('theme', type.theme) }} aria-pressed={draft.type === type.id}>
                <span className="experience-type-icon" aria-hidden="true">{type.icon}</span><span className="experience-type-title">{type.title}</span><span className="experience-type-subtitle">{type.subtitle}</span><small>{type.detail}</small><b>{draft.type === type.id ? 'Selected' : 'Choose this experience'}</b>
              </button>)}</div>
              <div className="template-shelf"><div className="template-shelf-heading"><div><span className="eyebrow">MY EXPERIENCE TEMPLATES</span><h3>Start with a saved design</h3></div><label className="template-archive-toggle"><input type="checkbox" checked={showArchived} onChange={event => setShowArchived(event.target.checked)} />Show archived</label></div>
                {templateError && <p className="studio-error" role="alert">{templateError}</p>}
                {visibleTemplates.length ? <div className="template-list">{visibleTemplates.map(template => <article className={`template-card ${template.archived ? 'archived' : ''}`} key={template._id}>
                  <div><b>{template.name}</b><small>{template.type} template{template.archived ? ' · archived' : ''}</small></div>
                  <div className="template-actions"><button type="button" onClick={() => applyTemplate(template)} disabled={Boolean(template.archived)}>Use</button><button type="button" onClick={() => { setTemplateToEdit(template); setTemplateName(template.name); applyTemplate(template) }} aria-label={`Edit ${template.name}`}>Edit</button><button type="button" onClick={() => void duplicateTemplate(template)} aria-label={`Duplicate ${template.name}`}><Copy size={14} /></button><button type="button" onClick={() => void archiveTemplate(template)} aria-label={template.archived ? `Restore ${template.name}` : `Archive ${template.name}`}>{template.archived ? 'Restore' : 'Archive'}</button></div>
                </article>)}</div> : <p className="studio-empty">Your saved experience templates will appear here. Save a chapter design to reuse it.</p>}
                <div className="template-save-row"><input aria-label="Template name" value={templateName} maxLength={100} onChange={event => setTemplateName(event.target.value)} placeholder="Name this reusable experience" /><button type="button" className="small-button" onClick={() => void (templateToEdit ? saveTemplateEdits() : createTemplate())}><Save size={14} />{templateToEdit ? 'Save template changes' : 'Save current design as template'}</button></div>
              </div>
            </section>}

            {step === 1 && <section className="studio-step">
              <span className="eyebrow">02 · CHAPTER IDENTITY</span><h3>Give this moment its own name</h3>
              <div className="studio-fields two-column">
                <label>Chapter title<input value={draft.title} maxLength={120} onChange={event => update('title', event.target.value)} placeholder="A little moment just for you" required /></label>
                <label>Subtitle<input value={draft.subtitle} maxLength={160} onChange={event => update('subtitle', event.target.value)} placeholder="A hint of what's waiting" /></label>
              </div>
              <label>Chapter description<textarea value={draft.description} maxLength={3000} rows={3} onChange={event => update('description', event.target.value)} placeholder="Set the scene for this chapter." /></label>
              <label>Opening introduction<textarea value={draft.experience.openingText} maxLength={2000} rows={3} onChange={event => updateExperience('openingText', event.target.value)} placeholder="A personal welcome before the experience begins." /></label>
              <label>Recipient instructions<textarea value={draft.instructions} maxLength={5000} rows={3} onChange={event => update('instructions', event.target.value)} placeholder="What should Arisha do in this chapter?" /></label>
              <div className="studio-media-grid">
                {([['cover', 'Chapter cover', draft.coverImageUrl, 'image/*'], ['flyer', 'Chapter illustration', draft.flyerUrl, 'image/*'], ['instruction', 'Instruction video', draft.instructionVideoUrl, 'video/mp4,video/quicktime,video/webm']] as const).map(([purpose, label, url, accept]) => <label className="studio-upload-card" key={purpose}><span><Upload size={16} />{label}</span><input type="file" accept={accept} onChange={event => { void uploadAsset(purpose, event.target.files?.[0]); event.currentTarget.value = '' }} disabled={uploadProgress !== null} />{url ? purpose === 'instruction' ? <video src={url} controls playsInline /> : <img src={url} alt={`${label} preview`} /> : <small>Private media · 100 MB maximum</small>}</label>)}
              </div>
              {uploadProgress !== null && <p className="studio-progress" role="status">Uploading to private storage: {uploadProgress}%</p>}
            </section>}

            {step === 2 && <section className={`studio-step build-${draft.type}`}>
              <span className="eyebrow">03 · BUILD THE {currentType.title.toUpperCase()}</span><h3>{currentType.subtitle}</h3>
              {draft.type === 'story' && <div className="story-builder studio-specialized">
                <div className="studio-panel-title"><span>LETTER COMPOSER</span><p>Write a warm, personal note. Each paragraph stays independently editable and can be reordered.</p></div>
                <label>Letter heading<input value={draft.letter.heading} maxLength={160} onChange={event => updateLetter('heading', event.target.value)} placeholder="A letter for you" /></label>
                <label>Opening greeting<input value={draft.letter.greeting} maxLength={160} onChange={event => updateLetter('greeting', event.target.value)} placeholder="Dear you," /></label>
                <div className="story-paragraphs">{draft.letter.paragraphs.map((paragraph, index) => <article className="story-paragraph" key={`paragraph-${index}`}><div className="story-paragraph-heading"><b>Paragraph {index + 1}</b><span><button type="button" disabled={index === 0} onClick={() => updateLetter('paragraphs', moveItem(draft.letter.paragraphs, index, -1))} aria-label="Move paragraph up"><ArrowUp size={14} /></button><button type="button" disabled={index === draft.letter.paragraphs.length - 1} onClick={() => updateLetter('paragraphs', moveItem(draft.letter.paragraphs, index, 1))} aria-label="Move paragraph down"><ArrowDown size={14} /></button><button type="button" onClick={() => updateLetter('paragraphs', draft.letter.paragraphs.filter((_, itemIndex) => itemIndex !== index))} aria-label="Delete paragraph"><Trash2 size={14} /></button></span></div><textarea value={paragraph} rows={3} maxLength={3000} onChange={event => updateLetter('paragraphs', draft.letter.paragraphs.map((item, itemIndex) => itemIndex === index ? event.target.value : item))} placeholder="Write one thought or memory." /></article>)}</div>
                <button type="button" className="small-button" onClick={() => updateLetter('paragraphs', [...draft.letter.paragraphs, ''])}><Plus size={14} />Add paragraph</button>
                <label>Highlighted lines <small>One per line</small><textarea value={draft.letter.highlights.join('\n')} rows={3} onChange={event => updateLetter('highlights', event.target.value.split('\n').map(line => line.trim()).filter(Boolean))} placeholder="A sentence you want to stand out." /></label>
                <label>Signature<input value={draft.letter.signature} maxLength={160} onChange={event => updateLetter('signature', event.target.value)} placeholder="With love, ..." /></label>
                <label>Closing message<textarea value={draft.letter.closing} maxLength={1000} rows={2} onChange={event => updateLetter('closing', event.target.value)} placeholder="A final line for the letter." /></label>
                <div className="studio-fields two-column"><label>Minimum reading time (seconds)<input type="number" min={0} max={3600} value={draft.letter.requiredReadingSeconds} onChange={event => updateLetter('requiredReadingSeconds', Number(event.target.value))} /></label><label>Letter illustration<input type="file" accept="image/*" onChange={event => { void uploadAsset('letter', event.target.files?.[0]); event.currentTarget.value = '' }} disabled={uploadProgress !== null} />{draft.letter.imageUrl && <img className="studio-inline-image" src={draft.letter.imageUrl} alt="Letter illustration" />}</label></div>
                <StoryMoments blocks={draft.experience.blocks} onChange={blocks => updateExperience('blocks', blocks)} />
              </div>}

              {draft.type === 'quiz' && <div className="quiz-builder studio-specialized">
                <div className="studio-panel-title"><span>QUIZ CHALLENGE BUILDER</span><p>Correct answers are only returned to the creator and stay on the server for grading.</p></div>
                <div className="studio-fields two-column">
                  <label>Passing marks<input type="number" min={0} value={draft.quiz.passingMarks} onChange={event => updateQuiz('passingMarks', Number(event.target.value))} /></label>
                  <label>Maximum attempts<input type="number" min={1} max={20} value={draft.quiz.maxAttempts} onChange={event => updateQuiz('maxAttempts', Number(event.target.value))} /></label>
                </div>
                <div className="studio-inline-options"><label><input type="checkbox" checked={draft.quiz.enableHints} onChange={event => updateQuiz('enableHints', event.target.checked)} />Enable hints</label><label><input type="checkbox" checked={draft.quiz.shuffleQuestions} onChange={event => updateQuiz('shuffleQuestions', event.target.checked)} />Randomize question order</label></div>
                <div className="question-list">{draft.quiz.questions.map((question, index) => <QuestionEditor key={question.id || index} question={question} index={index} count={draft.quiz.questions.length} update={next => updateQuiz('questions', draft.quiz.questions.map((item, itemIndex) => itemIndex === index ? next : item))} move={offset => updateQuiz('questions', moveItem(draft.quiz.questions, index, offset))} duplicate={() => updateQuiz('questions', [...draft.quiz.questions.slice(0, index + 1), { ...question, id: crypto.randomUUID() }, ...draft.quiz.questions.slice(index + 1)])} remove={() => updateQuiz('questions', draft.quiz.questions.filter((_, itemIndex) => itemIndex !== index))} />)}</div>
                <button type="button" className="small-button" onClick={() => updateQuiz('questions', [...draft.quiz.questions, emptyQuestion()])}><Plus size={14} />Add question</button>
                <label>Personalized result message<textarea value={draft.quiz.completionMessage} maxLength={1000} rows={2} onChange={event => updateQuiz('completionMessage', event.target.value)} placeholder="A warm note after the final answer." /></label>
              </div>}

              {draft.type === 'memory' && <div className="memory-builder studio-specialized">
                <div className="studio-panel-title"><span>MEMORY COLLECTION STUDIO</span><p>Shape a private collection around the people and moments that matter. Existing consent and approval checks remain enforced.</p></div>
                <label>Instructions for the recipient<textarea rows={3} maxLength={2000} value={draft.memory.recipientInstructions} onChange={event => updateMemory('recipientInstructions', event.target.value)} placeholder="A warm explanation of the memory activity." /></label>
                <label>Instructions for family participants<textarea rows={3} maxLength={2000} value={draft.memory.participantInstructions} onChange={event => updateMemory('participantInstructions', event.target.value)} placeholder="What should contributors share?" /></label>
                <div className="studio-fields three-column">
                  <label>Minimum photos<input type="number" min={0} max={20} value={draft.memory.minimumPhotos} onChange={event => updateMemory('minimumPhotos', Number(event.target.value))} /></label>
                  <label>Minimum videos<input type="number" min={0} max={20} value={draft.memory.minimumVideos} onChange={event => updateMemory('minimumVideos', Number(event.target.value))} /></label>
                  <label>Maximum participants<input type="number" min={0} max={100} value={draft.memory.maximumParticipants} onChange={event => updateMemory('maximumParticipants', Number(event.target.value))} /></label>
                </div>
                <div className="studio-inline-options"><label><input type="checkbox" checked={draft.memory.captionsRequired} onChange={event => updateMemory('captionsRequired', event.target.checked)} />Require captions</label><label><input type="checkbox" checked={draft.memory.descriptionsRequired} onChange={event => updateMemory('descriptionsRequired', event.target.checked)} />Require descriptions</label><label><input type="checkbox" checked={draft.memory.approvalRequired} onChange={event => updateMemory('approvalRequired', event.target.checked)} />Require creator approval</label></div>
                <label>Submission deadline<input type="datetime-local" value={draft.memory.deadline} onChange={event => updateMemory('deadline', event.target.value)} /></label>
                <div className="memory-categories"><div className="studio-panel-title"><span>MEMORY CATEGORIES</span><p>Give contributors clear, personal prompts.</p></div>{draft.memory.categories.map((category, index) => <div className="memory-category-row" key={`category-${index}`}><input aria-label={`Category ${index + 1} name`} value={category.name} maxLength={80} onChange={event => updateMemory('categories', draft.memory.categories.map((item, itemIndex) => itemIndex === index ? { ...item, name: event.target.value } : item))} placeholder="Category name" /><input aria-label={`Category ${index + 1} description`} value={category.description} maxLength={240} onChange={event => updateMemory('categories', draft.memory.categories.map((item, itemIndex) => itemIndex === index ? { ...item, description: event.target.value } : item))} placeholder="What belongs here?" /><button type="button" onClick={() => updateMemory('categories', draft.memory.categories.filter((_, itemIndex) => itemIndex !== index))} aria-label="Remove category"><Trash2 size={15} /></button></div>)}<button type="button" className="small-button" onClick={() => updateMemory('categories', [...draft.memory.categories, { name: '', description: '' }])}><Plus size={14} />Add category</button></div>
              </div>}

              {draft.type === 'mixed' && <MixedComposer blocks={draft.experience.blocks} onChange={blocks => updateExperience('blocks', blocks)} />}
            </section>}

            {step === 3 && <section className="studio-step">
              <span className="eyebrow">04 · PERSONALIZE</span><h3>Choose the atmosphere</h3>
              <div className="studio-theme-grid">{(['midnight', 'ivory', 'rose', 'lavender'] as const).map(theme => <button type="button" className={`theme-option ${theme} ${draft.experience.theme === theme ? 'selected' : ''}`} onClick={() => updateExperience('theme', theme)} key={theme} aria-pressed={draft.experience.theme === theme}><span>{theme === 'midnight' ? '✦' : theme === 'ivory' ? '✿' : theme === 'rose' ? '❋' : '✧'}</span><b>{theme[0].toUpperCase() + theme.slice(1)}</b></button>)}</div>
              <div className="studio-fields two-column">
                <label>Accent color<input type="color" value={draft.experience.accentColor} onChange={event => updateExperience('accentColor', event.target.value)} /></label>
                <label>Typography<select value={draft.experience.typography} onChange={event => updateExperience('typography', event.target.value as StageDraft['experience']['typography'])}><option value="serif">Elegant serif</option><option value="sans">Modern sans-serif</option><option value="handwritten">Handwritten accents</option></select></label>
                <label>Chapter transition<select value={draft.experience.transition} onChange={event => updateExperience('transition', event.target.value as StageDraft['experience']['transition'])}><option value="fade">Soft fade</option><option value="dissolve">Cinematic dissolve</option><option value="none">No motion</option></select></label>
                <label>Estimated experience (minutes)<input type="number" min={1} max={180} value={draft.experience.estimatedMinutes} onChange={event => updateExperience('estimatedMinutes', Number(event.target.value))} /></label>
              </div>
            </section>}

            {step === 4 && <section className="studio-step">
              <span className="eyebrow">05 · COMPLETION RULES</span><h3>Decide what completing this chapter means</h3>
              <p className="studio-copy">Keep the activity welcoming. Optional moments never block the journey; required moments are enforced by the server.</p>
              <div className="completion-rule-list">
                {draft.type === 'story' && <label><input type="checkbox" checked={draft.completionRules.requireLetterRead} onChange={event => updateCompletion('requireLetterRead', event.target.checked)} />Ask the recipient to mark the letter as read</label>}
                {draft.type === 'quiz' && <label><input type="checkbox" checked={draft.completionRules.requireQuizPassed} onChange={event => updateCompletion('requireQuizPassed', event.target.checked)} />Require a passing quiz score</label>}
                {(draft.type === 'memory' || draft.type === 'mixed') && <label className="completion-number">Required recipient uploads<input type="number" min={0} max={20} value={draft.completionRules.requiredUploads} onChange={event => { updateCompletion('requiredUploads', Number(event.target.value)); update('requiredUploads', Number(event.target.value)) }} /></label>}
                {(draft.type === 'memory' || draft.type === 'mixed') && <label className="completion-number">Approved family participants<input type="number" min={0} max={20} value={draft.completionRules.minimumApprovedParticipants} onChange={event => { updateCompletion('minimumApprovedParticipants', Number(event.target.value)); update('participantRequirement', Number(event.target.value)) }} /></label>}
                <label><input type="checkbox" checked={draft.completionRules.requireCreatorApproval} onChange={event => updateCompletion('requireCreatorApproval', event.target.checked)} />Require creator approval before the chapter is complete</label>
                <label><input type="checkbox" checked={draft.completionRules.ratingRequired} onChange={event => updateCompletion('ratingRequired', event.target.checked)} />Require chapter rating before continuing</label>
                {draft.completionRules.ratingRequired && <label>Rating prompt<input value={draft.completionRules.ratingPrompt} maxLength={300} onChange={event => updateCompletion('ratingPrompt', event.target.value)} /></label>}
                {draft.experience.blocks.filter(block => block.enabled).length > 0 && <div className="completion-rule-list"><b>Required blocks</b>{draft.experience.blocks.filter(block => block.enabled).map(block => <label key={block.id}><input type="checkbox" checked={draft.completionRules.requiredBlockIds.includes(block.id) || block.required} onChange={event => {
                  const selected = event.target.checked
                  updateCompletion('requiredBlockIds', selected
                    ? [...new Set([...draft.completionRules.requiredBlockIds, block.id])]
                    : draft.completionRules.requiredBlockIds.filter(id => id !== block.id))
                  updateExperience('blocks', draft.experience.blocks.map(item => item.id === block.id ? { ...item, required: selected, optional: !selected } : item))
                }} />{block.title || BLOCKS.find(item => item.id === block.type)?.title}</label>)}</div>}
              </div>
              <label>Completion message<textarea value={draft.completionMessage} maxLength={2000} rows={3} onChange={event => update('completionMessage', event.target.value)} placeholder="A personal message to close the chapter." /></label>
            </section>}

            {step === 5 && <section className="studio-step">
              <span className="eyebrow">06 · PREVIEW</span><h3>See the chapter as the recipient will</h3>
              <div className="preview-device-controls" role="group" aria-label="Preview viewport"><button type="button" className={previewMode === 'desktop' ? 'active' : ''} onClick={() => setPreviewMode('desktop')}>Desktop</button><button type="button" className={previewMode === 'mobile' ? 'active' : ''} onClick={() => setPreviewMode('mobile')}>Mobile</button></div>
              <div className={`studio-recipient-preview ${previewMode} theme-${draft.experience.theme}`} style={{ '--chapter-accent': draft.experience.accentColor } as CSSProperties}>
                <span className="eyebrow">CHAPTER {String(initialStage?.number || '01').padStart(2, '0')} · {currentType.title.toUpperCase()}</span>
                <h2>{draft.title || 'A chapter awaits'}</h2>{draft.subtitle && <p className="preview-subtitle">{draft.subtitle}</p>}
                {draft.experience.openingText && <p className="preview-opening">{draft.experience.openingText}</p>}
                {draft.type === 'story' && <article className="preview-letter"><h3>{draft.letter.heading || 'A letter for you'}</h3>{draft.letter.greeting && <p><em>{draft.letter.greeting}</em></p>}{draft.letter.paragraphs.filter(Boolean).map((paragraph, index) => <p key={index}>{paragraph}</p>)}{draft.letter.signature && <p className="preview-signature">{draft.letter.signature}</p>}</article>}
                {draft.type === 'quiz' && <article className="preview-challenge"><b>{draft.quiz.questions.length} question(s) · one moment at a time</b>{draft.quiz.questions.slice(0, 1).map((question, index) => <p key={index}>{question.prompt || 'Your first question appears here.'}</p>)}</article>}
                {draft.type === 'memory' && <article className="preview-memory"><b>Your private memory collection</b><p>{draft.memory.recipientInstructions || 'A place for the people and moments that matter.'}</p><small>{draft.memory.categories.length} categories · {draft.requiredUploads} requested uploads</small></article>}
                {draft.type === 'mixed' && draft.experience.blocks.filter(block => block.enabled).map((block, index) => <PreviewBlock key={block.id} block={block} index={index} revealed={revealedBlocks.includes(block.id)} onReveal={() => setRevealedBlocks(current => [...current, block.id])} />)}
                {draft.completionMessage && <p className="preview-completion">{draft.completionMessage}</p>}
                <button type="button" className="gold-button" onClick={() => setRevealedBlocks([])}><Eye size={14} />Reset preview interactions</button>
              </div>
              <p className="studio-copy">Preview is isolated: it does not save recipient progress, create a submission or change chapter status.</p>
            </section>}

            {step === 6 && <section className="studio-step">
              <span className="eyebrow">07 · SAVE AND PUBLISH</span><h3>Save this chapter when it feels right</h3>
              <div className="save-summary"><span className={`experience-type-icon ${draft.type}`}>{currentType.icon}</span><div><b>{draft.title || 'Untitled chapter'}</b><small>{currentType.title} · {draft.experience.estimatedMinutes} minute experience · {draft.experience.theme} theme</small></div></div>
              <label>Initial chapter state<select value={draft.status} disabled={draft.status === 'completed'} onChange={event => update('status', event.target.value)}><option value="draft">Save as draft</option><option value="locked">Keep locked</option><option value="active">Publish this chapter</option>{draft.status === 'completed' && <option value="completed">Completed</option>}</select></label>
              {draft.status === 'active' && !initialStage && <p className="studio-warning">Publishing may replace the currently active chapter. The server will confirm before changing its state.</p>}
              {initialStage?._id && onGenerateChapterQR && <button type="button" className="small-button" disabled={saving || dirty} title={dirty ? 'Save your chapter changes before creating its invitation.' : 'Create a private QR that opens this chapter.'} onClick={() => { if (initialStage?._id && onGenerateChapterQR) onGenerateChapterQR(initialStage._id) }}>Generate QR for this chapter</button>}
              <div className="studio-save-actions"><button type="button" className="small-button" disabled={saving || initialStage?.status === 'completed'} onClick={() => void saveAndClose('draft')}>{saving ? 'Saving…' : 'Save as draft'}</button><button type="button" className="gold-button" disabled={saving} onClick={() => void saveAndClose(draft.status)}>{saving ? 'Saving…' : draft.status === 'active' ? 'Save & publish' : initialStage ? 'Save chapter' : 'Save chapter'}</button></div>
              {stageId && <small className="studio-copy">This chapter is already saved as draft; attached private media is preserved if you leave now.</small>}
            </section>}
          </motion.div>
        </AnimatePresence>
      </div>
      <footer className="studio-footer">
        <button type="button" className="small-button" onClick={closeStudio}>Close studio</button>
        <div><span>{step + 1} of {steps.length}</span>{step > 0 && <button type="button" className="small-button" onClick={() => { setError(''); setStep(current => Math.max(0, current - 1)) }}>Back</button>}{step < steps.length - 1 && <button type="button" className="gold-button" onClick={advance}>Continue</button>}</div>
      </footer>
      {discardPrompt && <div className="studio-confirm-backdrop" role="alertdialog" aria-modal="true" aria-labelledby="discard-title"><section className="studio-confirm"><h3 id="discard-title">Leave this chapter studio?</h3><p>Unsaved edits will be discarded. Private media already attached to a saved draft will remain safe.</p><div><button type="button" className="small-button" onClick={() => setDiscardPrompt(false)}>Keep editing</button><button type="button" className="reject-button" onClick={onClose}>Discard edits</button></div></section></div>}
    </section>
  </div>
}

function StoryMoments({ blocks, onChange }: { blocks: ExperienceBlock[]; onChange: (blocks: ExperienceBlock[]) => void }) {
  const available = BLOCKS.filter(block => ['secret_message', 'countdown', 'riddle', 'personal_wish', 'hidden_envelope', 'surprise_reveal'].includes(block.id))
  return <section className="story-moments"><div className="studio-panel-title"><span>INTERACTIVE STORY MOMENTS</span><p>Add a tap-to-reveal note, riddle, wish or surprise ending. These interactions are local to this story and do not alter progress by themselves.</p></div>
    <div className="story-moment-list">{blocks.map((block, index) => <BlockEditor key={block.id} block={block} index={index} count={blocks.length} onChange={next => onChange(blocks.map((item, itemIndex) => itemIndex === index ? next : item))} onMove={offset => onChange(moveItem(blocks, index, offset))} onDuplicate={() => onChange([...blocks.slice(0, index + 1), { ...block, id: crypto.randomUUID() }, ...blocks.slice(index + 1)])} onRemove={() => onChange(blocks.filter((_, itemIndex) => itemIndex !== index))} />)}</div>
    <label className="block-add-label">Add an interactive moment<select value="" onChange={event => { const type = event.target.value as ExperienceBlockType; if (type) onChange([...blocks, { id: crypto.randomUUID(), type, title: BLOCKS.find(block => block.id === type)?.title || '', body: '', enabled: true, optional: true, required: false, config: {} }]) }}><option value="">Choose a moment…</option>{available.map(block => <option value={block.id} key={block.id}>{block.title}</option>)}</select></label>
  </section>
}

function MixedComposer({ blocks, onChange }: { blocks: ExperienceBlock[]; onChange: (blocks: ExperienceBlock[]) => void }) {
  const [draggedId, setDraggedId] = useState('')
  function addBlock(type: ExperienceBlockType) {
    onChange([...blocks, { id: crypto.randomUUID(), type, title: BLOCKS.find(block => block.id === type)?.title || '', body: '', enabled: true, optional: true, required: false, config: {} }])
  }
  function dropBlock(targetId: string) {
    if (!draggedId || draggedId === targetId) return
    const sourceIndex = blocks.findIndex(block => block.id === draggedId)
    const targetIndex = blocks.findIndex(block => block.id === targetId)
    if (sourceIndex < 0 || targetIndex < 0) return
    const reordered = [...blocks]
    const [moved] = reordered.splice(sourceIndex, 1)
    reordered.splice(targetIndex, 0, moved)
    onChange(reordered)
    setDraggedId('')
  }
  return <div className="mixed-composer studio-specialized">
    <div className="studio-panel-title"><span>CHAPTER EXPERIENCE COMPOSER</span><p>Arrange multiple moments into one continuous chapter. Blocks can be reordered, edited, disabled or marked optional.</p></div>
    <div className="mixed-block-list">{blocks.map((block, index) => <BlockEditor key={block.id} block={block} index={index} count={blocks.length} onChange={next => onChange(blocks.map((item, itemIndex) => itemIndex === index ? next : item))} onMove={offset => onChange(moveItem(blocks, index, offset))} onDuplicate={() => onChange([...blocks.slice(0, index + 1), { ...block, id: crypto.randomUUID() }, ...blocks.slice(index + 1)])} onRemove={() => onChange(blocks.filter((_, itemIndex) => itemIndex !== index))} draggable onDragStart={() => setDraggedId(block.id)} onDrop={() => dropBlock(block.id)} />)}</div>
    {!blocks.length && <p className="studio-empty">Your chapter is a blank canvas. Add its first experience block below.</p>}
    <label className="block-add-label">Add a chapter block<select value="" onChange={event => { const type = event.target.value as ExperienceBlockType; if (type) addBlock(type) }}><option value="">Choose a block…</option>{BLOCKS.map(block => <option value={block.id} key={block.id}>{block.title} — {block.description}</option>)}</select></label>
  </div>
}

function BlockEditor({ block, index, count, onChange, onMove, onDuplicate, onRemove, draggable = false, onDragStart, onDrop }: { block: ExperienceBlock; index: number; count: number; onChange: (block: ExperienceBlock) => void; onMove: (offset: -1 | 1) => void; onDuplicate: () => void; onRemove: () => void; draggable?: boolean; onDragStart?: () => void; onDrop?: () => void }) {
  const description = BLOCKS.find(item => item.id === block.type)?.description
  return <article className={`experience-block-editor ${block.enabled ? '' : 'disabled'}`} draggable={draggable} onDragStart={onDragStart} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); onDrop?.() }}>
    <header><span>{String(index + 1).padStart(2, '0')}</span><b>{BLOCKS.find(item => item.id === block.type)?.title || block.type}</b><div><button type="button" disabled={index === 0} onClick={() => onMove(-1)} aria-label="Move block up"><ArrowUp size={14} /></button><button type="button" disabled={index === count - 1} onClick={() => onMove(1)} aria-label="Move block down"><ArrowDown size={14} /></button><button type="button" onClick={onDuplicate} aria-label="Duplicate block"><Copy size={14} /></button><button type="button" onClick={onRemove} aria-label="Delete block"><Trash2 size={14} /></button></div></header>
    <small>{description}</small>
    <label>Block title<input value={block.title} maxLength={160} onChange={event => onChange({ ...block, title: event.target.value })} /></label>
    <label>Block content<textarea value={block.body} maxLength={5000} rows={3} onChange={event => onChange({ ...block, body: event.target.value })} placeholder="Write the moment or instructions for this block." /></label>
    <label>Block settings <small>JSON</small><textarea value={JSON.stringify(block.config || {}, null, 2)} rows={3} onChange={event => {
      try { onChange({ ...block, config: JSON.parse(event.target.value) }) } catch { /* Preserve the draft until JSON is valid. */ }
    }} placeholder="{}" /></label>
    <div className="studio-inline-options"><label><input type="checkbox" checked={block.enabled} onChange={event => onChange({ ...block, enabled: event.target.checked })} />Enabled</label><label><input type="checkbox" checked={block.optional} onChange={event => onChange({ ...block, optional: event.target.checked })} />Optional</label><label><input type="checkbox" checked={block.required} onChange={event => onChange({ ...block, required: event.target.checked, optional: !event.target.checked })} />Required for completion</label></div>
  </article>
}

function QuestionEditor({ question, index, count, update, move, duplicate, remove }: { question: QuizQuestionDraft; index: number; count: number; update: (question: QuizQuestionDraft) => void; move: (offset: -1 | 1) => void; duplicate: () => void; remove: () => void }) {
  const answerText = Array.isArray(question.answer) ? question.answer.join('\n') : typeof question.answer === 'string' ? question.answer : JSON.stringify(question.answer ?? '')
  return <article className="quiz-question-editor">
    <header><b>Question {index + 1}</b><div><button type="button" disabled={index === 0} onClick={() => move(-1)} aria-label="Move question up"><ArrowUp size={14} /></button><button type="button" disabled={index === count - 1} onClick={() => move(1)} aria-label="Move question down"><ArrowDown size={14} /></button><button type="button" onClick={duplicate} aria-label="Duplicate question"><Copy size={14} /></button><button type="button" onClick={remove} aria-label="Delete question"><Trash2 size={14} /></button></div></header>
    <label>Question title<input value={question.title} maxLength={120} onChange={event => update({ ...question, title: event.target.value })} placeholder="A little question" /></label>
    <label>Question prompt<textarea value={question.prompt} maxLength={1000} rows={2} onChange={event => update({ ...question, prompt: event.target.value })} placeholder="Ask a personal or playful question." /></label>
    <div className="studio-fields two-column"><label>Question style<select value={question.type} onChange={event => update({ ...question, type: event.target.value })}>{QUESTION_TYPES.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label><label>Difficulty<select value={question.difficulty} onChange={event => update({ ...question, difficulty: event.target.value })}><option value="gentle">Gentle</option><option value="playful">Playful</option><option value="mysterious">Mysterious</option></select></label></div>
    <label>Extra context<input value={question.description} maxLength={1000} onChange={event => update({ ...question, description: event.target.value })} placeholder="Optional image/audio clue description." /></label>
    {question.type !== 'short_answer' && question.type !== 'personality' && <label>Answer options <small>One option per line</small><textarea value={question.options.join('\n')} rows={3} onChange={event => update({ ...question, options: event.target.value.split('\n') })} placeholder={question.type === 'true_false' ? 'True\nFalse' : 'Option one\nOption two'} /></label>}
    <label>{['multiple_correct', 'arrange_events'].includes(question.type) ? 'Correct answers (one per line)' : 'Correct answer'}<textarea value={answerText} rows={['multiple_correct', 'arrange_events'].includes(question.type) ? 3 : 1} onChange={event => update({ ...question, answer: ['multiple_correct', 'arrange_events'].includes(question.type) ? event.target.value.split('\n') : event.target.value })} placeholder="Keep the answer private; recipients never receive it." /></label>
    <div className="studio-fields two-column"><label>Marks<input type="number" min={0} max={100} value={question.marks} onChange={event => update({ ...question, marks: Number(event.target.value) })} /></label><label>Time limit (seconds, 0 = none)<input type="number" min={0} max={3600} value={question.timeLimit} onChange={event => update({ ...question, timeLimit: Number(event.target.value) })} /></label></div>
    <label>Hint<input value={question.hint} maxLength={300} onChange={event => update({ ...question, hint: event.target.value })} placeholder="Optional clue" /></label>
    <div className="studio-fields two-column"><label>Explanation<input value={question.explanation} maxLength={600} onChange={event => update({ ...question, explanation: event.target.value })} /></label><label>Correct-answer message<input value={question.correctMessage} maxLength={240} onChange={event => update({ ...question, correctMessage: event.target.value })} /></label></div>
    <label>Incorrect-answer message<input value={question.incorrectMessage} maxLength={240} onChange={event => update({ ...question, incorrectMessage: event.target.value })} /></label>
  </article>
}

function PreviewBlock({ block, index, revealed, onReveal }: { block: ExperienceBlock; index: number; revealed: boolean; onReveal: () => void }) {
  const revealOnTap = ['secret_message', 'hidden_envelope', 'surprise_reveal', 'countdown'].includes(block.type)
  return <article className={`preview-experience-block ${block.type}`}>
    <small>MOMENT {String(index + 1).padStart(2, '0')} · {BLOCKS.find(item => item.id === block.type)?.title}</small>
    <h3>{block.title}</h3>
    {revealOnTap && !revealed ? <button type="button" className="small-button" onClick={onReveal}>Open this little surprise</button> : <p>{block.body || 'Your personal content appears here.'}</p>}
  </article>
}

export default StageStudio
