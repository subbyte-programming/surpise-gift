import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { ArrowLeft, ArrowRight, RefreshCw } from 'lucide-react'
import {
  AnimationBlock, AudioBlock, ChapterRatingBlock, CinematicIntroBlock,
  CountdownBlock, CompletionScreenBlock, FamilyMessagesBlock, FamilyUploadBlock,
  GalleryBlock, GiftRevealBlock, HiddenClueBlock, InteractiveMapBlock,
  LetterBlock, MemoryCardsBlock, PersonalUploadBlock, PuzzleBlock,
  QABlock, QuizBlock, SecretMessageBlock, StoryTimelineBlock, UploadBlock,
  VideoBlock, WelcomeBlock
} from './blocks/ChapterBlocks'
import { api } from './api'
import { useAutosave, type AutosaveStatus } from './hooks/useAutosave'
import {
  completeChapter, completeChapterBlock, getChapter, rateChapter,
  saveChapterBlock, saveChapterUpload, startChapter,
  type ChapterBlock, type ChapterProgress
} from './api/recipientChapter'
import './cinematic-theme.css'
import ChapterCompleteScreen from './ChapterCompleteScreen'
import ChapterRatingScreen from './ChapterRatingScreen'
import NextChapterTransition from './NextChapterTransition'

function blockSatisfied(block: ChapterBlock, draft: any) {
  if (!block) return false
  if (!block.required && !block.config?.required) return true
  if (['family_photo_upload', 'personal_video_upload'].includes(block.type)) {
    return draft?.status === 'approved' || draft?.status === 'pending'
  }
  if (block.type === 'quiz' || block.type === 'interactive_quiz') {
    return Boolean(draft?.answer || draft?.selected?.length)
  }
  if (block.type === 'romantic_letter' || block.type === 'letter') {
    if (block.body?.trim()) return true
    const minimum = Number(block.config?.minimumLength || 1)
    return String(draft?.text || '').trim().length >= minimum
  }
  if (block.type === 'question_answer') {
    const minimum = Number(block.config?.minimumLength || 1)
    return String(draft?.text || '').trim().length >= minimum
  }
  if (block.type === 'secret_message' || block.type === 'hidden_clue') return Boolean(draft?.revealed)
  if (block.type === 'puzzle_challenge') return typeof draft?.answer === 'string' && draft.answer.trim().length > 0
  if (block.type === 'chapter_rating') return Number(draft?.stars || 0) >= 1
  if ([
    'welcome_screen', 'cinematic_intro', 'story_timeline', 'timeline',
    'photo_gallery', 'image_gallery', 'video_message', 'video_reveal',
    'memory_cards', 'family_messages', 'family_message', 'gift_reveal',
    'interactive_map', 'audio_message', 'special_animation',
    'completion_screen', 'celebration', 'countdown'
  ].includes(block.type)) return true
  if (typeof draft === 'object') return Object.keys(draft || {}).length > 0
  return typeof draft === 'string' ? draft.trim().length > 0 : Boolean(draft)
}

function SavePill({ status, retry }: { status: AutosaveStatus; retry: () => void }) {
  if (status === 'idle') return null
  if (status === 'error') return <button className="save-pill error" type="button" onClick={retry}><RefreshCw size={13} /> Couldn't save — Retry</button>
  return <span className={`save-pill ${status}`}>{status === 'saving' ? 'Saving your little moments...' : 'Safely saved ❤️'}</span>
}

export default function RecipientChapterPlayer() {
  const { journeyId = '', chapterId = '' } = useParams()
  const navigate = useNavigate()
  const reduceMotion = useReducedMotion()
  const [chapter, setChapter] = useState<{ _id: string; title: string; completionMessage?: string; completionRules?: any; ratingSettings?: any; blocks: ChapterBlock[] } | null>(null)
  const [progress, setProgress] = useState<ChapterProgress | null>(null)
  const [blockIndex, setBlockIndex] = useState(0)
  const [draft, setDraft] = useState<any>({})
  const [error, setError] = useState('')
  const [uploading, setUploading] = useState(false)
  const [loading, setLoading] = useState(true)
  const [phase, setPhase] = useState<'playing' | 'completing' | 'rating' | 'transition' | 'journeyComplete'>('playing')

  const blocks = chapter?.blocks || []
  const currentBlock = blocks[blockIndex]
  const draftKey = `draft:${journeyId}:${chapterId}:${currentBlock?.id || ''}`

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const { data } = await getChapter(journeyId, chapterId)
      await startChapter(journeyId, chapterId)
      setChapter(data.chapter)
      setProgress(data.progress)
      setPhase('playing')
      const loadedBlocks = data.chapter.blocks || []
      const resumeId = data.progress.currentBlockId
      const resumeIndex = loadedBlocks.findIndex((block: ChapterBlock) => block.id === resumeId)
      const nextIndex = resumeIndex >= 0 ? resumeIndex : 0
      setBlockIndex(nextIndex)
      const block = loadedBlocks[nextIndex]
      const localDraft = block ? localStorage.getItem(`draft:${journeyId}:${chapterId}:${block.id}`) : null
      const backendDraft = block ? data.progress.draftResponses?.[block.id] : undefined
      try { setDraft(localDraft ? JSON.parse(localDraft) : backendDraft || {}) } catch { setDraft(backendDraft || {}) }
      setError('')
    } catch (err: any) {
      const data = err.response?.data
      if (err.response?.status === 403 && data?.error === 'CHAPTER_LOCKED') {
        if (data.previousChapterId) {
          navigate(`/recipient/journey/${journeyId}/chapter/${data.previousChapterId}?locked=1`)
        } else {
          navigate(`/recipient?journeyId=${journeyId}&locked=1`)
        }
        return
      }
      setError(data?.message || 'This chapter is not available yet.')
    } finally {
      setLoading(false)
    }
  }, [journeyId, chapterId])

  useEffect(() => { void load() }, [load])

  const save = useCallback(async (nextDraft: any) => {
    if (!currentBlock) return
    await saveChapterBlock(journeyId, chapterId, currentBlock.id, { draft: nextDraft })
  }, [journeyId, chapterId, currentBlock])

  const { status, retry } = useAutosave(journeyId, chapterId, currentBlock?.id || '', draft, save)

  useEffect(() => {
    if (!chapter || blockIndex >= chapter.blocks.length) return
    const block = chapter.blocks[blockIndex]
    const localDraft = localStorage.getItem(`draft:${journeyId}:${chapterId}:${block.id}`)
    const backendDraft = progress?.draftResponses?.[block.id]
    try { setDraft(localDraft ? JSON.parse(localDraft) : backendDraft || {}) } catch { setDraft(backendDraft || {}) }
  }, [blockIndex, chapter, journeyId, chapterId, progress])

  const setBlockDraft = useCallback((nextDraft: any) => setDraft(nextDraft), [])

  const goToIndex = useCallback((index: number) => {
    localStorage.removeItem(draftKey)
    setBlockIndex(index)
  }, [draftKey])

  const nextBlock = useCallback(async () => {
    if (!chapter || !currentBlock) return
    try {
      const { data } = await completeChapterBlock(journeyId, chapterId, currentBlock.id, draft)
      if (data.nextBlockId) {
        const index = chapter.blocks.findIndex(block => block.id === data.nextBlockId)
        if (index >= 0) goToIndex(index)
      } else if (data.chapterComplete) {
        setPhase('completing')
      }
      setError('')
    } catch (err: any) {
      setError(err.response?.data?.message || 'Could not save this moment.')
    }
  }, [chapter, currentBlock, draft, journeyId, chapterId, goToIndex, navigate])

  const uploadFile = useCallback(async (file: File) => {
    if (!currentBlock) return
    setUploading(true)
    setError('')
    try {
      const signatureResponse = await api.post('/recipient/upload/signature', {
        journeyId, stageId: chapterId, purpose: 'memory'
      })
      const signature = signatureResponse.data
      const form = new FormData()
      form.append('file', file)
      form.append('timestamp', String(signature.timestamp))
      form.append('signature', signature.signature)
      form.append('folder', signature.folder)
      form.append('public_id', signature.publicId)
      form.append('type', signature.uploadType)
      form.append('allowed_formats', signature.allowedFormats)
      const resourceType = file.type.startsWith('video/') ? 'video' : 'image'
      const cloudResponse = await fetch(`https://api.cloudinary.com/v1_1/${signature.cloudName}/${resourceType}/upload`, { method: 'POST', body: form })
      const uploaded = await cloudResponse.json()
      if (!cloudResponse.ok) throw new Error(uploaded.error?.message || 'The private upload could not be completed.')
      const confirm = await api.post('/recipient/media/confirm', {
        journeyId, stageId: chapterId, publicId: signature.publicId,
        secureUrl: uploaded.secure_url, resourceType, purpose: 'memory',
        title: file.name
      })
      const result = await saveChapterUpload(journeyId, chapterId, {
        blockId: currentBlock.id,
        uploadId: confirm.data._id,
        cloudinaryId: signature.publicId
      })
      setDraft({ previewUrl: result.data.previewUrl, status: result.data.status, uploadId: confirm.data._id })
    } catch (err: any) {
      setError(err.response?.data?.message || err.message || 'Could not save the upload.')
    } finally {
      setUploading(false)
    }
  }, [journeyId, chapterId, currentBlock])

  const blockProps = {
    block: currentBlock,
    draft,
    onChange: setBlockDraft,
    onComplete: () => { void nextBlock() }
  }

  const continueAfterComplete = useCallback(() => {
    setPhase(chapter?.completionRules?.ratingRequired ? 'rating' : 'transition')
  }, [chapter])

  const submitRating = useCallback(async (value: { stars: number; emoji?: string; favoritePart?: string; feedback?: string }) => {
    await rateChapter(journeyId, chapterId, value)
    setPhase('transition')
  }, [journeyId, chapterId])

  const finishChapter = useCallback(async () => {
    try {
      const { data } = await completeChapter(journeyId, chapterId)
      if (data.journeyComplete) {
        navigate(`/recipient/journey/${journeyId}/celebration`)
        return
      }
      if (data.nextChapterId) {
        navigate(`/recipient/journey/${journeyId}/chapter/${data.nextChapterId}`)
        setPhase('playing')
        return
      }
      throw 'Something went wrong — going back ❤️'
    } catch (err: any) {
      if (err?.response?.status === 400) {
        const missing = err.response.data?.missing || []
        if (missing.includes('rating')) throw 'One tiny thing first — we still need your rating ❤️'
        if (missing.includes('upload-approval')) throw 'Your upload is waiting for approval ❤️'
        throw 'A few little moments still need to be finished ❤️'
      }
      if (err?.response?.status === 403) throw 'Something went wrong — going back ❤️'
      throw err
    }
  }, [journeyId, chapterId, navigate])

  const renderer = useMemo(() => {
    if (!currentBlock) return null
    const map: Record<string, any> = {
      welcome_screen: WelcomeBlock, cinematic_intro: CinematicIntroBlock,
      romantic_letter: LetterBlock, letter: LetterBlock,
      story_timeline: StoryTimelineBlock, timeline: StoryTimelineBlock,
      photo_gallery: GalleryBlock, image_gallery: GalleryBlock,
      video_message: VideoBlock, video_reveal: VideoBlock,
      memory_cards: MemoryCardsBlock,
      interactive_quiz: QuizBlock, quiz: QuizBlock,
      question_answer: QABlock,
      family_messages: FamilyMessagesBlock, family_message: FamilyMessagesBlock,
      family_photo_upload: FamilyUploadBlock, memory: FamilyUploadBlock,
      personal_video_upload: PersonalUploadBlock,
      secret_message: SecretMessageBlock, hidden_envelope: SecretMessageBlock,
      countdown: CountdownBlock, puzzle_challenge: PuzzleBlock, riddle: PuzzleBlock,
      gift_reveal: GiftRevealBlock, hidden_clue: HiddenClueBlock,
      interactive_map: InteractiveMapBlock, audio_message: AudioBlock,
      special_animation: AnimationBlock, chapter_rating: ChapterRatingBlock,
      completion_screen: CompletionScreenBlock, celebration: CompletionScreenBlock
    }
    const Renderer = map[currentBlock.type] || UploadBlock
    return <Renderer {...blockProps} />
  }, [currentBlock, draft])

  if (loading) return <main className="chapter-player"><p className="chapter-loading">Preparing your private moment...</p></main>
  if (error && !chapter) return <main className="chapter-player"><p className="chapter-error" role="alert">{error}</p></main>

  if (phase === 'completing') {
    return <main className="chapter-player"><ChapterCompleteScreen chapterTitle={chapter?.title || 'This beautiful chapter'} message={chapter?.completionMessage} onContinue={continueAfterComplete} /></main>
  }
  if (phase === 'rating') {
    return <main className="chapter-player"><ChapterRatingScreen settings={chapter?.completionRules?.ratingSettings || chapter?.completionRules?.ratingSettings || undefined} onSubmit={submitRating} /></main>
  }
  if (phase === 'transition') {
    return <main className="chapter-player"><NextChapterTransition lastChapter={false} onNext={finishChapter} /></main>
  }
  if (phase === 'journeyComplete') {
    return <main className="chapter-player"><section className="chapter-phase-screen transition-phase"><span>YOUR JOURNEY IS COMPLETE</span><h1>Your final surprise is coming ❤️</h1><button className="gold-button" type="button" onClick={() => navigate(`/recipient?journeyId=${journeyId}&completed=1`)}>Return to my journeys</button></section></main>
  }

  const satisfied = blockSatisfied(currentBlock, draft)

  return <main className="chapter-player">
    <header className="chapter-player-header">
      <button type="button" className="chapter-back" onClick={() => navigate(`/recipient?journeyId=${journeyId}`)}><ArrowLeft /> Back to journey</button>
      <SavePill status={status} retry={retry} />
    </header>
    {error && <p className="chapter-error" role="alert">{error}</p>}
    {['family_photo_upload', 'personal_video_upload', 'memory'].includes(currentBlock?.type) && <label className="chapter-upload-control"><input type="file" accept="image/*,video/*" disabled={uploading} onChange={event => { const file = event.target.files?.[0]; if (file) void uploadFile(file); event.currentTarget.value = '' }} /><span>{uploading ? 'Uploading privately...' : 'Choose a private photo or video'}</span></label>}
    <AnimatePresence mode="wait">
      <motion.section key={currentBlock?.id} initial={reduceMotion ? false : { opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} exit={reduceMotion ? undefined : { opacity: 0, y: -12 }} transition={{ duration: 0.32 }}>
        {renderer}
      </motion.section>
    </AnimatePresence>
    {blocks.length > 0 && <footer className="chapter-player-footer"><small>{blockIndex + 1} of {blocks.length}</small><button className="gold-button" type="button" disabled={!satisfied} onClick={() => void nextBlock()}>{blockIndex === blocks.length - 1 ? 'Complete chapter' : 'Next little moment'} <ArrowRight /></button></footer>}
  </main>
}
