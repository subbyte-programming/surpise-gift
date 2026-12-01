export type NotificationRole = 'admin' | 'recipient'

export interface NotificationLinkItem {
  type?: string
  title?: string
  link?: string
  destination?: {
    path?: string
    section?: string
    query?: Record<string, unknown>
  }
}

export const notificationTargets: Record<string, {
  role: NotificationRole
  path: string
  section?: string
}>

export function notificationHref(notification: NotificationLinkItem, role: NotificationRole): string
