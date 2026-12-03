import { prisma } from '@/lib/prisma'
import { actAs } from '@/lib/actingUser'
import { extractFromImageBase64, extractFromPdfBuffer, extractFromText, extractPrompt, type ExtractedItinerary } from '@/lib/extractItinerary'
import { importedPlaces } from '@/lib/planImport'
import { importForUser } from '@/lib/inboxImport'
import { stableId } from '@/lib/inbox'
import { e164, sendText, sendTyping } from '@/lib/sendblue'
import { POST as askPlanner } from '@/app/api/testplan/chat/route'

// A text to Postcard's number (Sendblue's webhook, api/sendblue). LINK and a code from Settings links the number to an
// account; after that a question goes to the AI planner and its answer comes back by text, with a link to the chat in
// the app (Add all makes the trip there), and a forwarded booking, screenshot or list of places is imported like an
// email to their Postcard address.
export type IncomingText = { from_number?: string; content?: string; media_url?: string; is_outbound?: boolean; message_handle?: string; group_id?: string }

const log = (...parts: unknown[]) => console.log('[text]', ...parts)
// A planner chat carries on from text to text for this long; after that (or after "new trip") a text starts a new one.
const CHAT_HOURS = 6
const MAX_MEDIA_BYTES = 20 * 1024 * 1024

export async function handleText(event: IncomingText, origin: string) {
  if (event.is_outbound || event.group_id) return
  const from = e164(event.from_number ?? '')
  if (!from) return
  const text = (event.content ?? '').trim()
  const code = /^link\s+(\d{6})\b/i.exec(text)?.[1]
  if (code) return linkPhone(from, code)
  const user = await prisma.user.findUnique({ where: { phone: from }, select: { id: true } })
  if (!user) return void sendText(from, `Hi, this is Postcard! To plan trips by text, link this number first: in the Postcard app, open Settings, then Text Postcard. New to Postcard? ${origin}`)
  void sendTyping(from)
  if (event.media_url) return importMedia(user.id, from, event.media_url, event.message_handle ?? event.media_url, origin)
  if (!text) return
  // A pasted itinerary or list of places (long, or several lines) is imported; anything else is a question for the planner.
  if (text.length > 280 || text.split('\n').filter(line => line.trim()).length >= 4) {
    const imported = await importParts(user.id, from, [await extractFromText(text.slice(0, 40000), extractPrompt(true, []))], event.message_handle ?? text, origin)
    if (imported) return
  }
  return plan(user.id, from, text, origin)
}

async function linkPhone(from: string, code: string) {
  const user = await prisma.user.findFirst({ where: { phoneLinkCode: code, phoneLinkCodeExpires: { gt: new Date() } }, select: { id: true, name: true } })
  if (!user) return void sendText(from, 'That code has expired or isn’t right. Open Settings in Postcard, then Text Postcard, for a new one.')
  // One account per number: linking it here unlinks it from any other account.
  await prisma.$transaction([
    prisma.user.updateMany({ where: { phone: from, id: { not: user.id } }, data: { phone: null, phoneVerifiedAt: null } }),
    prisma.user.update({ where: { id: user.id }, data: { phone: from, phoneVerifiedAt: new Date(), phoneLinkCode: null, phoneLinkCodeExpires: null } }),
  ])
  log('linked a phone')
  const first = user.name?.split(/\s+/)[0]
  await sendText(from, `You’re all set${first ? `, ${first}` : ''}! Text me a trip you’re planning (“5 days in Mallorca with kids”), or send a booking confirmation, a screenshot or a list of places and I’ll add them to a trip. Save this number as Postcard.`)
}

// A photo, screenshot or PDF sent by text: read like an attachment emailed to their Postcard address.
async function importMedia(userId: string, from: string, url: string, handle: string, origin: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) }).catch(() => null)
  const type = response?.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? ''
  const buffer = response?.ok ? Buffer.from(await response.arrayBuffer()) : null
  if (!buffer || buffer.length > MAX_MEDIA_BYTES) return void sendText(from, 'I couldn’t open that file. Try a screenshot or a PDF under 20 MB.')
  const prompt = extractPrompt(true, [])
  const part = type.includes('pdf') ? await extractFromPdfBuffer(buffer, 'text.pdf', prompt)
    : /^image\/(jpeg|png|webp|gif|heic)$/.test(type) ? await extractFromImageBase64(buffer.toString('base64'), type === 'image/heic' ? 'image/jpeg' : type, prompt)
    : null
  if (!part) return void sendText(from, 'I can read screenshots, photos and PDFs. Send one of those, or paste the text.')
  if (!await importParts(userId, from, [part], handle, origin)) await sendText(from, 'I couldn’t find any hotels, restaurants or things to do in that. Send a booking confirmation or a list that names the places and their towns.')
}

async function importParts(userId: string, from: string, parts: ExtractedItinerary[], handle: string, origin: string) {
  const places = parts.flatMap(part => importedPlaces(part)).slice(0, 200)
  if (!places.length) return false
  const result = await importForUser(userId, parts, places, stableId(handle, 'text'))
  if (!result) { await sendText(from, 'Something went wrong adding those places. Please try again in a moment.'); return true }
  const { plan, created, checks } = result
  await sendText(from, [
    `Added ${places.length} ${places.length === 1 ? 'place' : 'places'} to ${created ? 'a new private trip, ' : ''}“${plan.title}”.`,
    checks.length ? `${checks.join(', ')} ${checks.length === 1 ? 'is' : 'are'} booked for a different day or time than your trip has; open it to choose which is right.` : '',
    `${origin}/plan/${plan.id}`,
  ].filter(Boolean).join('\n\n'))
  return true
}

type PlannerDone = { type: 'done'; chatId: string; reply: string; recommendations: { name: string; type: string }[]; ask?: { question: string; options: string[] } }

// A question for the AI planner, answered by text. The same chat carries on for a few hours, so a reply to its question
// ("July", "2 kids") continues it.
async function plan(userId: string, from: string, text: string, origin: string) {
  const fresh = /^(new|new trip|start over)\b/i.test(text)
  const recent = fresh ? null : await prisma.planChat.findFirst({ where: { userId, tripId: null, updatedAt: { gt: new Date(Date.now() - CHAT_HOURS * 3600_000) } }, orderBy: { updatedAt: 'desc' }, select: { id: true } })
  const message = fresh ? text.replace(/^(new trip|new|start over)[\s:,.-]*/i, '') || text : text
  const request = new Request(`${origin}/api/testplan/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId: recent?.id, message }) })
  const done = await actAs(userId, async () => {
    const response = await askPlanner(request)
    if (!response.ok || !response.body) return null
    // The planner streams a line per event; the last one, done (or error), carries the answer.
    let last: { type?: string; error?: string } | null = null, buffer = ''
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += value
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        const event = (() => { try { return JSON.parse(line) } catch { return null } })()
        if (event?.type === 'done' || event?.type === 'error') last = event
        else if (event?.type === 'ping') void sendTyping(from)
      }
    }
    return last
  }).catch(error => { log('planner failed', error instanceof Error ? error.message : error); return null })
  if (done?.type !== 'done') return void sendText(from, (done as { error?: string } | null)?.error ?? 'Postcard couldn’t answer right now. Please try again.')
  await sendText(from, plannerText(done as PlannerDone, origin))
}

const KINDS: [string, string][] = [['hotel', 'Stay'], ['food_drink', 'Eat'], ['activity', 'Do']]

function plannerText(done: PlannerDone, origin: string) {
  const reply = done.reply.replace(/\*\*(.+?)\*\*/g, '$1').replace(/^#+\s*/gm, '').trim()
  const picks = KINDS.map(([type, label]) => {
    const names = [...new Set(done.recommendations.filter(rec => rec.type === type).map(rec => rec.name))]
    return names.length ? `${label}: ${names.slice(0, 5).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''}` : ''
  }).filter(Boolean)
  const options = done.ask?.options?.length ? `(${done.ask.options.join(' · ')})` : ''
  return [
    reply,
    options,
    picks.join('\n'),
    picks.length ? `Open it in Postcard to add them to a trip: ${origin}/testplan?chat=${done.chatId}` : '',
  ].filter(Boolean).join('\n\n').slice(0, 2900)
}
