import { useCallback, useEffect, useRef, useState } from 'react'

type SaveFunction = (draft: any) => Promise<unknown>

export type AutosaveStatus = 'idle' | 'saving' | 'saved' | 'error'

export function useAutosave(journeyId: string, chapterId: string, blockId: string, draft: any, save: SaveFunction, delay = 800) {
  const [status, setStatus] = useState<AutosaveStatus>('idle')
  const timerRef = useRef<number | null>(null)
  const pendingRef = useRef(draft)
  const saveRef = useRef(save)
  saveRef.current = save

  const key = `draft:${journeyId}:${chapterId}:${blockId}`
  const flush = useCallback(async (attempt = 0): Promise<boolean> => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
    setStatus('saving')
    try {
      await saveRef.current(pendingRef.current)
      localStorage.removeItem(key)
      setStatus('saved')
      return true
    } catch {
      localStorage.setItem(key, JSON.stringify(pendingRef.current))
      if (attempt < 3) {
        await new Promise(resolve => window.setTimeout(resolve, 500 * (attempt + 1)))
        return flush(attempt + 1)
      }
      setStatus('error')
      return false
    }
  }, [key])

  useEffect(() => {
    pendingRef.current = draft
    localStorage.setItem(key, JSON.stringify(draft))
    if (timerRef.current) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => { void flush() }, delay)
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current)
    }
  }, [draft, delay, key, flush])

  useEffect(() => {
    const visibility = () => {
      if (document.visibilityState === 'hidden') void flush()
    }
    const beforeUnload = () => { void flush() }
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('beforeunload', beforeUnload)
    return () => {
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('beforeunload', beforeUnload)
    }
  }, [flush])

  const retry = useCallback(() => { void flush(0) }, [flush])
  return { status, retry, flush }
}
