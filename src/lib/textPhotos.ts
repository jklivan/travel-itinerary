import { put } from '@vercel/blob'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { prisma } from '@/lib/prisma'

// Photos texted to Postcard that aren't bookings or lists of places (lib/textPostcard): kept in the person's text
// thread, as a "photo" turn, until the planner puts them on a place or a trip (add_photos, planner/tools/tripManage).
// Being mentioned there also keeps the file safe from the daily photo clean-up (lib/photoCleanup).
// seen: a text came with it or just after it (the planner was told about it); used: it's on a place or trip now.
type PhotoTurn = { role: 'photo'; url: string; at: string; seen?: boolean; used?: boolean }
// Photos older than this aren't what "add this photo" means any more.
const FRESH_MS = 24 * 3_600_000

const thread = (userId: string) => prisma.planChat.findFirst({ where: { userId, channel: 'text' }, orderBy: { createdAt: 'asc' }, select: { id: true, turns: true } })
const photoTurns = (turns: unknown) => (Array.isArray(turns) ? turns : []).filter((turn): turn is PhotoTurn => !!turn && typeof turn === 'object' && (turn as PhotoTurn).role === 'photo')

// Stored as a JPEG the app can show (iPhones send HEIC), then added to the thread in one step, so a photo that comes
// in while the planner is answering isn't lost when the planner saves.
export async function keepTextPhoto(threadId: string, buffer: Buffer, type: string) {
  const jpeg = await sharp(buffer).rotate().resize(2400, 2400, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer().catch(() => null)
  const blob = await put(`event-${randomUUID()}-text.${jpeg ? 'jpg' : type.split('/')[1] || 'jpg'}`, jpeg ?? buffer, { access: 'private', contentType: jpeg ? 'image/jpeg' : type })
  const turn: PhotoTurn = { role: 'photo', url: `/api/img?url=${encodeURIComponent(blob.url)}`, at: new Date().toISOString() }
  await prisma.$executeRaw`UPDATE "PlanChat" SET turns = turns || ${JSON.stringify([turn])}::jsonb, "updatedAt" = now() WHERE id = ${threadId}`
  return turn
}

// The photos they've texted lately that haven't gone anywhere yet, oldest first.
export async function waitingTextPhotos(userId: string) {
  const since = Date.now() - FRESH_MS
  return photoTurns((await thread(userId))?.turns).filter(turn => !turn.used && Date.parse(turn.at) > since).map(turn => turn.url)
}

// The latest photos texted in the last day, newest last, whether or not they've gone anywhere (read_photo reads them).
export async function recentTextPhotos(userId: string, count = 1) {
  const since = Date.now() - FRESH_MS
  return photoTurns((await thread(userId))?.turns).filter(turn => Date.parse(turn.at) > since).slice(-count).map(turn => turn.url)
}

// Sent on its own and nothing has dealt with it since (no text came with it, and it's the latest photo): time to ask
// where it goes.
export async function photoStillWaiting(userId: string, url: string) {
  const latest = photoTurns((await thread(userId))?.turns).at(-1)
  return latest?.url === url && !latest.seen && !latest.used
}

// A text that came with photos, or just after them: those photos are now the planner's to deal with. How many.
export async function claimRecentPhotos(userId: string, withinMs = 3 * 60_000) {
  const found = await thread(userId)
  if (!found || !Array.isArray(found.turns)) return 0
  const since = Date.now() - withinMs
  const fresh = photoTurns(found.turns).filter(turn => !turn.used && !turn.seen && Date.parse(turn.at) > since).map(turn => turn.url)
  if (fresh.length) await setOnPhotos(found.id, found.turns as PhotoTurn[], fresh, { seen: true })
  return fresh.length
}

async function setOnPhotos(threadId: string, turns: PhotoTurn[], urls: string[], change: Partial<PhotoTurn>) {
  await prisma.planChat.update({ where: { id: threadId }, data: { turns: turns.map(turn => turn?.role === 'photo' && urls.includes(turn.url) ? { ...turn, ...change } : turn) } })
}

export async function markTextPhotosUsed(userId: string, urls: string[]) {
  const found = await thread(userId)
  if (!found || !Array.isArray(found.turns)) return
  await setOnPhotos(found.id, found.turns as PhotoTurn[], urls, { used: true })
}
