import { createHash } from 'node:crypto'

// Tagging who went with you on a trip you've been on (#212). A tag is a TripMember with status "tagged" until they
// answer: "added" (they got their own private copy of the trip, at this id) or "declined". Tagged people never get
// to change your trip; group-trip code only looks at "invited" and "joined".
export const taggedCopyId = (userId: string, tripId: string) => `tagged-${createHash('sha256').update(JSON.stringify([userId, tripId])).digest('hex').slice(0, 40)}`
