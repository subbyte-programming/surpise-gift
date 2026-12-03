import { useEffect, useState, type ChangeEvent } from 'react'
import { Check, Heart, LockKeyhole, Sparkles, Star, Upload } from 'lucide-react'
import type { ChapterBlock } from '../api/recipientChapter'

type BlockProps = {
  block: ChapterBlock
  draft: any
  onChange: (draft: any) => void
  onComplete: () => void
  completeEnabled?: boolean
}

function useRequirement(onComplete: (draft: any) => void, draft: any, satisfied: boolean) {
  useEffect(() => { if (satisfied) onComplete(draft) }, [satisfied, draft, onComplete])
}

export function WelcomeBlock({ block, onComplete }: BlockProps) {
  return <section className="chapter-content-block welcome-block"><Sparkles /><span>WELCOME, ARISHA</span><h2>{block.title || 'A little surprise awaits'}</h2><p>{block.body}</p><button className="gold-button" type="button" onClick={onComplete}>Begin this moment</button></section>
}

export function CinematicIntroBlock({ block, onComplete }: BlockProps) {
  return <section className="chapter-content-block cinematic-block"><span>THE NEXT LITTLE MOMENT</span><h2>{block.title}</h2><p>{block.body}</p><button className="gold-button" type="button" onClick={onComplete}>Continue</button></section>
}

export function LetterBlock({ block, draft, onChange, onComplete }: BlockProps) {
  const text = typeof draft?.text === 'string' ? draft.text : ''
  const minimum = Number(block.config?.minimumLength || 0)
  return <section className="chapter-content-block letter-block"><span>FROM MY HEART</span><h2>{block.title}</h2><p className="chapter-letter-body">{block.body}</p>{!block.body && <textarea aria-label="Your letter draft" value={text} onChange={(event: ChangeEvent<HTMLTextAreaElement>) => onChange({ text: event.target.value })} placeholder="Write the little words you want to keep..." />}<small>{text.length ? `${text.length} characters safely saved` : ''}</small>{text.length >= minimum && <button className="gold-button" type="button" onClick={onComplete}>Mark letter complete</button>}</section>
}

export function StoryTimelineBlock({ block, onComplete }: BlockProps) {
  const items = Array.isArray(block.config?.items) ? block.config.items as string[] : []
  return <section className="chapter-content-block timeline-block"><span>OUR STORY</span><h2>{block.title}</h2><ol>{items.map((item, index) => <li key={index}><b>{String(index + 1).padStart(2, '0')}</b><span>{item}</span></li>)}</ol>{block.body && <p>{block.body}</p>}<button className="gold-button" type="button" onClick={onComplete}>Continue the story</button></section>
}

export function GalleryBlock({ block, onComplete }: BlockProps) {
  const images = Array.isArray(block.config?.images) ? block.config.images as string[] : []
  return <section className="chapter-content-block gallery-block"><h2>{block.title}</h2><div>{images.map((src, index) => <img src={src} alt={`${block.title} ${index + 1}`} key={index} />)}</div>{block.body && <p>{block.body}</p>}<button className="gold-button" type="button" onClick={onComplete}>Keep this memory</button></section>
}

export function VideoBlock({ block, onComplete }: BlockProps) {
  const src = typeof block.config?.src === 'string' ? block.config.src : ''
  return <section className="chapter-content-block video-block"><h2>{block.title}</h2>{src ? <video src={src} controls playsInline /> : <p>{block.body}</p>}<button className="gold-button" type="button" onClick={onComplete}>Continue</button></section>
}

export function MemoryCardsBlock({ block, onComplete }: BlockProps) {
  const cards = Array.isArray(block.config?.cards) ? block.config.cards as string[] : []
  return <section className="chapter-content-block memory-cards-block"><h2>{block.title}</h2><div>{cards.map((card, index) => <button type="button" key={index}>{card}</button>)}</div><button className="gold-button" type="button" onClick={onComplete}>Keep these memories</button></section>
}

export function QuizBlock({ block, draft, onChange, onComplete }: BlockProps) {
  const options = Array.isArray(block.config?.options) ? block.config.options as string[] : []
  const answer = typeof draft?.answer === 'string' ? draft.answer : ''
  const correct = typeof block.config?.answer === 'string' ? block.config.answer : ''
  const wrong = Boolean(correct && answer && answer !== correct)
  const multi = block.config?.mode === 'multi'
  const selected = Array.isArray(draft?.selected) ? draft.selected as string[] : []
  const satisfied = multi ? selected.length > 0 : Boolean(answer)
  useRequirement(onComplete, draft, false)
  return <section className="chapter-content-block quiz-block"><span>ONE LITTLE CHALLENGE</span><h2>{block.title}</h2><p>{block.body}</p>{multi ? <div className="quiz-options">{options.map(option => <button className={selected.includes(option) ? 'selected' : ''} type="button" key={option} onClick={() => onChange({ selected: selected.includes(option) ? selected.filter(item => item !== option) : [...selected, option] })}>{option}</button>)}</div> : <div className="quiz-options">{options.map(option => <button className={answer === option ? 'selected' : ''} type="button" key={option} onClick={() => onChange({ answer: option })}>{option}</button>)}</div>} {wrong && <p className="block-validation">Not quite—try that little clue one more time ❤️</p>} {satisfied && <button className="gold-button" type="button" onClick={onComplete}>Check my answer</button>}</section>
}

export function QABlock({ block, draft, onChange, onComplete }: BlockProps) {
  const text = typeof draft?.text === 'string' ? draft.text : ''
  return <section className="chapter-content-block qa-block"><span>A LITTLE QUESTION FOR YOU</span><h2>{block.title}</h2><p>{block.body}</p><textarea value={text} onChange={(event: ChangeEvent<HTMLTextAreaElement>) => onChange({ text: event.target.value })} placeholder="Your answer..." /><button className="gold-button" type="button" disabled={text.trim().length < Number(block.config?.minimumLength || 1)} onClick={onComplete}>Save my answer</button></section>
}

export function FamilyMessagesBlock({ block, onComplete }: BlockProps) {
  const messages = Array.isArray(block.config?.messages) ? block.config.messages as string[] : []
  return <section className="chapter-content-block family-messages-block"><h2>{block.title}</h2>{messages.map((message, index) => <blockquote key={index}>{message}</blockquote>)}<button className="gold-button" type="button" onClick={onComplete}>Feeling loved</button></section>
}

export function UploadBlock({ block, draft, onComplete }: BlockProps) {
  const status = draft?.status || null
  return <section className="chapter-content-block upload-block"><Upload /><h2>{block.title}</h2><p>{block.body || 'Choose a private photo or video.'}</p>{draft?.previewUrl && <img src={draft.previewUrl} alt="Private upload preview" />}<small>{status === 'pending' ? 'Waiting for approval' : status === 'approved' ? 'Approved ❤️' : ''}</small><button className="gold-button" type="button" onClick={onComplete} disabled={status !== 'approved' && status !== 'pending'}>{status ? 'Memory saved' : 'Upload in progress'}</button></section>
}

export const FamilyUploadBlock = UploadBlock
export const PersonalUploadBlock = UploadBlock

export function SecretMessageBlock({ block, draft, onChange, onComplete }: BlockProps) {
  const revealed = Boolean(draft?.revealed)
  return <section className="chapter-content-block secret-block"><LockKeyhole /><h2>{block.title}</h2>{revealed ? <><p>{block.body}</p><button className="gold-button" type="button" onClick={onComplete}>This secret is safe with me</button></> : <button className="gold-button" type="button" onClick={() => onChange({ revealed: true })}>Reveal the secret</button>}</section>
}

export function CountdownBlock({ block, onComplete }: BlockProps) {
  const [remaining, setRemaining] = useState('')
  useEffect(() => {
    const target = new Date(String(block.config?.targetDate || '')).getTime()
    if (!target) { setRemaining('A moment worth waiting for'); return }
    const tick = () => setRemaining(new Date(Math.max(0, target - Date.now())).toISOString().slice(11, 19))
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [block.config?.targetDate])
  return <section className="chapter-content-block countdown-block"><span>UNTIL OUR MOMENT</span><h2>{block.title}</h2><strong>{remaining}</strong><p>{block.body}</p><button className="gold-button" type="button" onClick={onComplete}>Keep waiting with me</button></section>
}

export function PuzzleBlock({ block, draft, onChange, onComplete }: BlockProps) {
  const answer = typeof draft?.answer === 'string' ? draft.answer : ''
  const correct = typeof block.config?.answer === 'string' ? block.config.answer : ''
  return <section className="chapter-content-block puzzle-block"><h2>{block.title}</h2><p>{block.body}</p><input value={answer} onChange={event => onChange({ answer: event.target.value })} placeholder="Your answer..." />{answer && answer !== correct && <p className="block-validation">A tiny clue is hiding—look again.</p>}<button className="gold-button" type="button" disabled={!answer || (Boolean(correct) && answer !== correct)} onClick={onComplete}>Unlock the next piece</button></section>
}

export function GiftRevealBlock({ block, onComplete }: BlockProps) {
  const highlights = Array.isArray(block.config?.highlights)
    ? block.config.highlights.filter((highlight): highlight is string => typeof highlight === 'string' && Boolean(highlight.trim()))
    : []
  const imageUrl = typeof block.config?.imageUrl === 'string' ? block.config.imageUrl : ''
  return <section className="chapter-content-block gift-reveal-block"><Heart /><h2>{block.title}</h2><p>{block.body}</p>{imageUrl && <img className="gift-reveal-image" src={imageUrl} alt={typeof block.config?.imageAlt === 'string' ? block.config.imageAlt : block.title} />}{highlights.length > 0 && <ul className="gift-reveal-highlights">{highlights.map((highlight, index) => <li key={`${index}-${highlight}`}>{highlight}</li>)}</ul>}<button className="gold-button" type="button" onClick={onComplete}>Open the reveal</button></section>
}

export function HiddenClueBlock({ block, draft, onChange, onComplete }: BlockProps) {
  const revealed = Boolean(draft?.revealed)
  return <section className="chapter-content-block hidden-clue-block"><h2>{block.title}</h2>{revealed ? <p>{block.body}</p> : <button className="gold-button" type="button" onClick={() => onChange({ revealed: true })}>Find the hidden clue</button>}<button className="text-gold" type="button" disabled={!revealed} onClick={onComplete}>Clue found <Check /></button></section>
}

export function InteractiveMapBlock({ block, onComplete }: BlockProps) {
  return <section className="chapter-content-block map-block"><h2>{block.title}</h2><p>{block.body}</p><button className="gold-button" type="button" onClick={onComplete}>Continue along the map</button></section>
}

export function AudioBlock({ block, onComplete }: BlockProps) {
  const src = typeof block.config?.src === 'string' ? block.config.src : ''
  return <section className="chapter-content-block audio-block"><h2>{block.title}</h2>{src ? <audio src={src} controls /> : <p>{block.body}</p>}<button className="gold-button" type="button" onClick={onComplete}>Let’s keep this moment</button></section>
}

export function AnimationBlock({ block, onComplete }: BlockProps) {
  return <section className="chapter-content-block animation-block"><Sparkles /><h2>{block.title}</h2><p>{block.body}</p><button className="gold-button" type="button" onClick={onComplete}>Continue</button></section>
}

export function ChapterRatingBlock({ block, draft, onChange, onComplete }: BlockProps) {
  const stars = Number(draft?.stars || 0)
  return <section className="chapter-content-block rating-block"><h2>{block.title || 'How did this little moment feel?'}</h2><p>{block.body || 'Leave one star for every feeling it gave you.'}</p><div className="star-rating">{[1, 2, 3, 4, 5].map(star => <button type="button" key={star} aria-label={`${star} stars`} onClick={() => onChange({ ...draft, stars: star })}><Star fill={star <= stars ? 'currentColor' : 'none'} /></button>)}</div><textarea value={draft?.feedback || ''} onChange={event => onChange({ ...draft, feedback: event.target.value })} placeholder="What was your favorite part?" /><button className="gold-button" type="button" disabled={stars < 1} onClick={onComplete}>Save my little rating</button></section>
}

export function CompletionScreenBlock({ block, onComplete }: BlockProps) {
  return <section className="chapter-content-block completion-block"><Sparkles /><h2>{block.title || 'One beautiful chapter completed, Arisha! ❤️'}</h2><p>{block.body}</p><button className="gold-button" type="button" onClick={onComplete}>Complete this chapter</button></section>
}
