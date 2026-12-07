import { prisma } from '@/lib/prisma'
import { TEST_ACCOUNT_IDS } from '@/lib/hiddenAccounts'

// Postcard's email list in Resend, for Broadcasts (announcements to everyone): each account's email as a Resend contact,
// in the "Postcard users" segment. New sign-ups are added as they join (actions/auth, auth); Settings has a button for
// Josh to add everyone who joined before (copyUsersToEmailList). Resend handles unsubscribing; adding someone again
// never re-subscribes them.
const API = 'https://api.resend.com'
const SEGMENT = 'Postcard users'
const log = (...parts: unknown[]) => console.log('[email list]', ...parts)

// Test and app-review logins, and Apple's hidden "private relay" addresses (mail to those bounces unless Apple knows the
// sender), stay off the list.
export function belongsOnList(user: { id: string; email: string }) {
  const email = user.email.toLowerCase()
  return !TEST_ACCOUNT_IDS.includes(user.id) && !email.endsWith('@postcardtravel.app') && !email.endsWith('@privaterelay.appleid.com') && email !== 'jk@oberdere.com'
}

async function resend(path: string, init: RequestInit = {}) {
  const key = process.env.RESEND_API_KEY
  if (!key) throw new Error('RESEND_API_KEY is not set')
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(`${API}${path}`, { ...init, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15_000) })
    // Resend allows 10 requests a second: on too many, wait as long as it says and try again.
    if (response.status === 429 && attempt < 3) { await new Promise(done => setTimeout(done, 1000 * Number(response.headers.get('retry-after') || 1))); continue }
    return response
  }
}

let segmentId: string | null = null
async function postcardSegment() {
  if (segmentId) return segmentId
  const list = await (await resend('/segments')).json() as { data?: { id: string; name: string }[] }
  segmentId = list.data?.find(segment => segment.name === SEGMENT)?.id
    ?? (await (await resend('/segments', { method: 'POST', body: JSON.stringify({ name: SEGMENT }) })).json() as { id?: string }).id ?? null
  if (!segmentId) throw new Error('Could not find or make the Resend segment')
  return segmentId
}

// Adds one person (a contact, in the segment). Already a contact: just makes sure they're in the segment.
export async function addToEmailList(user: { id: string; email: string; name: string }) {
  if (!belongsOnList(user)) return 'skipped' as const
  const segment = await postcardSegment()
  const [first, ...rest] = user.name.trim().split(/\s+/)
  const created = await resend('/contacts', { method: 'POST', body: JSON.stringify({ email: user.email, first_name: first || undefined, last_name: rest.join(' ') || undefined }) })
  // An existing contact is refused here; that's fine (and keeps whether they unsubscribed).
  if (!created.ok && created.status >= 500) throw new Error(`Resend ${created.status}`)
  const joined = await resend(`/contacts/${encodeURIComponent(user.email)}/segments/${segment}`, { method: 'POST' })
  if (!joined.ok) throw new Error(`Resend ${joined.status}: ${(await joined.text()).slice(0, 200)}`)
  return 'added' as const
}

// A new account: added to the list, without ever holding up sign-up if Resend is slow or down.
export async function addNewAccount(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, name: true } })
  if (user) await addToEmailList(user).catch(error => log('new account not added', error instanceof Error ? error.message : error))
}

// Everyone who joined before: a batch at a time, oldest first, from after the last one done (the button calls again
// with `next` until it's done). About 150 people a batch keeps each call well inside the time a request may take.
export async function copyUsersBatch(after?: string) {
  const users = await prisma.user.findMany({ where: after ? { id: { gt: after } } : {}, orderBy: { id: 'asc' }, take: 150, select: { id: true, email: true, name: true } })
  let added = 0, skipped = 0, failed = 0
  for (const user of users) {
    const result = await addToEmailList(user).catch(error => { log('failed', error instanceof Error ? error.message : error); return 'failed' as const })
    if (result === 'added') added++; else if (result === 'skipped') skipped++; else failed++
    await new Promise(done => setTimeout(done, 250))
  }
  return { added, skipped, failed, next: users.length === 150 ? users.at(-1)!.id : null }
}

// A deleted account (or a spam one) comes off the list: its Resend contact is removed.
export async function removeFromEmailList(email: string) {
  if (!process.env.RESEND_API_KEY) return
  const response = await resend(`/contacts/${encodeURIComponent(email)}`, { method: 'DELETE' }).catch(() => null)
  if (response && !response.ok && response.status !== 404) log('remove failed', response.status)
}
