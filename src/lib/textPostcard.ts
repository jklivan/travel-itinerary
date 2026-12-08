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
import type { ImportedPlace } from '@/lib/planImport'

// A text to Postcard's number (Sendblue's webhook, api/sendblue). LINK and a code from Settings links the number to an
// account. After that, a forwarded booking, screenshot or list of places is imported like an email to their Postcard
// address, and anything else goes to a small texting assistant (assist): it looks up their trips and friends' trips
// itself (the connector's tools, lib/mcpTools), hands planning to the AI planner (whose answer comes back by text), and
// makes the trip from the planner's latest plan when they say so ("add them").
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
  // "Make a new one" (with a file, or after the planner's plan): never into an existing trip.
  const newTrip = /\b(new|separate|another|different)\b[^.?!]{0,20}\b(trip|itinerary|one|plan)\b/i.test(text)
  if (event.media_url) return importMedia(user.id, from, event.media_url, event.message_handle ?? event.media_url, origin, newTrip)
  if (!text) return
  // A pasted itinerary or list of places (long, or several lines) is imported; anything else is a question for the planner.
  if (text.length > 280 || text.split('\n').filter(line => line.trim()).length >= 4) {
    const imported = await importParts(user.id, from, [await extractFromText(text.slice(0, 40000), extractPrompt(true, []))], event.message_handle ?? text, origin, newTrip)
    if (imported) return
  }
  return assist(user.id, from, text, origin, newTrip)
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
async function importMedia(userId: string, from: string, url: string, handle: string, origin: string, newTrip: boolean) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) }).catch(() => null)
  const type = response?.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? ''
  const buffer = response?.ok ? Buffer.from(await response.arrayBuffer()) : null
  if (!buffer || buffer.length > MAX_MEDIA_BYTES) return void sendText(from, 'I couldn’t open that file. Try a screenshot or a PDF under 20 MB.')
  const prompt = extractPrompt(true, [])
  const part = type.includes('pdf') ? await extractFromPdfBuffer(buffer, 'text.pdf', prompt)
    : /^image\/(jpeg|png|webp|gif|heic)$/.test(type) ? await extractFromImageBase64(buffer.toString('base64'), type === 'image/heic' ? 'image/jpeg' : type, prompt)
    : null
  if (!part) return void sendText(from, 'I can read screenshots, photos and PDFs. Send one of those, or paste the text.')
  if (!await importParts(userId, from, [part], handle, origin, newTrip)) await sendText(from, 'I couldn’t find any hotels, restaurants or things to do in that. Send a booking confirmation or a list that names the places and their towns.')
}

async function importParts(userId: string, from: string, parts: ExtractedItinerary[], handle: string, origin: string, newTrip = false) {
  const places = parts.flatMap(part => importedPlaces(part)).slice(0, 200)
  if (!places.length) return false
  const result = await importForUser(userId, parts, places, stableId(handle, 'text'), { newTrip })
  if (!result) { await sendText(from, 'Something went wrong adding those places. Please try again in a moment.'); return true }
  const { plan, created, checks, refs } = result
  await sendText(from, [
    `Added ${places.length} ${places.length === 1 ? 'place' : 'places'} to ${created ? 'a new private trip, ' : ''}“${plan.title}”.`,
    checks.length ? `${checks.join(', ')} ${checks.length === 1 ? 'is' : 'are'} booked for a different day or time than your trip has; open it to choose which is right.` : '',
    `${origin}/plan/${plan.id}`,
    // As in the email reply: move them to their own trip or another one, or undo.
    `Wrong trip? Move them or make them their own trip: ${origin}/inbox/${refs.ref}`,
  ].filter(Boolean).join('\n\n'))
  return true
}

type PlannerDone = { type: 'done'; chatId: string; reply: string; recommendations: { name: string; type: string }[]; ask?: { question: string; options: string[] } }

// A question for the AI planner, answered by text. The same chat carries on for a few hours, so a reply to its question
// ("July", "2 kids") continues it.
// About one of their trips (tripId): carries on that trip's latest chat, as the chat on the trip page does.
// chatId: carry on exactly this conversation (a reply to it).
async function plan(userId: string, from: string, text: string, origin: string, tripId?: string, newTopic = false, chatId?: string) {
  const fresh = newTopic || /^(new|new trip|start over)\b/i.test(text)
  const trip = tripId ? await prisma.itinerary.findFirst({ where: { id: tripId, userId }, select: { id: true } }) : null
  const recent = fresh ? null : chatId ? { id: chatId } : trip ? await prisma.planChat.findFirst({ where: { userId, tripId: trip.id }, orderBy: { updatedAt: 'desc' }, select: { id: true } })
    : await prisma.planChat.findFirst({ where: { userId, tripId: null, updatedAt: { gt: new Date(Date.now() - CHAT_HOURS * 3600_000) } }, orderBy: { updatedAt: 'desc' }, select: { id: true } })
  const message = fresh ? text.replace(/^(new trip|new|start over)[\s:,.-]*/i, '') || text : text
  const request = new Request(`${origin}/api/testplan/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId: recent?.id, message, ...(trip ? { tripId: trip.id } : {}) }) })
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
  return [
    reply,
    options,
    picks.join('\n'),
    tripId ? `${origin}/plan/${tripId}` : picks.length ? `Reply “add them” to make it a trip, or open it in Postcard: ${origin}/testplan?chat=${done.chatId}` : '',
  ].filter(Boolean).join('\n\n').slice(0, 2900)
}

const client = new Anthropic()
const ASSISTANT_MODEL = 'claude-sonnet-5-5'

// Tools the texting assistant has besides the connector's read-only ones: friends' trips, the planner, and making the trip.
const TEXT_TOOLS: Anthropic.Tool[] = [
  ...TOOLS.filter(tool => ['friends_picks', 'list_trips', 'get_trip', 'add_places'].includes(tool.name))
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
async function assist(userId: string, from: string, text: string, origin: string, newTrip = false) {
  const [active, trips] = await Promise.all([
    recentChat(userId),
    prisma.itinerary.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 40, select: { id: true, title: true, visibility: true, startDate: true, datesFlexible: true, destinations: { select: { name: true } } } }),
  ])
  const route = await routeText(text, active, trips)
  log('route', JSON.stringify({ to: route.to, trip: !!route.tripId, new: route.newTopic }))
  if (route.to === 'make_trip') return makeTrip(userId, from, origin, newTrip || route.newTopic)
  if (route.to === 'lookup') return lookup(userId, from, text, origin)
  // A reply in a conversation from the last half hour carries on that same conversation, whatever trip the router
  // guessed: "August, Sept or October" after Lake Powell went to their Ischia trip's chat and lost Lake Powell.
  if (active && !route.newTopic && Date.now() - active.updatedAt.getTime() < 30 * 60_000) return plan(userId, from, text, origin, active.tripId ?? undefined, false, active.id)
  // Otherwise: the trip the router named, else (a later follow-up) the trip the active chat is about.
  const tripId = route.tripId ?? (route.newTopic ? undefined : active?.tripId ?? undefined)
  return plan(userId, from, text, origin, tripId, route.newTopic && !route.tripId)
}

const ROUTER_MODEL = 'claude-haiku-4-5-20251001'
type Route = { to: 'lookup' | 'planner' | 'make_trip'; tripId: string | null; newTopic: boolean }

async function routeText(text: string, active: Awaited<ReturnType<typeof recentChat>>, trips: { id: string; title: string; visibility: string; startDate: Date; datesFlexible: boolean; destinations: { name: string }[] }[]): Promise<Route> {
  const last = active ? lastAssistantTurn(active.turns) : null
  const activeTrip = active?.tripId ? trips.find(trip => trip.id === active.tripId) : null
  const tripList = trips.map(trip => `- ${trip.id}: ${trip.title} (${trip.visibility === 'draft' ? 'private plan' : 'posted'}${trip.datesFlexible ? '' : `, ${trip.startDate.toISOString().slice(0, 7)}`}; ${[...new Set(trip.destinations.map(d => d.name).filter(name => name !== 'Destination to decide'))].slice(0, 4).join(', ')})`).join('\n')
  const system = `Route a text message sent to Postcard, a travel app, to the right handler. Call route once.
- lookup: ONLY simple factual lookups of saved data: listing their trips, what's in one of their trips, a friend's trips, what friends loved somewhere, or adding named places to a trip they name.
- planner: everything else, and whenever unsure: planning or ideas, recommendations, hotel rates or prices, availability, weather, events, tours, reservations, anything about options or decisions they discussed before, and replies to the planner's own question.
- make_trip: they want the planner's latest suggested plan made into a trip ("add them", "make the trip", "looks good, book it in").
trip_id: the trip the text is about, from their trips below, only if it names that trip or its place ("my Ischia trip"); a reply to the planner's question (dates, who's going, yes/no) is never about another trip: null.
new_topic: true only when they clearly start something different from the active conversation (a new destination or trip), or, with make_trip, when they want a new, separate trip rather than adding to the one that conversation is about ("make a new one").

Their trips:
${tripList || '(none)'}

Active conversation: ${active && last ? `${Math.round((Date.now() - active.updatedAt.getTime()) / 60000)} minutes ago, ${activeTrip ? `about the trip ${activeTrip.id} (${activeTrip.title})` : 'not tied to a trip'}. The planner's last message: ${last.text.slice(0, 600)}` : 'none in the last few hours.'}`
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
async function lookup(userId: string, from: string, text: string, origin: string) {
  const recent = await recentChat(userId)
  const lastTurn = recent ? lastAssistantTurn(recent.turns) : null
  const system = `You are Postcard, a travel app where friends share the places they've been, answering a text message. Reply in plain text for a phone: short (a few lines), friendly, no markdown, no bullet symbols beyond simple dashes, and include the url of any trip you mention. Today is ${new Date().toISOString().slice(0, 10)}.
Use the tools to look up the person's own trips (list_trips, then get_trip), their friends' trips (friend_trips) and what friends loved somewhere (friends_picks). Never invent trips or places. For planning, suggestions, hotel rates or prices, availability, weather, events or tours, call plan_trip (never say Postcard can't check prices: the planner can). When they want the planner's plan made into a trip, call make_trip. To add specific places to one of their private plans, use add_places.${lastTurn ? `\n\nThe planner's last message to them (${Math.round((Date.now() - recent!.updatedAt.getTime()) / 60000)} minutes ago), in case they're replying to it:\n${lastTurn.text.slice(0, 1500)}${lastTurn.recommendations?.length ? `\n(It suggested ${lastTurn.recommendations.length} places, not yet made into a trip${recent!.tripId ? ' beyond the trip that chat fills' : ''}.)` : ''}` : ''}`
  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: text }]
  try {
    for (let round = 0; round < 5; round++) {
      const response = await client.messages.create({ model: ASSISTANT_MODEL, max_tokens: 1200, system, tools: TEXT_TOOLS, messages })
      const calls = response.content.filter((block): block is Anthropic.ToolUseBlock => block.type === 'tool_use')
      const handOff = calls.find(call => call.name === 'plan_trip' || call.name === 'make_trip')
      if (handOff?.name === 'plan_trip') { const input = handOff.input as { message?: unknown; trip_id?: unknown }; return plan(userId, from, String(input.message || text), origin, typeof input.trip_id === 'string' ? input.trip_id : undefined) }
      if (handOff?.name === 'make_trip') return makeTrip(userId, from, origin)
      if (!calls.length) {
        const reply = response.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n').trim()
        return void sendText(from, reply || 'Sorry, I didn’t catch that. Ask about one of your trips, a friend’s trip, or tell me where you’re going.')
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
  await sendText(from, 'Postcard couldn’t answer right now. Please try again.')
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

type SavedTurn = { role: string; text?: string; title?: string; tripDays?: number; tripDates?: { start: string; end: string }; recommendations?: { name: string; type: string; why: string; destination: string; country: string | null; day: number | null; friendName: string }[] }
const recentChat = (userId: string) => prisma.planChat.findFirst({ where: { userId, updatedAt: { gt: new Date(Date.now() - CHAT_HOURS * 3600_000) } }, orderBy: { updatedAt: 'desc' }, select: { id: true, tripId: true, turns: true, updatedAt: true } })
const lastAssistantTurn = (turns: unknown) => (Array.isArray(turns) ? turns as SavedTurn[] : []).findLast(turn => turn.role === 'assistant' && typeof turn.text === 'string') as (SavedTurn & { text: string }) | undefined

// "Add them": the planner's latest plan as a trip, the way Add all does it in the app (the day-by-day plan when there is
// one, one hotel per town otherwise), into the trip that chat is filling or a new private one.
async function makeTrip(userId: string, from: string, origin: string, newTrip = false) {
  const chat = await recentChat(userId)
  const turns = Array.isArray(chat?.turns) ? chat.turns as SavedTurn[] : []
  const last = turns.findLast(turn => turn.role === 'assistant' && turn.recommendations?.length)
  if (!chat || !last?.recommendations) return void sendText(from, 'There’s no plan to add yet. Tell me where you’re going and I’ll put one together.')
  const all = last.recommendations.some(rec => rec.day) ? last.recommendations.filter(rec => rec.day) : last.recommendations
  const towns = new Set<string>()
  const recs = all.filter(rec => { if (rec.type !== 'hotel' || all.some(other => other.day)) return true; const town = rec.destination.trim().toLowerCase(); if (towns.has(town)) return false; towns.add(town); return true })
  const places: ImportedPlace[] = recs.map(rec => ({ name: rec.name, type: rec.type, destination: rec.destination, country: rec.country ?? '', notes: `${rec.why}${rec.friendName ? ` — via ${rec.friendName}` : ''}`,
    day: rec.day ?? null, rating: null, mealType: '', date: null, time: null, endDate: null, endTime: null, nights: null }))
  const dates = turns.findLast(turn => turn.role === 'assistant' && turn.tripDates)?.tripDates ?? null
  const days = dates ? null : turns.findLast(turn => turn.role === 'assistant' && turn.tripDays)?.tripDays ?? null
  const existing = chat.tripId && !newTrip ? await prisma.itinerary.findFirst({ where: { id: chat.tripId, userId, visibility: 'draft' }, select: { id: true, title: true } }) : null
  let trip = existing
  if (!trip) {
    const title = last.title?.trim() || `Trip to ${recs[0].destination}`
    const form = new FormData()
    for (const [key, value] of Object.entries({ clientId: stableId(`${chat.id}:${turns.length}`, 'text-trip'), title, destination: '', audience: 'family', format: dates || days ? 'auto' : 'itinerary', startDate: dates?.start ?? '', endDate: dates?.end ?? '', durationDays: days ? String(days) : '' })) form.set(key, value)
    const started = await actAs(userId, () => startPlan(form))
    if (!started.id) { log('could not start trip', started.error); return void sendText(from, 'Something went wrong making the trip. Please try again.') }
    trip = { id: started.id, title }
    await prisma.planChat.updateMany({ where: { id: chat.id, userId, tripId: null }, data: { tripId: trip.id } })
  }
  const planId = trip.id
  const result = await actAs(userId, () => importIntoPlan(planId, stableId(`${chat.id}:${turns.length}`, 'text-import'), places))
  if (result.error) { log('make trip failed', result.error); return void sendText(from, 'Something went wrong adding the places. Please try again.') }
  await noteImported(userId, planId, !existing)
  await sendText(from, `Done! ${existing ? `Added ${places.length} places to` : `Made “${trip.title}” with ${places.length} places`}. It’s private until you post it.\n\n${origin}/plan/${planId}`)
}
