import { api } from '../api'

export type ChapterBlock = {
  id: string
  type: string
  title: string
  body: string
  required: boolean
  optional?: boolean
  config?: Record<string, unknown>
  ratingSettings?: Record<string, unknown>
}

export type ChapterProgress = {
  status: string
  currentBlockId: string | null
  completedBlockIds: string[]
  draftResponses: Record<string, any>
  uploadRefs: Record<string, any>
  rating: number | null
  emoji: string | null
  favoritePart: string
  feedback: string
  lastSavedAt: string | null
}

export function getChapter(journeyId: string, chapterId: string) {
  return api.get(`/recipient/journeys/${journeyId}/chapters/${chapterId}`)
}

export function startChapter(journeyId: string, chapterId: string) {
  return api.post(`/recipient/journeys/${journeyId}/chapters/${chapterId}/start`)
}

export function saveChapterBlock(journeyId: string, chapterId: string, blockId: string, body: { draft: any; answers?: any; uploadRefs?: any[] }) {
  return api.patch(`/recipient/journeys/${journeyId}/chapters/${chapterId}/blocks/${blockId}`, body)
}

export function completeChapterBlock(journeyId: string, chapterId: string, blockId: string, draft?: any) {
  return api.post(`/recipient/journeys/${journeyId}/chapters/${chapterId}/blocks/${blockId}/complete`, { draft })
}

export function saveChapterUpload(journeyId: string, chapterId: string, body: { blockId: string; uploadId: string; cloudinaryId: string }) {
  return api.post(`/recipient/journeys/${journeyId}/chapters/${chapterId}/upload`, body)
}

export function rateChapter(journeyId: string, chapterId: string, body: { stars: number; emoji?: string; favoritePart?: string; feedback?: string }) {
  return api.post(`/recipient/journeys/${journeyId}/chapters/${chapterId}/rate`, body)
}

export function completeChapter(journeyId: string, chapterId: string) {
  return api.post(`/recipient/journeys/${journeyId}/chapters/${chapterId}/complete`)
}
