import { prisma } from '@/lib/prisma'
import { actAs } from '@/lib/actingUser'
import { extractFromImageBase64, extractFromPdfBuffer, extractFromText, extractPrompt, type ExtractedItinerary } from '@/lib/extractItinerary'
import { importedPlaces } from '@/lib/planImport'
import { importForUser } from '@/lib/inboxImport'
import { stableId } from '@/lib/inbox'
import { e164, sendText, sendTyping } from '@/lib/sendblue'
import { POST as askPlanner } from '@/app/api/testplan/chat/route'
import Anthropic from '@anthropic-ai/sdk'
import { TOOLS, callTool } from '@/lib/mcpTools'
import { importIntoPlan } from '@/actions/planImport'
import { startPlan } from '@/actions/planning'
import { noteImported } from '@/lib/importNotice'
import { notBlocked } from '@/lib/blockFilter'
import { hiddenAccountsFor } from '@/lib/hiddenAccounts'
import { canEdit } from '@/lib/tripAccess'
import { keepTextPhoto, claimRecentPhotos, photoStillWaiting } from '@/lib/textPhotos'
import { runPlannerTool } from '@/lib/planner/registry'
import { rentalLinks, type RentalSearch } from '@/lib/rentalLinks'
import type { Proposal } from '@/app/api/testplan/chat/route'
import type { ImportedPlace } from '@/lib/planImport'
import { AsyncLocalStorage } from 'node:async_hooks'
import type { Prisma } from '@/generated/prisma/client'

// A text to Postcard's number (Sendblue's webhook, api/sendblue). LINK and a code from Settings links the number to an
// account. After that, a forwarded booking, screenshot or list of places is imported like an email to their Postcard
// address, and anything else goes to a small texting assistant (assist): it looks up their trips and friends' trips
// itself (the connector's tools, lib/mcpTools), hands planning to the AI planner (whose answer comes back by text), and
// makes the trip from the planner's latest plan when they say so ("add them").
//
// Every text and every reply goes into one ongoing conversation per person, their text thread (a PlanChat with channel
// "text"): the planner carries it on, and lookups, imports and trips made are added to it, so whoever answers next knows
// everything said so far.
export type IncomingText = { from_number?: string; content?: string; media_url?: string; is_outbound?: boolean; message_handle?: string; group_id?: string }

const log = (...parts: unknown[]) => console.log('[text]', ...parts)
// How much of the thread the planner gets back each time (it grows forever otherwise): the latest messages.
const HISTORY_KEEP = 40
const MAX_MEDIA_BYTES = 20 * 1024 * 1024

type SavedTurn = { role: string; text?: string; title?: string; tripDays?: number; tripDates?: { start: string; end: string }; madeTripId?: string
  recommendations?: { name: string; type: string; why: string; destination: string; country: string | null; day: number | null; friendName: string }[] }
type Thread = { id: string; turns: SavedTurn[] }

// The person's text thread: one ongoing conversation, made the first time they text.
async function textThread(userId: string): Promise<Thread> {
  const found = await prisma.planChat.findFirst({ where: { userId, channel: 'text' }, orderBy: { createdAt: 'asc' }, select: { id: true, turns: true } })
    ?? await prisma.planChat.create({ data: { userId, channel: 'text', history: [], turns: [] }, select: { id: true, turns: true } })
  return { id: found.id, turns: Array.isArray(found.turns) ? found.turns as SavedTurn[] : [] }
}

// The latest back-and-forth in the thread, as lines, for the router and the lookup assistant.
const recentLines = (thread: Thread, count = 10) => thread.turns.filter(turn => (turn.role === 'user' || turn.role === 'assistant') && turn.text)
  .slice(-count).map(turn => `${turn.role === 'user' ? 'Them' : 'Postcard'}: ${turn.text!.slice(0, 500)}`).join('\n')

// A text and its reply, when someone other than the planner answered it (a lookup, an import, a trip made): added to
// the thread so the planner knows it happened.
async function appendExchange(threadId: string, userText: string, reply: string, extra: Partial<SavedTurn> = {}) {
  const chat = await prisma.planChat.findUnique({ where: { id: threadId }, select: { turns: true, history: true } })
  if (!chat) return
  const turns = [...(chat.turns as Prisma.JsonArray), { role: 'user', text: userText }, { role: 'assistant', text: reply, recommendations: [], ...extra }]
  const history = [...(chat.history as Prisma.JsonArray), { role: 'user', content: userText }, { role: 'assistant', content: reply }]
  await prisma.planChat.update({ where: { id: threadId }, data: { turns: turns as Prisma.InputJsonValue, history: history as Prisma.InputJsonValue } })
}

// Keeps the planner's copy of the thread to its latest messages, starting at one of their plain messages (never in the
// middle of a lookup, whose request and result must stay together). What the app shows (turns) is kept in full.
async function trimHistory(threadId: string) {
  const chat = await prisma.planChat.findUnique({ where: { id: threadId }, select: { history: true } })
  const history = (chat?.history ?? []) as { role: string; content: unknown }[]
  if (history.length <= HISTORY_KEEP) return
  const plain = (message: { role: string; content: unknown }) => message.role === 'user' && (typeof message.content === 'string' || (Array.isArray(message.content) && !message.content.some(block => (block as { type?: string })?.type === 'tool_result')))
  let start = history.length - HISTORY_KEEP
  while (start < history.length && !plain(history[start])) start++
  if (start < history.length) await prisma.planChat.update({ where: { id: threadId }, data: { history: history.slice(start) as Prisma.InputJsonValue } })
}

// The text being answered and its thread, for reply(): every reply sent (except the planner's own, which it saves
// itself) goes into the thread with the text it answers.
const current = new AsyncLocalStorage<{ threadId: string; userText: string }>()
async function reply(to: string, out: string, extra: Partial<SavedTurn> = {}) {
  await sendText(to, out)
  const context = current.getStore()
  if (context) await appendExchange(context.threadId, context.userText, out, extra).catch(error => log('thread append failed', error instanceof Error ? error.message : error))
}

// A text Postcard sent on its own (a trip text, lib/tripTexts), added to their thread so a reply to it ("add the first
// one") is understood.
export async function noteSentText(userId: string, out: string) {
  // Shown as Postcard's message alone; the planner's history gets a stand-in for their side, as turns there alternate.
  const thread = await textThread(userId)
  const chat = await prisma.planChat.findUnique({ where: { id: thread.id }, select: { turns: true, history: true } })
  if (!chat) return
  const turns = [...(chat.turns as Prisma.JsonArray), { role: 'assistant', text: out, recommendations: [] }]
  const history = [...(chat.history as Prisma.JsonArray), { role: 'user', content: '(No text from them: Postcard texted them first, about their trip.)' }, { role: 'assistant', content: out }]
  await prisma.planChat.update({ where: { id: thread.id }, data: { turns: turns as Prisma.InputJsonValue, history: history as Prisma.InputJsonValue } })
}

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
  const thread = await textThread(user.id)
  return current.run({ threadId: thread.id, userText: text || 'Sent a photo or file' }, () => answer(user.id, from, text, event, origin, thread))
}

async function answer(userId: string, from: string, text: string, event: IncomingText, origin: string, thread: Thread) {
  const user = { id: userId }
  // "Make a new one" (with a file, or after the planner's plan): never into an existing trip.
  const newTrip = /\b(new|separate|another|different)\b[^.?!]{0,20}\b(trip|itinerary|one|plan)\b/i.test(text)
  if (event.media_url) {
    // A forwarded link (an OpenTable booking) comes with its preview card as attachments, iMessage's
    // .pluginPayloadAttachment files, with nothing in them to read: Jen got "I can read screenshots…" once per part.
    // The words sent with it are answered like any text, and a preview part on its own is skipped quietly.
    const preview = /pluginPayloadAttachment/i.test(event.media_url)
    const unreadable = preview ? 'preview' : await importMedia(user.id, from, event.media_url, event.message_handle ?? event.media_url, origin, newTrip)
    if (!unreadable) return
    // A booking that fits no trip by date: the planner asks which trip, with the conversation in mind.
    if (typeof unreadable === 'object' && 'unsure' in unreadable) return oneAtATime(user.id, async () => assist(user.id, from, `${unreadable.unsure}${text ? ` ${text}` : ''}`, origin, newTrip, await textThread(user.id)))
    if (typeof unreadable === 'object') {
      const kept = await keepTextPhoto(thread.id, unreadable.photo, unreadable.type)
      if (!text) return askWherePhotoGoes(user.id, from, kept.url, thread.id)
    } else if (!text) {
      if (unreadable === 'preview') return void log('skipped a link preview')
      return void reply(from, 'I can read screenshots, photos and PDFs. Send one of those, or paste the text.')
    }
  }
  if (!text) return
  // Trip texts (lib/tripTexts) off or back on.
  const tripTexts = /^\s*(stop|no more|turn off|pause|start|resume|turn on)\b[^.?!]{0,12}\btrip (texts?|reminders?|messages?)\s*[.!]*\s*$/i.exec(text)
  if (tripTexts) {
    const on = /^(start|resume|turn on)$/i.test(tripTexts[1])
    await prisma.user.update({ where: { id: user.id }, data: { tripTexts: on } })
    return void reply(from, on ? 'Trip texts are back on: your plan each morning of a trip, and a heads-up when a dinner isn’t planned.' : 'OK, no more trip texts. Text START TRIP TEXTS any time to turn them back on (or use Settings in the app).')
  }
  // One text at a time per person, each seeing the thread as the last one left it ("move Toro to Tuesday", then
  // "actually Wednesday"). Photos and files above don't wait, so a caption can find its photo.
  return oneAtATime(user.id, async () => {
    const latest = await textThread(user.id)
    // Their answer to a change the planner proposed: yes makes it, no drops it; anything else moves on (and the
    // planner proposes again if it still applies). Only their own reply can confirm, never forwarded text.
    const pending = pendingChange(latest)
    if (pending) {
      await settleChange(latest.id, pending.at)
      if (YES.test(text)) return makeChanges(user.id, from, origin, pending.actions)
      if (NO.test(text)) return void reply(from, 'OK, I left it as it was.')
    }
    // A pasted itinerary or list of places (long, or several lines) is imported; anything else is a question for the planner.
    if (text.length > 280 || text.split('\n').filter(line => line.trim()).length >= 4) {
      const imported = await importParts(user.id, from, [await extractFromText(text.slice(0, 40000), extractPrompt(true, []))], event.message_handle ?? text, origin, newTrip)
      if (typeof imported === 'object') return assist(user.id, from, imported.unsure, origin, newTrip, latest)
      if (imported) return
    }
    // Photos sent with this text, or just before it: the planner is told, so "this is from Toro" can put them there.
    const photos = await claimRecentPhotos(user.id)
    // read_photo reads what's in them (a screenshot of a message, a menu, a sign: Jen, 12/17, the chat couldn't read hers).
    return assist(user.id, from, photos ? `(Sent with ${photos === 1 ? 'a photo' : `${photos} photos`}: read_photo reads ${photos === 1 ? 'it' : 'them'}.) ${text}` : text, origin, newTrip, latest)
  })
}

// Runs one text's answer while holding a lock on this person (a Postgres advisory lock, released when the transaction
// ends), so a second text waits for the first to finish.
function oneAtATime<T>(userId: string, run: () => Promise<T>) {
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`text-postcard:${userId}`}))`
    return run()
  }, { maxWait: 10_000, timeout: 280_000 })
}

// Changes the planner proposed by text (api/testplan/chat), kept as a "pending" turn after its reply until they answer.
type PendingTurn = { role: 'pending'; actions: Proposal[]; at: string; settled?: boolean }
const YES = /^\s*(yes|yes please|yep|yeah|yup|ya|y|ok|okay|k|sure|do it|go ahead|confirm(ed)?|correct|please do|sounds good|perfect|great|👍)[\s.!]*$/i
const NO = /^\s*(no|nope|nah|n|cancel|don'?t|stop|never ?mind|leave it|forget it)\b/i
const PENDING_MS = 2 * 3_600_000

// The proposal waiting on their answer: the thread's latest turn (photos aside), unanswered and from the last 2 hours.
function pendingChange(thread: Thread) {
  const last = (thread.turns as unknown as { role: string }[]).findLast(turn => ['user', 'assistant', 'pending'].includes(turn?.role))
  const pending = last?.role === 'pending' ? last as PendingTurn : null
  return pending && !pending.settled && Date.now() - Date.parse(pending.at) < PENDING_MS && pending.actions?.length ? pending : null
}

async function settleChange(threadId: string, at: string) {
  const chat = await prisma.planChat.findUnique({ where: { id: threadId }, select: { turns: true } })
  if (!Array.isArray(chat?.turns)) return
  const turns = (chat.turns as unknown as PendingTurn[]).map(turn => turn?.role === 'pending' && turn.at === at ? { ...turn, settled: true } : turn)
  await prisma.planChat.update({ where: { id: threadId }, data: { turns: turns as unknown as Prisma.InputJsonValue } })
}

// They said yes: each proposed change, in order, and exactly what happened to it.
async function makeChanges(userId: string, from: string, origin: string, actions: Proposal[]) {
  const lines: string[] = [], links = new Set<string>()
  for (const action of actions) {
    const result = await actAs(userId, () => runPlannerTool(action.tool, action.input, { userId, origin }, { writes: true, timeoutMs: 120_000 }))
    const said = (() => { try { return JSON.parse(result.content) as { done?: string; not_added?: string; url?: string } } catch { return null } })()
    if (said?.url) links.add(said.url)
    lines.push(result.isError ? `Couldn’t do this: ${action.text} ${result.content.slice(0, 300)}` : said?.done ?? said?.not_added ?? `Done: ${action.text}`)
  }
  log('made changes', JSON.stringify({ count: actions.length, failed: lines.filter(line => line.startsWith('Couldn’t')).length }))
  await reply(from, [lines.join('\n\n'), [...links].join('\n')].filter(Boolean).join('\n\n').slice(0, 2900))
}

// A photo on its own: a caption often follows a few seconds later (and the planner then deals with it). If none
// comes, ask where it goes; the answer goes to the planner like any text.
async function askWherePhotoGoes(userId: string, from: string, url: string, threadId: string) {
  await new Promise(done => setTimeout(done, 12_000))
  if (!await photoStillWaiting(userId, url)) return
  await claimRecentPhotos(userId)
  const question = 'Got your photo. Which place or trip should it go on?'
  await appendExchange(threadId, '(Sent a photo.)', question)
  await reply(from, question)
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
// Returns 'unreadable' for a file it can't read (not a photo, screenshot or PDF), 'preview' for what looks like a
// link's preview part (no type, or plain bytes), or the photo itself when it has no places in it, for answer() to
// decide; otherwise it replies itself.
async function importMedia(userId: string, from: string, url: string, handle: string, origin: string, newTrip: boolean): Promise<'unreadable' | 'preview' | { photo: Buffer; type: string } | { unsure: string } | void> {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) }).catch(() => null)
  const type = response?.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? ''
  const buffer = response?.ok ? Buffer.from(await response.arrayBuffer()) : null
  if (!buffer || buffer.length > MAX_MEDIA_BYTES) return void reply(from, 'I couldn’t open that file. Try a screenshot or a PDF under 20 MB.')
  const prompt = extractPrompt(true, [])
  const part = type.includes('pdf') ? await extractFromPdfBuffer(buffer, 'text.pdf', prompt)
    : /^image\/(jpeg|png|webp|gif|heic)$/.test(type) ? await extractFromImageBase64(buffer.toString('base64'), type === 'image/heic' ? 'image/jpeg' : type, prompt)
    : null
  if (!part) return !type || type === 'application/octet-stream' ? 'preview' : 'unreadable'
  const imported = await importParts(userId, from, [part], handle, origin, newTrip)
  if (typeof imported === 'object') return imported
  if (imported) return
  // A photo with no bookings or places in it (the view, dinner): one to put on a place or the trip.
  if (type.startsWith('image/')) return { photo: buffer, type }
  await reply(from, 'I couldn’t find any hotels, restaurants or things to do in that. Send a booking confirmation or a list that names the places and their towns.')
}

// A booking that fits none of their trips by date, though one is near its place, isn't imported: { unsure } describes it
// for the planner, which knows the conversation, to ask which trip (or propose one and wait for yes). Jen, 12/17: a Sam's
// booking for her Snowmass trip started a new trip.
async function importParts(userId: string, from: string, parts: ExtractedItinerary[], handle: string, origin: string, newTrip = false): Promise<boolean | { unsure: string }> {
  const places = parts.flatMap(part => importedPlaces(part)).slice(0, 200)
  if (!places.length) return false
  const result = await importForUser(userId, parts, places, stableId(handle, 'text'), { newTrip, askIfUnsure: true })
  if (!result) { await reply(from, 'Something went wrong adding those places. Please try again in a moment.'); return true }
  if ('unsure' in result) return { unsure: `(They sent a booking or list that doesn't match any of their trips' dates, so nothing was added yet: ${places.slice(0, 8).map(place => [place.name, place.type === 'hotel' ? 'stay' : place.type === 'food_drink' ? 'restaurant' : place.type, place.destination, place.date, place.time, place.nights ? `${place.nights} nights` : '', place.booking ? `booking: ${place.booking}` : ''].filter(Boolean).join(', ')).join('; ')}. Their trips near it: ${(result.trips ?? []).map(trip => `"${trip.title}" (trip id ${trip.id}${trip.dates ? `, ${trip.dates}` : ''})`).join('; ')}. From the conversation and these trips, work out which trip it belongs in; the date may have been read with the wrong year. If it's clear, propose adding it there with its date and time; if not, ask which trip, or whether it's a new trip.)` }
  const { plan, created, checks, refs, summary } = result
  await reply(from, [
    `${created ? 'Started a new private trip' : 'In your trip'}, “${plan.title}”:\n${summary.map(line => `• ${line}`).join('\n')}`,
    checks.length ? `${checks.join(', ')} ${checks.length === 1 ? 'is' : 'are'} booked for a different day or time than your trip has; open it to choose which is right.` : '',
    `${origin}/plan/${plan.id}`,
    // As in the email reply: move them to their own trip or another one, or undo.
    `Wrong trip? Move them or make them their own trip: ${origin}/inbox/${refs.ref}`,
  ].filter(Boolean).join('\n\n'))
  return true
}

type PlannerDone = { type: 'done'; chatId: string; reply: string; recommendations: { name: string; type: string }[]; ask?: { question: string; options: string[] }
  // What the planner actually changed in their trips (api/testplan/chat), with each trip's link.
  changed?: { text: string; url: string }[]
  // Changes it proposed, made when they reply yes.
  proposed?: Proposal[]
  // An Airbnb and Vrbo search for rentals (lib/rentalLinks).
  rentals?: RentalSearch }

// A question for the AI planner, answered by text, in their text thread, so it knows everything said so far ("July",
// "just me and my husband" carry on the trip they're planning). About one of their trips (tripId): the planner gets that
// trip's details for this message, still in the thread.
async function plan(userId: string, from: string, text: string, origin: string, threadId: string, tripId?: string) {
  const trip = tripId ? await prisma.itinerary.findFirst({ where: { id: tripId, ...canEdit(userId) }, select: { id: true } }) : null
  await trimHistory(threadId).catch(() => {})
  const request = new Request(`${origin}/api/testplan/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId: threadId, message: text, ...(trip ? { tripId: trip.id } : {}) }) })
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
  if (done?.type !== 'done') return void reply(from, (done as { error?: string } | null)?.error ?? 'Postcard couldn’t answer right now. Please try again.')
  // The planner saved its answer in the thread itself; a change it proposed waits there for their yes.
  const proposed = (done as PlannerDone).proposed ?? []
  if (proposed.length) await prisma.$executeRaw`UPDATE "PlanChat" SET turns = turns || ${JSON.stringify([{ role: 'pending', actions: proposed, at: new Date().toISOString() } satisfies PendingTurn])}::jsonb WHERE id = ${threadId}`
  await sendText(from, plannerText(done as PlannerDone, origin, trip?.id))
}

const KINDS: [string, string][] = [['hotel', 'Stay'], ['food_drink', 'Eat'], ['activity', 'Do']]

function plannerText(done: PlannerDone, origin: string, tripId?: string) {
  const reply = done.reply.replace(/\*\*(.+?)\*\*/g, '$1').replace(/^#+\s*/gm, '').trim()
  const picks = KINDS.map(([type, label]) => {
    const names = [...new Set(done.recommendations.filter(rec => rec.type === type).map(rec => rec.name))]
    return names.length ? `${label}: ${names.slice(0, 5).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''}` : ''
  }).filter(Boolean)
  const options = done.ask?.options?.length ? `(${done.ask.options.join(' · ')})` : ''
  const rentals = done.rentals ? (links => `Airbnb: ${links.airbnb}\nVrbo: ${links.vrbo}`)(rentalLinks(done.rentals)) : ''
  // It proposed changes: exactly what will change (from the tools, not the reply's wording), and how to confirm.
  if (done.proposed?.length) return [reply, `${done.proposed.length === 1 ? 'The change' : 'The changes'}:\n${done.proposed.map(change => `• ${change.text}`).join('\n')}`,
    `Reply YES to make ${done.proposed.length === 1 ? 'it' : 'them'}, or tell me what to change.`].filter(Boolean).join('\n\n').slice(0, 2900)
  // It changed their trip: the trip's link, not suggestions to "add them" (they're already in).
  if (done.changed?.length) return [reply, options, [...new Set(done.changed.map(change => change.url).filter(Boolean))].join('\n')].filter(Boolean).join('\n\n').slice(0, 2900)
  return [
    reply,
    options,
    rentals,
    picks.join('\n'),
    tripId ? `${origin}/plan/${tripId}` : picks.length ? `Reply “add them” to make it a trip, or open it in Postcard: ${origin}/testplan?chat=${done.chatId}` : '',
  ].filter(Boolean).join('\n\n').slice(0, 2900)
}

const client = new Anthropic()
const ASSISTANT_MODEL = 'claude-sonnet-5-5'

// Tools the texting assistant has besides the connector's read-only ones: friends' trips, the planner, and making the trip.
const TEXT_TOOLS: Anthropic.Tool[] = [
  ...TOOLS.filter(tool => ['friends_picks', 'list_trips', 'get_trip'].includes(tool.name))
    .map(tool => ({ name: tool.name, description: tool.description, input_schema: tool.inputSchema as Anthropic.Tool.InputSchema })),
  { name: 'friend_trips', description: 'Trips the person’s friends (people they follow) have posted, newest first, with destinations, dates and a link. Filter by the friend’s name, a destination, or both.',
    input_schema: { type: 'object', properties: { friend: { type: 'string', description: 'Part of the friend’s name, e.g. "Ali".' }, destination: { type: 'string', description: 'Town, region or country.' } } } },
  { name: 'plan_trip', description: 'Hands the message to Postcard’s AI trip planner, which answers the person by text itself. It has friends’ picks and live lookups: hotel rates and availability, weather, events, tours and tickets, opening hours, travel times. Use it for any request to plan or suggest a trip, ideas for where to stay, eat or go, prices or availability, and for replies to the planner’s own questions (shown below as its last message). When it’s about one of their trips (rates for its hotel, ideas for it, options they discussed for it), pass that trip’s trip_id from list_trips: the planner then has the trip and its earlier chats. After calling it, you’re done.',
    input_schema: { type: 'object', properties: { message: { type: 'string', description: 'The person’s message, word for word (with "new trip" if they want to start a different trip).' }, trip_id: { type: 'string', description: 'The trip it’s about, from list_trips, if any.' } }, required: ['message'] } },
  { name: 'make_trip', description: 'Makes a trip from the planner’s latest plan (or adds it to the trip that chat is filling), like Add all in the app, and texts the link. Use it when they say add them, make the trip, looks good, or similar after the planner’s plan. After calling it, you’re done.',
    input_schema: { type: 'object', properties: {} } },
]

// A text that isn't an import. A quick router (routeText) sends it to one of three: a quick lookup (answered by lookup(),
// with the connector's tools), the AI planner (the same setup as Plan with AI, in the trip's chat when it's about one of
// their trips), or making the trip. When unsure it picks the planner. A follow-up within a few hours stays in the chat it
// follows unless it's clearly something new.
async function assist(userId: string, from: string, text: string, origin: string, newTrip: boolean, thread: Thread) {
  // Their own trips and the ones they plan with someone else (Derek texting about Jen's Snowmass trip).
  const trips = await prisma.itinerary.findMany({ where: canEdit(userId), orderBy: { createdAt: 'desc' }, take: 40, select: { id: true, userId: true, user: { select: { name: true } }, title: true, visibility: true, startDate: true, datesFlexible: true, destinations: { select: { name: true } } } })
    .then(found => found.map(trip => ({ ...trip, with: trip.userId === userId ? null : trip.user.name })))
  const route = await routeText(text, thread, trips)
  log('route', JSON.stringify({ to: route.to, trip: !!route.tripId, new: route.newTopic }))
  if (route.to === 'make_trip') return makeTrip(userId, from, origin, thread, newTrip || route.newTopic)
  if (route.to === 'lookup') return lookup(userId, from, text, origin, thread)
  // The planner, in the thread; with the trip's details when the text names one of their trips.
  return plan(userId, from, text, origin, thread.id, route.tripId ?? undefined)
}

const ROUTER_MODEL = 'claude-haiku-4-5-20251001'
type Route = { to: 'lookup' | 'planner' | 'make_trip'; tripId: string | null; newTopic: boolean }

async function routeText(text: string, thread: Thread, trips: { id: string; title: string; visibility: string; startDate: Date; datesFlexible: boolean; destinations: { name: string }[]; with: string | null }[]): Promise<Route> {
  const recent = recentLines(thread)
  const tripList = trips.map(trip => `- ${trip.id}: ${trip.title} (${trip.visibility === 'draft' ? 'private plan' : 'posted'}${trip.with ? `, planning with ${trip.with}` : ''}${trip.datesFlexible ? '' : `, ${trip.startDate.toISOString().slice(0, 7)}`}; ${[...new Set(trip.destinations.map(d => d.name).filter(name => name !== 'Destination to decide'))].slice(0, 4).join(', ')})`).join('\n')
  const system = `Route a text message sent to Postcard, a travel app, to the right handler. Call route once.
- lookup: ONLY simple factual lookups of saved data: listing their trips, what's in one of their trips, a friend's trips, what friends loved somewhere.
- planner: everything else, and whenever unsure: any change to a trip (adding, removing or moving a place, a reservation or forwarded booking, a second booking, the trip's name, dates or length, planning its days, rating a place or notes on it, photos they sent, inviting someone to plan it, posting it), planning or ideas, recommendations, hotel rates or prices, availability, weather, events, tours, reservations, anything about options or decisions they discussed before, and replies to the planner's own question.
- make_trip: they want the planner's latest suggested plan made into a trip ("add them", "make the trip", "looks good, book it in").
trip_id: the trip the text is about, from their trips below, only if it names that trip or its place ("my Ischia trip") and only one of their trips fits (two Snowmass trips: null); a reply to the planner's question (dates, who's going, yes/no) is never about another trip: null.
new_topic: true only when they clearly start something different from the conversation so far (a new destination or trip), or, with make_trip, when they want a new, separate trip rather than adding to the one that conversation is about ("make a new one").

Their trips:
${tripList || '(none)'}

The conversation so far (latest last), which this text continues:
${recent || '(nothing yet)'}`
  try {
    const response = await client.messages.create({ model: ROUTER_MODEL, max_tokens: 200, system, messages: [{ role: 'user', content: text }],
      tool_choice: { type: 'tool', name: 'route' },
      tools: [{ name: 'route', description: 'Where this text goes.', input_schema: { type: 'object', properties: {
        to: { type: 'string', enum: ['lookup', 'planner', 'make_trip'] }, trip_id: { type: ['string', 'null'] }, new_topic: { type: 'boolean' } }, required: ['to', 'trip_id', 'new_topic'] } }] })
    const call = response.content.find((block): block is Anthropic.ToolUseBlock => block.type === 'tool_use')
    const input = (call?.input ?? {}) as { to?: string; trip_id?: unknown; new_topic?: unknown }
    const to = input.to === 'lookup' || input.to === 'make_trip' ? input.to : 'planner'
    const tripId = typeof input.trip_id === 'string' && trips.some(trip => trip.id === input.trip_id) ? input.trip_id : null
    return { to, tripId, newTopic: input.new_topic === true }
  } catch (error) {
    log('router failed', error instanceof Error ? error.message : error)
    return { to: 'planner', tripId: null, newTopic: false }
  }
}

// A quick lookup of saved data (their trips, friends' trips and picks), answered here in a few rounds of tools at most. It
// can still hand over to the planner or make the trip if the text turns out to need it.
async function lookup(userId: string, from: string, text: string, origin: string, thread: Thread) {
  const recent = recentLines(thread)
  const system = `You are Postcard, a travel app where friends share the places they've been, answering a text message. Reply in plain text for a phone, in American spelling: short (a few lines), friendly, no markdown, no bullet symbols beyond simple dashes, and include the url of any trip you mention. Today is ${new Date().toISOString().slice(0, 10)}.
Use the tools to look up the person's own trips (list_trips, then get_trip), their friends' trips (friend_trips) and what friends loved somewhere (friends_picks). Never invent trips or places. For planning, suggestions, hotel rates or prices, availability, weather, events or tours, call plan_trip (never say Postcard can't check prices: the planner can). When they want the planner's plan made into a trip, call make_trip. To add, move or change places in a trip, call plan_trip (the planner makes the change).${recent ? `\n\nThe conversation so far (latest last), which this text continues:\n${recent}` : ''}`
  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: text }]
  try {
    for (let round = 0; round < 5; round++) {
      const response = await client.messages.create({ model: ASSISTANT_MODEL, max_tokens: 1200, system, tools: TEXT_TOOLS, messages })
      const calls = response.content.filter((block): block is Anthropic.ToolUseBlock => block.type === 'tool_use')
      const handOff = calls.find(call => call.name === 'plan_trip' || call.name === 'make_trip')
      if (handOff?.name === 'plan_trip') { const input = handOff.input as { trip_id?: unknown }; return plan(userId, from, text, origin, thread.id, typeof input.trip_id === 'string' ? input.trip_id : undefined) }
      if (handOff?.name === 'make_trip') return makeTrip(userId, from, origin, thread)
      if (!calls.length) {
        const out = response.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n').trim()
        return void reply(from, out || 'Sorry, I didn’t catch that. Ask about one of your trips, a friend’s trip, or tell me where you’re going.')
      }
      void sendTyping(from)
      messages.push({ role: 'assistant', content: response.content })
      messages.push({ role: 'user', content: await Promise.all(calls.map(async call => {
        const result = call.name === 'friend_trips' ? await friendTrips(userId, call.input as { friend?: string; destination?: string }, origin)
          : await callTool(call.name, call.input as Record<string, unknown>, userId, origin)
        return { type: 'tool_result' as const, tool_use_id: call.id, content: result.text.slice(0, 20000), ...(result.error ? { is_error: true } : {}) }
      })) })
    }
  } catch (error) { log('assistant failed', error instanceof Error ? error.message : error) }
  await reply(from, 'Postcard couldn’t answer right now. Please try again.')
}

async function friendTrips(userId: string, input: { friend?: string; destination?: string }, origin: string): Promise<{ text: string; error?: boolean }> {
  const friend = typeof input.friend === 'string' ? input.friend.trim().slice(0, 80) : ''
  const destination = typeof input.destination === 'string' ? input.destination.trim().slice(0, 120) : ''
  const place = { contains: destination, mode: 'insensitive' as const }
  const trips = await prisma.itinerary.findMany({
    where: { visibility: 'public', userId: { notIn: [userId, ...hiddenAccountsFor(userId)] },
      user: { followers: { some: { followerId: userId, status: 'accepted' } }, ...notBlocked(userId), ...(friend ? { name: { contains: friend, mode: 'insensitive' } } : {}) },
      ...(destination ? { destinations: { some: { OR: [{ name: place }, { country: place }] } } } : {}) },
    orderBy: { createdAt: 'desc' }, take: 15,
    select: { id: true, title: true, datesFlexible: true, startDate: true, endDate: true, user: { select: { name: true } }, destinations: { orderBy: { order: 'asc' }, select: { name: true, country: true, _count: { select: { items: true } } } } } })
  if (!trips.length) return { text: `No posted trips from friends${friend ? ` named ${friend}` : ''}${destination ? ` in ${destination}` : ''}.` }
  return { text: JSON.stringify(trips.map(trip => ({ friend: trip.user.name, title: trip.title,
    dates: trip.datesFlexible ? null : { start: trip.startDate.toISOString().slice(0, 10), end: trip.endDate.toISOString().slice(0, 10) },
    destinations: trip.destinations.filter(d => d.name !== 'Destination to decide').map(d => [d.name, d.country].filter(Boolean).join(', ')),
    places: trip.destinations.reduce((sum, d) => sum + d._count.items, 0), url: `${origin}/itinerary/${trip.id}` }))) }
}

// "Add them": the planner's latest plan in the thread as a trip, the way Add all does it in the app (the day-by-day plan
// when there is one, one hotel per town otherwise): into the trip already made from that plan, or a new private one.
async function makeTrip(userId: string, from: string, origin: string, thread: Thread, newTrip = false) {
  const chat = thread, turns = thread.turns
  const lastIndex = turns.findLastIndex(turn => turn.role === 'assistant' && turn.recommendations?.length)
  const last = turns[lastIndex]
  if (!last?.recommendations) return void reply(from, 'There’s no plan to add yet. Tell me where you’re going and I’ll put one together.')
  const all = last.recommendations.some(rec => rec.day) ? last.recommendations.filter(rec => rec.day) : last.recommendations
  const towns = new Set<string>()
  const recs = all.filter(rec => { if (rec.type !== 'hotel' || all.some(other => other.day)) return true; const town = rec.destination.trim().toLowerCase(); if (towns.has(town)) return false; towns.add(town); return true })
  const places: ImportedPlace[] = recs.map(rec => ({ name: rec.name, type: rec.type, destination: rec.destination, country: rec.country ?? '', notes: `${rec.why}${rec.friendName ? ` — via ${rec.friendName}` : ''}`,
    day: rec.day ?? null, rating: null, mealType: '', date: null, time: null, endDate: null, endTime: null, nights: null }))
  const dates = turns.findLast(turn => turn.role === 'assistant' && turn.tripDates)?.tripDates ?? null
  const days = dates ? null : turns.findLast(turn => turn.role === 'assistant' && turn.tripDays)?.tripDays ?? null
  // A trip already made from this plan (a later "add them" in the thread) gets the places again, merged, not a copy.
  const madeFrom = newTrip ? undefined : turns.slice(lastIndex + 1).findLast(turn => turn.madeTripId)?.madeTripId
  const existing = madeFrom ? await prisma.itinerary.findFirst({ where: { id: madeFrom, userId, visibility: 'draft' }, select: { id: true, title: true } }) : null
  let trip = existing
  if (!trip) {
    const title = last.title?.trim() || `Trip to ${recs[0].destination}`
    const form = new FormData()
    for (const [key, value] of Object.entries({ clientId: stableId(`${chat.id}:${turns.length}`, 'text-trip'), title, destination: '', audience: 'family', format: dates || days ? 'auto' : 'itinerary', startDate: dates?.start ?? '', endDate: dates?.end ?? '', durationDays: days ? String(days) : '' })) form.set(key, value)
    const started = await actAs(userId, () => startPlan(form))
    if (!started.id) { log('could not start trip', started.error); return void reply(from, 'Something went wrong making the trip. Please try again.') }
    trip = { id: started.id, title }
  }
  const planId = trip.id
  const result = await actAs(userId, () => importIntoPlan(planId, stableId(`${chat.id}:${turns.length}`, 'text-import'), places))
  if (result.error) { log('make trip failed', result.error); return void reply(from, 'Something went wrong adding the places. Please try again.') }
  await noteImported(userId, planId, !existing)
  await reply(from, `Done! ${existing ? `Added ${places.length} places to` : `Made “${trip.title}” with ${places.length} places`}. It’s private until you post it.\n\n${origin}/plan/${planId}`, { madeTripId: planId })
}
