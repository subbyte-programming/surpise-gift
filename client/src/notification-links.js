export const notificationTargets = {
  chapter_unlocked: { role: 'recipient', path: '/recipient', section: 'journey-progress' },
  gift_discovery_result: { role: 'recipient', path: '/recipient', section: 'gift-hunt' },
  gift_discovery_review: { role: 'admin', path: '/admin', section: 'gift-map' },
  invitation_scanned: { role: 'admin', path: '/admin', section: 'qr' },
  recipient_verified: { role: 'admin', path: '/admin', section: 'recipients' },
  welcome_video_completed: { role: 'admin', path: '/admin', section: 'recipients' },
  submission_approved: { role: 'recipient', path: '/recipient', section: 'journey-progress' },
  submission_submitted: { role: 'admin', path: '/admin', section: 'submissions' },
  submission_review: { role: 'recipient', path: '/recipient', section: 'journey-progress' },
  letter_read: { role: 'admin', path: '/admin', section: 'letters-quizzes' },
  quiz_submitted: { role: 'admin', path: '/admin', section: 'submissions' },
  quiz_review: { role: 'recipient', path: '/recipient', section: 'journey-progress' },
  participant_registered: { role: 'admin', path: '/admin', section: 'participants' },
  participant_review: { role: 'recipient', path: '/recipient', section: 'journey-progress' },
  help_request: { role: 'admin', path: '/admin', section: 'help-requests' },
  help_reply: { role: 'recipient', path: '/recipient', section: 'help-request' },
  help_resolved: { role: 'recipient', path: '/recipient', section: 'help-request' },
  final_reveal_ready: { role: 'recipient', path: '/recipient/final-reveal' }
}

const notificationSections = {
  admin: new Set(['overview', 'journeys', 'letters-quizzes', 'qr', 'recipients', 'participants', 'media-gallery', 'submissions', 'final-film', 'gift-map', 'settings', 'help-requests']),
  recipient: new Set(['journey-progress', 'gift-hunt', 'help-request'])
}

const adminSectionPaths = {
  overview: '/admin/overview',
  journeys: '/admin/journeys',
  'letters-quizzes': '/admin/letters-quizzes',
  qr: '/admin/qr',
  recipients: '/admin/recipients',
  participants: '/admin/family-memories',
  'media-gallery': '/admin/media-gallery',
  submissions: '/admin/submissions',
  'final-film': '/admin/final-film',
  'gift-map': '/admin/gift-map',
  settings: '/admin/settings',
  'help-requests': '/admin/help-requests'
}

function legacyNotificationType(title) {
  const titleLower = title.toLowerCase()
  const legacyTitles = [
    [/chapter is unlocked/, 'chapter_unlocked'],
    [/gift discovery (was approved|needs another try)/, 'gift_discovery_result'],
    [/gift discovery needs review/, 'gift_discovery_review'],
    [/invitation scanned/, 'invitation_scanned'],
    [/recipient verified/, 'recipient_verified'],
    [/welcome video completed/, 'welcome_video_completed'],
    [/your moment was approved/, 'submission_approved'],
    [/moment was approved|submission needs another try/, 'submission_review'],
    [/chapter was submitted/, 'submission_submitted'],
    [/letter was marked as read/, 'letter_read'],
    [/quiz was submitted/, 'quiz_submitted'],
    [/family participant registered/, 'participant_registered'],
    [/family memory was approved|family memory needs another try/, 'participant_review'],
    [/quiz answer approved|quiz answer needs another try/, 'quiz_review'],
    [/recipient asked for help/, 'help_request'],
    [/creator replied/, 'help_reply'],
    [/help request was resolved/, 'help_resolved'],
    [/final reveal is ready/, 'final_reveal_ready']
  ]
  return legacyTitles.find(([pattern]) => pattern.test(titleLower))?.[1]
}

export function notificationHref(notification, role) {
  const type = notification.type || legacyNotificationType(notification.title || '')
  const target = notificationTargets[type]
  if (target?.role === role) {
    const destinationPath = role === 'admin' && target.section
      ? adminSectionPaths[target.section] || target.path
      : target.path
    const stored = notification.destination
    const destinationIsValid = stored?.path === target.path && stored?.section === target.section
    const queryData = destinationIsValid && stored.query && typeof stored.query === 'object' ? stored.query : {}
    const fallbackQuery = {
      journeyId: notification.journey,
      recordId: notification.relatedRecordId,
      stageId: notification.stage,
      recipientId: notification.relatedUser
    }
    const params = new URLSearchParams()
    for (const key of ['journeyId', 'recordId', 'stageId', 'recipientId', 'invitationId', 'giftId', 'messageId']) {
      const source = queryData[key] || fallbackQuery[key]
      const value = typeof source === 'string' ? source : source?._id
      if (typeof value === 'string' && /^[a-f\d]{24}$/i.test(value)) params.set(key, value)
    }
    if (type) params.set('notificationType', type)
    if (target.section) {
      params.set('section', target.section)
      return `${destinationPath}?${params.toString()}#${target.section}`
    }
    return `${destinationPath}${params.toString() ? `?${params.toString()}` : ''}`
  }

  const legacyLink = notification.link
  if (typeof legacyLink === 'string') {
    try {
      const parsed = new URL(legacyLink, window.location.origin)
      const rolePath = role === 'admin' ? '/admin' : '/recipient'
      const allowedFinalReveal = role === 'recipient' && parsed.pathname === '/recipient/final-reveal'
      if (parsed.origin === window.location.origin && (parsed.pathname === rolePath || allowedFinalReveal)) {
        const sections = notificationSections[role]
        const section = parsed.hash.slice(1)
        if (allowedFinalReveal) return '/recipient/final-reveal'
        if (sections.has(section)) {
          const destinationPath = role === 'admin' ? adminSectionPaths[section] || rolePath : rolePath
          return `${destinationPath}?section=${encodeURIComponent(section)}#${section}`
        }
        return rolePath
      }
    } catch {
      return role === 'admin' ? '/admin/overview' : '/recipient#journey-progress'
    }
  }
  return role === 'admin' ? '/admin/overview' : '/recipient#journey-progress'
}
