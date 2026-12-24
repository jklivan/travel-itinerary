import { messageThreadHref } from './messageThread'

export function notificationText(kind: string, actor: string, trip: string) {
  // Trips and places that came in by email or from an AI assistant (lib/importNotice).
  if (kind === 'trip_imported') return `Your trip “${trip}” arrived in Postcard.`
  if (kind === 'places_imported') return `New places were added to “${trip}”.`
  if (kind === 'forum_reply') return `${actor} replied to your forum question.`
  if (kind === 'forum') return `${actor} posted in Ask your friends.`
  if (kind === 'message') return `${actor} sent you a private message.`
  if (kind === 'follow') return `${actor} started following you.`
  if (kind === 'published') return `${actor} posted a new trip: “${trip}”.`
  if (kind === 'planned_destination') return `${actor} just posted a trip to a place you’re planning: “${trip}”. See their picks.`
  if (kind === 'trip_invite') return `${actor} invited you to plan “${trip}” together.`
  if (kind === 'trip_joined') return `${actor} joined your trip “${trip}”.`
  if (kind === 'trip_tag') return `${actor} tagged you in “${trip}”. Add it to your trips?`
  if (kind === 'trip_tag_added') return `${actor} added your trip “${trip}” to their trips.`
  if (kind === 'trip_chat') return `${actor} wrote in the chat for “${trip}”.`
  return `${actor} ${kind === 'comment' ? 'commented on' : kind === 'like' ? 'liked' : 'saved'} your trip “${trip}”.`
}

export function notificationPath(itineraryId: string | null, kind: string, actorId?: string, questionId?: string | null) {
  if (kind === 'forum' || kind === 'forum_reply') return questionId ? `/explore/questions/${encodeURIComponent(questionId)}` : '/explore/questions'
  if (kind === 'message') return actorId ? messageThreadHref(actorId, itineraryId) : '/messages'
  if (kind === 'follow') return actorId ? `/user/${encodeURIComponent(actorId)}` : '/friends'
  if (!itineraryId) return '/notifications'
  // Group trips: an invite opens the join page; someone joining opens the plan.
  // Tags (#212): a tag opens the add-or-skip page; someone adding it opens your trip.
  if (kind === 'trip_invite' || kind === 'trip_tag') return `/join/${encodeURIComponent(itineraryId)}`
  if (kind === 'trip_tag_added') return `/itinerary/${encodeURIComponent(itineraryId)}`
  if (kind === 'trip_joined' || kind === 'trip_imported' || kind === 'places_imported') return `/plan/${encodeURIComponent(itineraryId)}`
  if (kind === 'trip_chat') return `/plan/${encodeURIComponent(itineraryId)}#trip-chat`
  // Someone reacting to your trip: open it as others see it (with its comments and likes). Your own trips otherwise
  // open in the planner; people's other trips ignore ?as=guest.
  const guest = ['comment', 'like', 'save'].includes(kind) ? '?as=guest' : ''
  return `/itinerary/${encodeURIComponent(itineraryId)}${guest}${kind === 'comment' ? '#comments' : ''}`
}

// A trip planned together is private while it's planned, but the people on it hear about it: an invite, someone
// joining, the trip chat (Justin got no alert for Jen's chat message, 12/24).
export const GROUP_TRIP_KINDS = ['trip_invite', 'trip_joined', 'trip_chat']
export function groupTripNotificationWhere(userId: string) {
  return { kind: { in: GROUP_TRIP_KINDS }, itinerary: { OR: [{ userId }, { members: { some: { userId, status: { in: ['invited', 'joined'] } } } }] } }
}

export function forumNotificationWhere(userId: string) {
  return { kind: 'forum', question: { author: { following: { some: { followingId: userId, status: 'accepted' } } } } }
}

export function forumReplyNotificationWhere(userId: string) {
  return { kind: 'forum_reply', questionReplyId: { not: null }, question: { authorId: userId } }
}
