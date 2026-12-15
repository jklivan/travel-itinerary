'use client'

import MenuLink from '@/components/MenuLink'
import RentalLinks from '@/components/RentalLinks'
import type { RentalSearch } from '@/lib/rentalLinks'
import Link from 'next/link'
import RatingStars from '@/components/RatingStars'
import { Fragment, useEffect, useId, useRef, useState } from 'react'
import RememberConsent from './RememberConsent'
import { Capacitor, type PluginListenerHandle } from '@capacitor/core'
import { Keyboard } from '@capacitor/keyboard'
import { useRouter } from 'next/navigation'
import { carriesFiles, holdFiles, importable, offerFiles } from '@/lib/pendingImport'
import { ArrowUp, ArrowUpRight, CalendarDays, Camera, Check, ChevronRight, EyeOff, History, Hotel, Map as MapIcon, Maximize2, Minimize2, Paperclip, Plane, Plus, Sparkles, Users, Utensils, MapPin, SquarePen, X } from 'lucide-react'
import styles from '../itinerary/[id]/places.module.css'
import planningStyles from '../plan/[id]/Planner.module.css'
import detailStyles from '@/components/PlaceDetailsCard.module.css'
import ItineraryMap from '@/components/ItineraryMap'
import type { ItemPin } from '@/components/ItineraryMapInner'
import PlacePhoto from '@/components/PlacePhoto'
import { addPlanPlace, setPlanDatesIfMissing, setPlanDaysIfMissing, startPlan, tidyAiPlaces } from '@/actions/planning'
import { plannerTrip } from './actions'
import { linkPlanChat } from '@/actions/planChat'
import { tripMapLookupKey, validMapLocation, type TripMapPlace } from '@/lib/tripMapPlaces'
import { BUDGETS, PICKS_PREFIX, SETUP_MESSAGE, TRAVELER_LABELS, type TravelPreferences } from '@/lib/travelPreferences'
import PlanLanding, { type Landing } from './PlanLanding'
import TextingNote, { type Texting } from './TextingNote'
import AskPicker, { type Ask } from './AskPicker'
import { readTravelers, type UsualTravelers } from '@/lib/travelers'
import { audienceFor } from '@/lib/audience'
import { formatDate } from '@/lib/placeDates'

type Place = { id: string; name: string; type: string; notes: string | null; placeId: string | null; lat: number | null; lng: number | null; day: number | null; photos: string[]; destination: string }
type Trip = { id: string; title: string; places: Place[] }
type Recommendation = { key: string; name: string; type: 'hotel' | 'food_drink' | 'activity'; why: string; price?: string; destination: string; country: string | null; tripOption?: string; day?: number | null; description?: string; source: 'friend' | 'you' | 'claude'; friendName: string; sourceItemId: string; placeId: string | null; lat: number | null; lng: number | null }
export type Turn = { role: 'user'; text: string } | { role: 'assistant'; text: string; recommendations: Recommendation[]; title?: string; summary?: string; ask?: Ask; sensitive?: string[]; tripDates?: { start: string; end: string }; tripDays?: number; rentals?: RentalSearch } | { role: 'preferences'; preferences: TravelPreferences }
type MapPlace = TripMapPlace & { lat: number | null; lng: number | null; color?: string; label?: string }

const categories = [{ value: 'hotel', label: 'Accommodation', eyebrow: 'Stay', Icon: Hotel }, { value: 'food_drink', label: 'Restaurants', eyebrow: 'Food & drink', Icon: Utensils }, { value: 'activity', label: 'Activities', eyebrow: 'Explore', Icon: Camera }, { value: 'transport', label: 'Transportation', eyebrow: 'Getting around', Icon: Plane }]
// One color per trip idea Claude suggests, chosen to stay distinct from the day colors used for the trip itself.
const optionColors = ['#c2410c', '#1d4ed8', '#7e22ce', '#0f766e', '#be185d', '#a16207', '#4d7c0f', '#b91c1c']
// Older saved chats have no tripOption, so fall back to grouping by country.
const optionOf = (rec: Recommendation) => rec.tripOption || rec.country || rec.destination

// Order within each suggested destination: where to stay, then what to do, then where to eat.
const sectionOrder = [{ type: 'hotel', label: 'Where to stay', Icon: Hotel }, { type: 'activity', label: 'Things to do', Icon: Camera }, { type: 'food_drink', label: 'Where to eat', Icon: Utensils }] as const
// The AI marks names with **bold**; show them bold instead of as asterisks.
function BoldText({ text }: { text: string }) {
  return <>{text.split(/(\*\*[^*\n]+\*\*)/g).map((part, index) => part.startsWith('**') && part.endsWith('**') && part.length > 4 ? <strong key={index} className="font-semibold">{part.slice(2, -2)}</strong> : part)}</>
}

function groupByOption(recs: Recommendation[]) {
  const groups = new Map<string, Recommendation[]>()
  for (const rec of recs) groups.set(optionOf(rec), [...(groups.get(optionOf(rec)) ?? []), rec])
  return [...groups.entries()]
}

type PastChat = { id: string; topic: string; summary?: string; updatedAt: string }

const starters = ['Surprise me with a long weekend', 'Where should we go this spring?', 'Somewhere new my friends haven’t been']

// A problem the server reported (as opposed to the connection dropping).
class AnswerError extends Error {}

// After the connection dropped: checks every 2 seconds (while the page is showing), for up to 3 minutes, for the
// conversation's saved answer, and returns its turns once they're all there.
async function savedAnswer(id: string, expected: number): Promise<Turn[] | null> {
  for (const until = Date.now() + 180_000; Date.now() < until;) {
    await new Promise(resolve => setTimeout(resolve, 2000))
    if (document.hidden) continue
    const response = await fetch(`/api/testplan/chat?chat=${encodeURIComponent(id)}`, { cache: 'no-store' }).catch(() => null)
    const data = response?.ok ? await response.json().catch(() => null) as { turns?: Turn[] } | null : null
    if (data?.turns && data.turns.length >= expected) return data.turns
  }
  return null
}

export default function TestPlanner({ embedded = false, texting = null, usualTravelers = null, trip: initialTrip, chat, history, landing = null, initialDraft = '', fromPlanner = false }: { embedded?: boolean; texting?: Texting | null; usualTravelers?: UsualTravelers | null; fromPlanner?: boolean; initialDraft?: string; trip: Trip | null; chat: { id: string; turns: Turn[] } | null; history: PastChat[]; landing?: Landing | null }) {
  const router = useRouter()
  // The trip the chat is filling, kept here so adding places updates "Your trip" in place (no page reload).
  const [trip, setTrip] = useState<Trip | null>(initialTrip)
  const [turns, setTurns] = useState<Turn[]>(chat?.turns ?? [])
  const chatId = useRef(chat?.id ?? '')
  const [draft, setDraft] = useState(initialDraft)
  const [thinking, setThinking] = useState(false)
  const [openerLength, setOpenerLength] = useState(0)
  // While an answer streams in: the reply so far, and a note such as "Checking live hotel prices…".
  const [streaming, setStreaming] = useState('')
  const [status, setStatus] = useState('')
  // …and the cards and the question's picker as each is written.
  const [streamingCards, setStreamingCards] = useState<Recommendation[]>([])
  const [streamingAsk, setStreamingAsk] = useState<Ask | null>(null)
  // An answer tapped in the picker while the reply is still finishing: sent as soon as it's done.
  const queued = useRef<string | null>(null)
  // Whether an answer is on its way, and the turns so far, read at the moment (state can be a render behind).
  const answering = useRef(false)
  const turnsNow = useRef(turns)
  useEffect(() => { turnsNow.current = turns })
  const [error, setError] = useState('')
  const [added, setAdded] = useState<Set<string>>(new Set())
  // Places being added right now (their cards say Adding…).
  const [adding, setAdding] = useState<Set<string>>(new Set())
  // The trip idea the map is zoomed in on (null: all of them).
  const [focus, setFocus] = useState<string | null>(null)
  // Running down one idea with the AI: an answer about a single idea brings that idea into focus.
  const answeredOptions = (() => { const last = turns.findLast(turn => turn.role === 'assistant'); return last && last.role === 'assistant' ? [...new Set(last.recommendations.map(optionOf))] : [] })()
  const answeredKey = answeredOptions.join('|')
  const [lastAnswered, setLastAnswered] = useState(answeredKey)
  if (answeredKey !== lastAnswered) { setLastAnswered(answeredKey); if (answeredOptions.length === 1) setFocus(answeredOptions[0]) }
  const addingSelected = adding.size > 0
  // Adds run one after another (so a new trip is made once), and the days are planned once the adding stops.
  const addQueue = useRef<Promise<void>>(Promise.resolve())
  const daysTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [notice, setNotice] = useState<{ count: number; title: string; href: string; days?: 'placing' | 'placed' } | null>(null)
  // 'auto' until changed: the map shows on desktop and starts hidden on phones, behind "Show map". Phones
  // don't load it (or look up its places) until it's shown.
  const [mapView, setMapView] = useState<'auto' | 'normal' | 'small' | 'hidden'>('auto')
  const [wide, setWide] = useState(false)
  useEffect(() => {
    const query = window.matchMedia('(min-width: 1024px)')
    const update = () => setWide(query.matches)
    update(); query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  // Arriving with a question about a place skips the setup questions.
  // Opened from a trip's planner: the chat is about that trip (it's sent with every message).
  const tripChat = fromPlanner && !!trip
  // Phones: past chats stay behind the "Past chats" button, so a new chat is the first thing you see.
  const [showHistory, setShowHistory] = useState(false)
  const tripId = useRef(trip?.id ?? '')
  const scroller = useRef<HTMLDivElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  // While typing on a phone, pin the message box just above the on-screen keyboard. Safari reports the visible
  // area (visualViewport); in the iPhone app that can lag or not change at all, so the app's keyboard plugin
  // also says how tall the keyboard is, and the box keeps clear of it either way.
  const form = useRef<HTMLFormElement>(null)
  const [pinnedTop, setPinnedTop] = useState<number | null>(null)
  // The start page and the chat each have their own message box, so it's set up again when the chat appears.
  const onLanding = !!landing && !trip && !turns.length
  useEffect(() => {
    const box = composer.current
    const viewport = window.visualViewport
    // On a trip page the box sits near the top of the page, in its place: pinning it floated it mid-screen over the
    // trip while typing (Jen, 12/2). Only the chat screen, whose box is at the bottom, pins it above the keyboard.
    if (!box || !viewport || embedded) return
    let typing = false
    let keyboard = 0
    // The page's height with the keyboard closed, per screen width (portrait and landscape). Only ever grows:
    // the page can come back from the background still shrunk, and a too-small value put the box at the top.
    const fullHeights = new Map<number, number>()
    const fullHeight = () => {
      const height = Math.max(fullHeights.get(window.innerWidth) ?? 0, window.innerHeight)
      fullHeights.set(window.innerWidth, height)
      return height
    }
    fullHeight()
    function measure() {
      const full = fullHeight()
      if (!typing || !viewport) return
      if (window.matchMedia('(min-width: 1024px)').matches) { setPinnedTop(null); return }
      const height = form.current?.offsetHeight ?? 64
      // If the page already shrank for the keyboard, its visible bottom is the keyboard's top. Only when it didn't
      // (the keyboard slides over the page) does the keyboard's own height need taking off.
      const shrank = !keyboard || viewport.height < full - keyboard / 2
      // When the keyboard slides over the page, its height is measured from the bottom of the screen, but the app's page
      // stops above the home bar (about 34pt on Face ID iPhones), so add that back or the box floats above the keyboard.
      const homeBar = Capacitor.isNativePlatform() && window.innerHeight > window.innerWidth && window.screen.height - full > 60 ? 34 : 0
      const keyboardTop = shrank ? viewport.offsetTop + viewport.height : viewport.offsetTop + full + homeBar - keyboard
      const top = keyboardTop - height - 8
      // A position up under the header means the numbers were off; leave the box where it normally sits.
      setPinnedTop(top > viewport.offsetTop + 80 ? top : null)
    }
    const later = () => { measure(); setTimeout(measure, 150); setTimeout(measure, 400) }
    function focus() { typing = true; later() }
    function blur() { typing = false; setPinnedTop(null) }
    box.addEventListener('focus', focus)
    box.addEventListener('blur', blur)
    box.addEventListener('input', measure)
    viewport.addEventListener('resize', measure)
    viewport.addEventListener('scroll', measure)
    window.addEventListener('resize', measure)
    const listeners: Promise<PluginListenerHandle>[] = []
    if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Keyboard')) listeners.push(
      Keyboard.addListener('keyboardWillShow', info => { keyboard = info.keyboardHeight; later() }),
      Keyboard.addListener('keyboardDidShow', info => { keyboard = info.keyboardHeight; measure() }),
      Keyboard.addListener('keyboardWillHide', () => { keyboard = 0 }),
    )
    return () => {
      box.removeEventListener('focus', focus); box.removeEventListener('blur', blur); box.removeEventListener('input', measure)
      viewport.removeEventListener('resize', measure); viewport.removeEventListener('scroll', measure); window.removeEventListener('resize', measure)
      for (const listener of listeners) void listener.then(handle => handle.remove()).catch(() => {})
      // The box being typed in can go without a blur (sending from the start page swaps it for the chat's): unpin, or
      // the chat's box stayed fixed mid-screen where the keyboard had been.
      setPinnedTop(null)
    }
  }, [onLanding, embedded])
  // The message box grows with what's typed (up to its max height), then scrolls.
  useEffect(() => {
    const box = composer.current
    if (!box) return
    box.style.height = 'auto'
    box.style.height = `${box.scrollHeight + 2}px`
  }, [draft])
  // Arriving with a question started: put the cursor at the end, ready to finish it.
  useEffect(() => {
    const box = composer.current
    if (box && initialDraft) box.setSelectionRange(box.value.length, box.value.length)
  }, [initialDraft])
  const endOfChat = useRef<HTMLDivElement>(null)
  const lastQuestion = useRef<HTMLParagraphElement>(null)
  // How many questions were asked when the view last moved, so it moves once per question: not again when the
  // reply arrives or its cards fill in later (that made the chat jump while you were reading).
  const shownQuestions = useRef<number | null>(null)
  const questions = turns.filter(turn => turn.role === 'user').length
  useEffect(() => {
    const box = scroller.current
    const question = lastQuestion.current
    if (shownQuestions.current === questions || !question) return
    // Opening a conversation shows its latest question and the reply, the part its title and summary describe
    // (earlier messages are above). Asking something puts your question at the top, with the reply filling in below.
    // Desktop: the messages scroll inside their panel. Phones: they flow with the page.
    const opening = shownQuestions.current === null
    shownQuestions.current = questions
    const behavior = opening ? 'auto' : 'smooth'
    if (box && box.scrollHeight > box.clientHeight) box.scrollTo({ top: box.scrollTop + question.getBoundingClientRect().top - box.getBoundingClientRect().top - 16, behavior })
    else question.scrollIntoView({ behavior, block: 'start' })
  }, [questions])

  const lastQuestionIndex = turns.findLastIndex(turn => turn.role === 'user')
  // While an answer is being written, it shows as a reply in progress: its text, cards and picker so far.
  const shownTurns: Turn[] = thinking && streaming ? [...turns, { role: 'assistant', text: streaming, recommendations: streamingCards, ...(streamingAsk ? { ask: streamingAsk } : {}) }] : turns
  const places = trip?.places ?? []
  const inTrip = (rec: Recommendation) => added.has(rec.key) || places.some(place => place.name.trim().toLowerCase() === rec.name.trim().toLowerCase())
  // The answer holding the latest plan, and its places not yet in the trip (for Add all).
  const planTurn = turns.findLastIndex(turn => turn.role === 'assistant' && turn.recommendations.length > 0)
  const unadded = latestPlan(turns)
  const allRecommendations = turns.flatMap(turn => turn.role === 'assistant' ? turn.recommendations : [])
  const options = [...new Set(allRecommendations.map(optionOf))]
  const colorOf = (rec: Recommendation) => optionColors[options.indexOf(optionOf(rec)) % optionColors.length]
  // Every suggestion from the conversation that isn't in the trip yet, once per place.
  const suggestions = [...new Map(allRecommendations.filter(rec => !inTrip(rec)).map(rec => [`${rec.name}|${rec.destination}`.toLowerCase(), rec])).values()]
  const legend = options.filter(option => suggestions.some(rec => optionOf(rec) === option))
  // One trip idea in focus (opened, or the only one in the latest answer): the map shows just its places, zoomed in.
  const focused = focus && legend.includes(focus) && legend.length > 1 ? focus : null
  const mapPlaces: MapPlace[] = [
    ...places.filter(place => place.type !== 'transport' || place.placeId || validMapLocation(place)).map(place => ({ id: place.id, name: place.name, city: place.destination, type: place.type as MapPlace['type'], day: place.day, placeId: place.placeId ?? undefined, lat: place.lat, lng: place.lng })),
    // The plain name is what gets located on the map; "Suggested" only belongs in the pin's label.
    ...suggestions.filter(rec => !focused || optionOf(rec) === focused).map(rec => ({ id: rec.key, name: rec.name, city: [rec.destination, rec.country].filter(Boolean).join(', '), type: rec.type, day: null, placeId: rec.placeId ?? undefined, lat: rec.lat, lng: rec.lng, color: colorOf(rec), label: `Suggested · ${optionOf(rec)}` })),
  ]

  // Already on a blank chat (past chats listed above it on phones): close the list and go to the message box.
  function startNewChat() {
    if (!turns.length) { setShowHistory(false); requestAnimationFrame(() => { composer.current?.scrollIntoView({ block: 'center' }); composer.current?.focus() }); return }
    // A trip's chat starts over on the same trip; otherwise a fresh chat with no trip.
    chatId.current = ''; tripId.current = tripChat && trip ? trip.id : ''; setTurns([]); setAdded(new Set()); setError(''); setNotice(null); setFocus(null)
    if (!tripChat) setTrip(null)
    // On the trip page: start over right there.
    if (embedded) return
    router.push(tripChat && trip ? `/testplan?trip=${trip.id}&from=planner&new=1` : '/testplan?new=1')
  }

  // The cards' descriptions are written just after the answer (so the cards themselves arrive sooner).
  async function describeCards(id: string) {
    const response = await fetch('/api/testplan/describe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId: id }) }).catch(() => null)
    const found = (response?.ok ? (await response.json().catch(() => null) as { descriptions?: Record<string, string> } | null)?.descriptions : null) ?? {}
    if (!Object.keys(found).length) return
    setTurns(current => current.map(turn => turn.role === 'assistant'
      ? { ...turn, recommendations: turn.recommendations.map(rec => !rec.description && found[rec.key] ? { ...rec, description: found[rec.key] } : rec) } : turn))
  }

  async function send(text: string, preferences?: TravelPreferences) {
    const message = text.trim()
    if (!message || answering.current) return
    answering.current = true
    setThinking(true); setError(''); setDraft(''); setShowHistory(false); setOpenerLength(0)
    const pending: Turn[] = [...(preferences ? [{ role: 'preferences' as const, preferences }] : []), { role: 'user', text: message }]
    // The conversation's turns once this answer is saved: the ones so far, these, and the reply.
    const before = turnsNow.current
    const expected = before.length + pending.length + 1
    setTurns(current => [...current, ...pending])
    try {
      const response = await fetch('/api/testplan/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId: chatId.current, message, tripId: tripId.current, preferences }) })
      // Problems before the answer starts come back as plain JSON.
      if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('ndjson')) {
        const data = await response.json().catch(() => ({}))
        throw new AnswerError(data.error || 'Something went wrong.')
      }
      // The answer streams in as lines of JSON: the reply as it's written, then the place cards when it's done.
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
      let buffer = '', finished = false, cards = 0, approved: Turn[] | null = null, changedTrip = false
      while (!finished) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += value
        const lines = buffer.split('\n'); buffer = lines.pop() ?? ''
        for (const line of lines.filter(Boolean)) {
          const event = JSON.parse(line) as { type: string; text?: string; error?: string; chatId?: string; reply?: string; recommendations?: Recommendation[]; ask?: Ask; sensitive?: string[]; card?: Recommendation; tripDates?: { start: string; end: string }; tripDays?: number; addToTrip?: boolean; rentals?: RentalSearch; changed?: { text: string; url: string }[] }
          // The address stays as it is: saving places refreshes this page from the server, and a different address
          // would rebuild it from scratch (losing your place in the chat and what you've picked).
          if (event.type === 'start') chatId.current = event.chatId ?? chatId.current
          // The router's opening line, before the reply itself: the shimmer still says it's planning.
          else if (event.type === 'opener') { setOpenerLength((event.text ?? '').length); setStreaming(event.text ?? '') }
          else if (event.type === 'delta') { setStatus(''); setStreaming(current => current + (event.text ?? '')) }
          else if (event.type === 'reply') setStreaming(event.text ?? '')
          else if (event.type === 'card' && event.card) { const next = event.card; setStreamingCards(current => [...current, next]) }
          else if (event.type === 'ask') setStreamingAsk(event.ask ?? null)
          else if (event.type === 'reset') { setStreamingCards([]); setStreamingAsk(null) }
          else if (event.type === 'status') setStatus(event.text ?? '')
          else if (event.type === 'error') throw new AnswerError(event.error || 'Something went wrong.')
          else if (event.type === 'done') {
            chatId.current = event.chatId ?? ''
            const reply: Turn = { role: 'assistant', text: event.reply ?? '', recommendations: event.recommendations ?? [], ...(event.ask ? { ask: event.ask } : {}), ...(event.sensitive?.length ? { sensitive: event.sensitive } : {}), ...(event.tripDates ? { tripDates: event.tripDates } : {}), ...(event.tripDays ? { tripDays: event.tripDays } : {}), ...(event.rentals ? { rentals: event.rentals } : {}) }
            setTurns(current => [...current, reply])
            // "Looks good": the latest plan's places go into the trip (no tapping each one).
            if (event.addToTrip) approved = [...before, ...pending, reply]
            // The chat changed the trip with its tools (a day or place removed…): show the trip as it is now.
            if (event.changed?.length) changedTrip = true
            cards = event.recommendations?.length ?? 0
            finished = true
          }
        }
      }
      if (!finished) throw new Error('The answer was cut off. Please try again.')
      if (cards) void describeCards(chatId.current)
      if (approved) { const plan = latestPlan(approved); if (plan.length) void addSelected(plan, approved) }
      if (changedTrip && tripId.current) { const fresh = await plannerTrip(tripId.current).catch(() => null); if (fresh) setTrip(fresh); if (embedded) router.refresh() }
    } catch (caught) {
      // The connection dropped (say, switching to another app): the answer is still being saved, so wait for it.
      if (!(caught instanceof AnswerError) && chatId.current) {
        setStreaming(''); setStatus('Still working on it…')
        const saved = await savedAnswer(chatId.current, expected)
        if (saved) { setTurns(saved); void describeCards(chatId.current); return }
      }
      setTurns(current => current.slice(0, -pending.length)); if (!preferences) setDraft(message)
      setError(caught instanceof Error && caught.message && caught instanceof AnswerError ? caught.message : 'Lost the connection. Please try again.')
    } finally {
      setThinking(false); setStreaming(''); setStatus(''); setStreamingCards([]); setStreamingAsk(null)
      answering.current = false
      const next = queued.current
      if (next) { queued.current = null; void send(next) }
    }
  }


  // The places in the chat's latest plan (its most recent answer with places) not already in the trip. A day-by-day
  // plan is the places on its days (not the "More ideas", such as a second hotel to choose from); otherwise one hotel
  // per town, the first suggested, so Add all doesn't book you into two.
  function latestPlan(all: Turn[]) {
    const last = all.findLast(turn => turn.role === 'assistant' && turn.recommendations.length > 0)
    if (!last || last.role !== 'assistant') return []
    const recs = last.recommendations.some(rec => rec.day) ? last.recommendations.filter(rec => rec.day) : last.recommendations
    const towns = new Set<string>()
    return recs.filter(rec => { if (rec.type !== 'hotel' || recs.some(other => other.day)) return true; const town = rec.destination.trim().toLowerCase(); if (towns.has(town)) return false; towns.add(town); return true }).filter(rec => !inTrip(rec))
  }
  // Adds places to the trip this chat is working on (a new trip when it has none yet): one tapped place, or a whole
  // plan ("Looks good" or Add all), with the conversation as it now stands.
  function addSelected(list: Recommendation[], conversation: Turn[] = turns) {
    const recs = list.filter(rec => !adding.has(rec.key))
    if (!recs.length) return
    setAdding(current => new Set([...current, ...recs.map(rec => rec.key)])); setError('')
    addQueue.current = addQueue.current.then(() => addPlaces(recs, conversation))
  }
  async function addPlaces(recs: Recommendation[], turns: Turn[]) {
    const choice = tripId.current || 'new'
    // A chat that just made its trip goes to the trip's page, carrying on there (the chat at the top).
    const madeTrip = choice === 'new' && !embedded
    try {
      // Their Google places first (all at once), so the planner can show photos and map pins.
      const placeIds = await Promise.all(recs.map(rec => rec.placeId ? Promise.resolve(rec.placeId) : loadPickInfo(rec).then(info => info.placeId, () => null)))
      let planId = choice, title = trip?.title || 'your trip'
      // The trip's dates, when the chat has settled them: a new trip starts with them, and a trip without dates gets them.
      const chatDates = [...turns].reverse().find((turn): turn is Extract<Turn, { role: 'assistant' }> => turn.role === 'assistant' && !!turn.tripDates)?.tripDates ?? null
      // Or just how many days, when they gave a length without dates.
      const chatDays = chatDates ? null : [...turns].reverse().find((turn): turn is Extract<Turn, { role: 'assistant' }> => turn.role === 'assistant' && !!turn.tripDays)?.tripDays ?? null
      // Who it's for, from who's going (the chat's latest answer, else the usual group).
      const chatAudience = audienceFor(turns.flatMap(turn => turn.role === 'user' ? [readTravelers(turn.text)] : []).filter(Boolean).at(-1) ?? usualTravelers) ?? 'family'
      if (choice === 'new') {
        const form = new FormData()
        for (const [key, value] of Object.entries({ clientId: crypto.randomUUID(), title: '', destination: [recs[0].destination, recs[0].country].filter(Boolean).join(', '), audience: chatAudience, format: chatDates || chatDays ? 'auto' : 'itinerary', startDate: chatDates?.start ?? '', endDate: chatDates?.end ?? '', durationDays: chatDays ? String(chatDays) : '' })) form.set(key, value)
        const result = await startPlan(form)
        if (result.error || !result.id) throw new Error(result.error || 'Could not start the trip.')
        planId = result.id; title = 'your new trip'
      }
      else if (chatDates) await setPlanDatesIfMissing(planId, chatDates.start, chatDates.end).catch(() => null)
      else if (chatDays) await setPlanDaysIfMissing(planId, chatDays).catch(() => null)
      // A chat with no trip yet now fills this one.
      if (!tripId.current) { tripId.current = planId; if (chatId.current) await linkPlanChat(chatId.current, planId) }
      const done: string[] = []
      const addOne = async (rec: Recommendation, index: number) => {
        const form = new FormData()
        for (const [key, value] of Object.entries({ name: rec.name, type: rec.type, destination: [rec.destination, rec.country].filter(Boolean).join(', '), notes: `${rec.why}${rec.friendName ? ` — via ${rec.friendName}` : ''}`, clientId: crypto.randomUUID(), day: rec.day ? String(rec.day) : '', source: 'ai' })) form.set(key, value)
        if (placeIds[index]) form.set('placeId', placeIds[index]!)
        const result = await addPlanPlace(planId, form).catch(() => ({ error: 'Could not add it.' }))
        if (result.error) setError(`${rec.name}: ${result.error}`); else done.push(rec.key)
      }
      // Hotels first, so the restaurants and sights that follow join the stay around them, and one place per town before
      // the rest (so each town is made once); then everything else at the same time, a few at once, which is much
      // quicker than one by one.
      const ordered = [...recs.entries()].sort(([, a], [, b]) => Number(b.type === 'hotel') - Number(a.type === 'hotel'))
      const towns = new Set<string>(), first: typeof ordered = [], rest: typeof ordered = []
      for (const entry of ordered) { const town = entry[1].destination.trim().toLowerCase(); if (entry[1].type === 'hotel' || !towns.has(town)) { towns.add(town); first.push(entry) } else rest.push(entry) }
      for (const [index, rec] of first) await addOne(rec, index)
      for (let start = 0; start < rest.length; start += 5) await Promise.all(rest.slice(start, start + 5).map(([index, rec]) => addOne(rec, index)))
      // Stops the AI made on its own fold into the trip, instead of the planner asking about each one.
      if (done.length) await tidyAiPlaces(planId).catch(() => null)
      setAdded(current => new Set([...current, ...done]))
      if (madeTrip && done.length) { router.push(`/plan/${planId}?chat=open${recs.some(rec => done.includes(rec.key) && !rec.day) ? '&days=1' : ''}`); return }
      const fresh = await plannerTrip(planId).catch(() => null); if (fresh) { setTrip(fresh); title = fresh.title || title }
      setNotice(current => ({ count: (current?.href === `/plan/${planId}` ? current.count : 0) + done.length, title, href: `/plan/${planId}`, days: done.length ? 'placing' : current?.days }))
      // Then onto days, following the day-by-day plan the chat gave (a trip without a length keeps them unscheduled),
      // once a few quick taps in a row are done.
      // Places the chat already put on a day go straight onto it; only the rest need planning.
      const undated = recs.some(rec => done.includes(rec.key) && !rec.day)
      // On the trip page, the trip below shows what was added.
      if (embedded && done.length) router.refresh()
      if (done.length && !undated) setNotice(current => current ? { ...current, days: current.days === 'placing' && daysTimer.current ? 'placing' : 'placed' } : current)
      else if (done.length) { if (daysTimer.current) clearTimeout(daysTimer.current); daysTimer.current = setTimeout(() => { daysTimer.current = null; void placeOnDays(planId, title) }, 2500) }
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not add these places.') }
    finally { setAdding(current => { const next = new Set(current); for (const rec of recs) next.delete(rec.key); return next }) }
  }

  // Added picks go straight onto days (they can be moved in the trip), following the chat's own day-by-day plan.
  async function placeOnDays(planId: string, title: string) {
    const guide = turns.flatMap(turn => turn.role === 'assistant' && turn.text ? [turn.text] : []).slice(-4).join('\n\n')
    let placed = false
    try {
      const response = await fetch(`/api/plan/${planId}/organize`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apply: true, guide }) })
      placed = response.ok && ((await response.json().catch(() => null))?.applied ?? 0) > 0
    } catch { /* stays unscheduled; Plan my days with AI is on the trip */ }
    if (placed && planId === tripId.current) { const fresh = await plannerTrip(planId).catch(() => null); if (fresh) setTrip(fresh) }
    if (placed && embedded) router.refresh()
    setNotice(current => current?.href === `/plan/${planId}` ? { ...current, title, days: placed ? 'placed' : undefined } : current)
  }

  // The conversation (also shown inside the trip page) and its message box.
  const messages = <>
          {!turns.length && !tripChat && <div className="text-sm text-muted"><p>Postcard uses your trips and your friends’ trips—their ratings and notes—plus its own picks. Try:</p><div className="mt-3 flex flex-wrap gap-2">{starters.map(starter => <button key={starter} type="button" onClick={() => void send(starter)} className="chip text-left">{starter}</button>)}</div></div>}
          {shownTurns.map((turn, index) => turn.role === 'preferences'
            // The question already says the choices in words: no separate summary.
            ? (next => next?.role === 'user' && next.text.startsWith(PICKS_PREFIX) && next.text !== SETUP_MESSAGE ? null : <PreferencesSummary key={index} preferences={turn.preferences} />)(turns[index + 1])
            : turn.role === 'user'
            ? <p key={index} ref={index === lastQuestionIndex ? lastQuestion : undefined} className="ml-auto w-fit max-w-[85%] scroll-mt-28 whitespace-pre-wrap rounded-2xl rounded-br-sm bg-ink px-4 py-2 text-sm text-white">{turn.text}</p>
            : <div key={index} className="space-y-3">
              {/* Airbnb and Vrbo searches for its rental suggestions (it can't see their prices), right under the paragraph
                  that mentions them rather than at the end of a long reply. */}
              {splitAtRentals(turn.text, !!turn.rentals).map((part, at) => <Fragment key={at}>
                {part && <p className="max-w-[92%] whitespace-pre-wrap text-sm leading-relaxed"><BoldText text={part} /></p>}
                {at === 0 && turn.rentals && <RentalLinks search={turn.rentals} />}
              </Fragment>)}
              {/* The latest question's answers to tap (choices, dates, who's going) instead of typing. */}
              {/* A health detail they asked it to remember: kept only if they tap Save (Washington's health data law). */}
              {turn.sensitive?.length && index === shownTurns.length - 1 ? <RememberConsent items={turn.sensitive} /> : null}
              {turn.ask && index === shownTurns.length - 1 && <AskPicker key={index} ask={turn.ask} usual={usualTravelers} days={[...shownTurns.slice(0, index + 1)].reverse().find((earlier): earlier is Extract<Turn, { role: 'assistant' }> => earlier.role === 'assistant' && !!earlier.tripDays)?.tripDays ?? null} disabled={false} waiting={thinking} onAnswer={text => { if (answering.current) queued.current = text; else void send(text) }} />}
              {/* Each option folds up to its name, places and counts; tap to see its cards. A single plan starts open (and
                  stays as you left it while its cards arrive: it used to fold shut at the fifth card and jump the page). */}
              {groupByOption(turn.recommendations).map(([option, recs], _i, options) => <details key={option} open={options.length === 1} onToggle={event => { const open = event.currentTarget.open; setFocus(current => open ? option : current === option ? null : current) }} className="group rounded-xl border-l-4 bg-cream py-3 pl-3 pr-2" style={{ borderColor: colorOf(recs[0]) }}>
                <summary className="flex cursor-pointer list-none items-start gap-2 [&::-webkit-details-marker]:hidden">
                  <ChevronRight size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-muted transition-transform group-open:rotate-90" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-[family-name:var(--font-playfair)] text-lg leading-tight" style={{ color: colorOf(recs[0]) }}>{option}</span>
                    <span className="block text-xs text-muted">{(towns => towns.length > 3 ? `${towns.slice(0, 3).join(' · ')} & more` : towns.join(' · '))([...new Set(recs.map(rec => rec.destination.split(',')[0].trim()).filter(Boolean))])}</span>
                    <span className="mt-0.5 block text-xs text-ink-soft">{([['hotel', 'hotel', 'hotels'], ['food_drink', 'restaurant', 'restaurants'], ['activity', 'thing to do', 'things to do']] as const).map(([type, one, many]) => { const n = recs.filter(rec => rec.type === type).length; return n ? `${n} ${n === 1 ? one : many}` : null }).filter(Boolean).join(' · ')}</span>
                  </span>
                </summary>
                {/* A day-by-day plan shows by day (hotel, things to do, then meals); otherwise by kind of place. */}
                {(recs.some(rec => rec.day) ? [...[...new Set(recs.flatMap(rec => rec.day ? [rec.day] : []))].sort((a, b) => a - b).map(day => ({ key: `day-${day}`, label: `Day ${day}`, Icon: CalendarDays, items: recs.filter(rec => rec.day === day).sort((a, b) => sectionOrder.findIndex(section => section.type === a.type) - sectionOrder.findIndex(section => section.type === b.type)) })), { key: 'more', label: 'More ideas', Icon: Sparkles, items: recs.filter(rec => !rec.day) }]
                  : sectionOrder.map(({ type, label, Icon }) => ({ key: type, label, Icon, items: recs.filter(rec => rec.type === type) }))).map(({ key, label, Icon, items }) => items.length > 0 && <div key={key} className="mt-3">
                  <h4 className="type-label mb-1.5 flex items-center gap-1.5"><Icon size={12} />{label}</h4>
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,250px),1fr))] gap-2">{items.map(rec => <RecommendationCard key={rec.key} rec={rec} color={colorOf(rec)} grouped added={inTrip(rec)} adding={adding.has(rec.key)} onAdd={() => addSelected([rec])} />)}</div>
                </div>)}
              </details>)}
              {/* The latest plan: add every place at once, instead of tapping each one. */}
              {index === planTurn && !thinking && unadded.length > 0 && <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <button type="button" onClick={() => addSelected(unadded)} disabled={addingSelected} className="btn btn-primary btn-sm"><Plus size={16} />{addingSelected ? 'Adding…' : `Add all ${unadded.length} to ${trip?.id ? 'your trip' : 'a new trip'}`}</button>
                <span className="text-xs text-muted">or add places one by one</span>
              </div>}
              {/* The latest answer ends with a way to the trip it's filling. */}
              {trip?.id && !embedded && index === shownTurns.length - 1 && !thinking && <Link href={`/plan/${trip.id}`} className="inline-flex items-center gap-1 text-sm font-semibold text-link underline underline-offset-2">Open {trip.title || 'your trip'}<ArrowUpRight size={16} /></Link>}
            </div>)}
          {/* What was just added, where, and whether it's on days yet. */}
          {notice && <p role="status" className="flex items-start gap-1.5 text-sm text-ink"><Check size={16} className="mt-0.5 shrink-0 text-link" /><span>Added {notice.count} {notice.count === 1 ? 'place' : 'places'} to {embedded ? 'this trip' : <Link href={notice.href} className="font-semibold text-link underline underline-offset-2">{notice.title}</Link>}{notice.days === 'placing' ? <>. <span className="text-shimmer">Putting them on days…</span></> : notice.days === 'placed' ? ' and put them on days.' : '.'}</span></p>}
          {thinking && <p role="status" className="text-shimmer text-sm">{status || (streaming.length > openerLength ? 'Finding the places…' : 'Planning in progress…')}</p>}
  </>
  // A PDF, document or screenshot attached (paperclip) or dropped on the chat goes to the trip's importer: on the trip's
  // page it opens there; otherwise it's handed over to the trip's page, or to New trip's import when the chat has no trip.
  function attach(list: FileList | File[] | null | undefined) {
    const files = importable(list)
    if (!files.length || offerFiles(files)) return
    holdFiles(files)
    router.push(tripId.current ? `/plan/${tripId.current}` : '/plan?import=1')
  }
  const dropFiles = {
    onDragOver: (event: React.DragEvent) => { if (carriesFiles(event)) event.preventDefault() },
    onDrop: (event: React.DragEvent) => { if (!carriesFiles(event)) return; event.preventDefault(); event.stopPropagation(); attach(event.dataTransfer.files) },
  }
  const composerForm = (sticky: boolean) => (
        <form ref={form} style={pinnedTop === null ? undefined : { position: 'fixed', top: pinnedTop, left: 12, right: 12, bottom: 'auto', zIndex: 60 }} className={`${sticky ? 'sticky bottom-[calc(var(--app-bottom-clearance)-1.5rem)] pb-[calc(0.75rem+1.5rem)] lg:static lg:pb-3' : ''} z-10 flex items-end gap-2 border-t border-line-soft bg-card p-3 ${pinnedTop !== null ? 'rounded-2xl border shadow-pop' : onLanding ? 'rounded-2xl border' : 'rounded-b-2xl'}`} onSubmit={event => { event.preventDefault(); void send(draft) }}>
          <label className="btn-icon size-11 cursor-pointer" title="Add a PDF, document or screenshot"><span className="sr-only">Add a PDF, document or screenshot to the trip</span><Paperclip size={18} />
            <input key={draft ? 'a' : 'b'} type="file" multiple hidden accept=".pdf,.docx,.xlsx,.xls,.csv,.txt,.html,.htm,image/jpeg,image/png,image/gif,image/webp" onChange={event => attach(event.target.files)} /></label>
          <textarea ref={composer} autoFocus={!!initialDraft} value={draft} onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(draft) } }} rows={1} maxLength={4000} placeholder={tripChat ? 'Ask about this trip…' : onLanding ? 'Ask Postcard anything…' : 'Ask about a place or a trip…'} aria-label="Message Postcard" className="field max-h-40 flex-1 resize-none overflow-y-auto" />
          {/* Pressing Send mustn't take focus from the message box: on a phone that closes the keyboard, the box drops from
              above it to the bottom, and the tap lands where Send used to be (it took two taps to send). */}
          <button type="submit" disabled={thinking || !draft.trim()} onPointerDown={event => event.preventDefault()} onMouseDown={event => event.preventDefault()} aria-label="Send" className="btn btn-primary w-11 shrink-0 !px-0"><ArrowUp size={18} /></button>
        </form>
  )

  // On the trip page: just the conversation and its message box (the trip itself is the page around it).
  if (embedded) return <section aria-label="Chat with Postcard" className="flex flex-col text-ink" {...dropFiles}>
    <div ref={scroller} className="max-h-[min(60dvh,560px)] min-h-20 space-y-4 overflow-y-auto p-4" aria-live="polite">
      {turns.length > 0 && <button type="button" disabled={thinking} onClick={startNewChat} className="flex items-center gap-1 text-xs font-semibold text-link underline underline-offset-2"><SquarePen size={12} />Start a new chat</button>}
      {!turns.length && <p className="text-sm text-muted">Ask anything about this trip: plan the days, find a dinner spot near the hotel, or check what&apos;s open.</p>}
      {messages}
    </div>
    {error && <p role="alert" className="px-4 pb-2 text-sm text-danger">{error}</p>}
    {composerForm(false)}
  </section>

  // A new chat that isn't about a trip starts on the Plan with Postcard page; asking switches to the chat.
  if (onLanding) return <>
    <PlanLanding texting={texting} history={history} busy={thinking} onSend={text => void send(text)} composer={composerForm(false)} />
    {error && <p role="alert" className="mx-auto max-w-2xl px-4 pb-6 text-sm text-danger">{error}</p>}
  </>

  return <div {...dropFiles} className={`mx-auto grid max-w-[1440px] gap-4 px-4 pt-4 text-ink lg:h-[calc(100dvh-4.5rem-var(--app-bottom-clearance))] ${mapView === 'hidden' ? 'lg:grid-cols-[220px_minmax(0,1fr)]' : mapView === 'small' ? 'lg:grid-cols-[220px_minmax(0,1fr)_320px]' : 'lg:grid-cols-[220px_minmax(0,1fr)_minmax(0,1.1fr)]'}`}>
    {/* Desktop: past conversations down the left. */}
    <aside aria-label="Past chats" className="panel hidden min-h-0 flex-col overflow-hidden lg:flex">
      <p className="flex items-center gap-2 border-b border-line-soft px-4 py-3 text-xs font-semibold uppercase tracking-wide text-link"><History size={14} />{tripChat ? 'This trip’s chats' : 'Past chats'}</p>
      {history.length ? <div className="min-h-0 overflow-y-auto p-2"><PastChats history={history} currentId={chat?.id} fromTrip={tripChat} /></div> : <p className="p-4 text-sm text-muted">Your conversations will appear here.</p>}
    </aside>
    <div className="flex min-h-0 flex-col gap-4">
      {/* No trip yet: just the map switch. With a trip: its name and places, as they're added. */}
      {!trip && !places.length ? (mapView === 'hidden' || mapView === 'auto') && <div className={`flex justify-end text-sm font-semibold text-link ${mapView === 'auto' ? 'lg:hidden' : ''}`}><button type="button" onClick={() => setMapView('normal')} className="inline-flex min-h-9 items-center gap-1"><MapIcon size={14} />Show map</button></div>
      : <section aria-label="Your trip" className={`panel min-h-0 overflow-y-auto p-4 ${places.length ? 'lg:flex-1' : 'lg:flex-none'} ${tripChat ? 'order-last lg:order-none' : ''}`}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="type-title">{trip?.title ?? 'Your next trip'}</h1>
          <div className="flex items-center gap-4 text-sm font-semibold text-link">
            {/* For a trip the chat built, a link to open it. From the planner, the header's Back returns there. */}
            {trip && !fromPlanner && <Link href={`/plan/${trip.id}`}>Open in planner →</Link>}
            {(mapView === 'hidden' || mapView === 'auto') && <button type="button" onClick={() => setMapView('normal')} className={`inline-flex items-center gap-1 ${mapView === 'auto' ? 'lg:hidden' : ''}`}><MapIcon size={14} />Show map</button>}
          </div>
        </div>
        {places.length > 0 && categories.map(category => { const items = places.filter(place => place.type === category.value); return items.length > 0 && <section key={category.value} className="mt-5"><div className={`${styles.categoryHeading} ${styles[category.value]}`}><h3><span className={styles.categoryIcon}><category.Icon size={17} /></span>{category.label}</h3><span className={styles.count}>{items.length} {items.length === 1 ? 'place' : 'places'}</span></div><div className="space-y-3">{items.map(place => <article key={place.id} className={`${planningStyles.place} ${styles[category.value]}`}><div className={`${styles.card} ${planningStyles.card}`}>
            <PlacePhoto itemId={place.id} name={place.name} photos={place.photos} thumbnailClass={styles.thumbnail} fallback={<div className={styles.keepsake} aria-hidden="true"><span>{category.eyebrow}</span><category.Icon size={25} strokeWidth={1} /><span>{place.name.split(/\s+/).map(word => word[0]).slice(0, 3).join('')}</span></div>} />
            <div className={styles.cardBody}><p className={styles.eyebrow}>{category.eyebrow}{place.day !== null && ` · Day ${place.day}`}</p><h3 className={styles.placeName}>{place.name}</h3><p className={planningStyles.location}>{place.destination}</p>{place.notes && <p className={styles.note}>{place.notes}</p>}</div>
          </div></article>)}</div></section> })}
      </section>}

      {texting && !embedded && <TextingNote texting={texting} />}
      {/* Above the chat: start over, or (on phones) open a past conversation. From a trip's planner, those are the
          trip's own chats, and the trip's places sit below the chat on phones so the chat comes first. */}
      <div className="flex gap-2">
        <button type="button" disabled={thinking} onClick={startNewChat} className="btn btn-outline flex-1"><SquarePen size={16} />Start a new chat</button>
        {history.length > 0 && <button type="button" onClick={() => setShowHistory(value => !value)} aria-expanded={showHistory} aria-controls="past-chats-phone" className="btn btn-outline lg:hidden"><History size={16} />Past chats</button>}
      </div>
      {showHistory && history.length > 0 && <div id="past-chats-phone" className="panel p-2 lg:hidden"><p className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-link">{tripChat ? 'This trip’s chats' : 'Past chats'}</p><PastChats history={history} currentId={chat?.id} limit={5} fromTrip={tripChat} /></div>}

      <section aria-label="Chat with Postcard" className="panel flex min-h-0 flex-col lg:h-auto lg:flex-[1.2]">
        <div ref={scroller} className="min-h-0 flex-1 space-y-4 p-4 lg:overflow-y-auto" aria-live="polite">
          {messages}
        </div>
        {error && <p role="alert" className="px-4 pb-2 text-sm text-danger">{error}</p>}
        <div ref={endOfChat} aria-hidden="true" style={{ scrollMarginBottom: 'calc(var(--app-bottom-clearance) + 4.5rem)' }} />
        {/* On phones the composer sticks just above the bottom navigation so it is always reachable. */}
        {composerForm(true)}
      </section>
    </div>

    {mapView === 'hidden' || (mapView === 'auto' && !wide) ? null
    : <section aria-label="Map" className={`panel relative isolate order-first overflow-hidden lg:order-none lg:h-auto ${mapView === 'small' ? 'h-[22dvh]' : 'h-[32dvh]'}`}>
      <div className="absolute right-3 top-3 z-[1000] flex gap-1.5">
        <button type="button" onClick={() => setMapView(mapView === 'small' ? 'normal' : 'small')} aria-label={mapView === 'small' ? 'Restore map size' : 'Shrink map'} title={mapView === 'small' ? 'Restore map size' : 'Shrink map'} className="flex size-9 items-center justify-center rounded-lg border border-line bg-card/95 text-ink shadow-card hover:bg-white">{mapView === 'small' ? <Maximize2 size={16} /> : <Minimize2 size={16} />}</button>
        <button type="button" onClick={() => setMapView('hidden')} aria-label="Hide map" title="Hide map" className="flex size-9 items-center justify-center rounded-lg border border-line bg-card/95 text-ink shadow-card hover:bg-white"><EyeOff size={16} /></button>
      </div>
      <TripMap places={mapPlaces} />
      {legend.length > 0 && <div aria-label="Trip ideas on the map" className="absolute bottom-3 left-3 z-[1000] max-w-[70%] space-y-1 rounded-xl bg-card/95 px-3 py-2 text-xs shadow-card">
        {focused && <button type="button" onClick={() => setFocus(null)} className="chip !min-h-6 mb-1">Show all {legend.length} ideas</button>}
        {legend.filter(option => !focused || option === focused).map(option => <p key={option} className="flex items-center gap-2"><span aria-hidden="true" className="size-3 shrink-0 rounded-full border-2 border-white shadow-card" style={{ background: optionColors[options.indexOf(option) % optionColors.length] }} /><span className="truncate">{option}</span></p>)}
      </div>}
    </section>}

  </div>
}

function RecommendationCard({ rec, color, grouped = false, added, adding, onAdd }: { rec: Recommendation; color: string; grouped?: boolean; added: boolean; adding: boolean; onAdd: () => void }) {
  const category = categories.find(category => category.value === rec.type) ?? categories[2]
  const [open, setOpen] = useState(false)
  // Tap to add it to the trip this chat is working on.
  const addButton = <button type="button" onClick={onAdd} disabled={added || adding} className="chip">{added ? <><Check size={14} />Added</> : adding ? 'Adding…' : <><Plus size={14} />Add to trip</>}</button>
  return <article className="panel-inset flex flex-col p-3 transition-shadow hover:shadow-card">
    <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label={`View details for ${rec.name}`} className="flex flex-1 flex-col text-left">
      {/* In a grouped reply the idea and category are already in the headings above. */}
      {!grouped && <p className="mb-1 flex w-full items-center gap-1.5 text-label font-semibold uppercase tracking-wider text-muted"><span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ background: color }} /><span className="min-w-0 truncate" style={{ color }}>{optionOf(rec)}</span><span aria-hidden="true">·</span><category.Icon size={12} className="shrink-0" />{category.eyebrow}</p>}
      <h3 className="type-card">{rec.name}</h3>
      <p className="text-xs text-muted">{[rec.destination, rec.country].filter(Boolean).join(', ')}</p>
      {rec.price && <p className="mt-2 text-sm font-semibold text-ink">{rec.price}</p>}
      <p className="mt-2 flex-1 text-sm">{rec.why}</p>
      <span className="mt-2 text-xs font-semibold text-link">{rec.source === 'claude' ? 'Photos & details →' : rec.source === 'you' ? 'Your notes & photos →' : `${rec.friendName}’s notes & photos →`}</span>
    </button>
    <div className="mt-3 flex items-center justify-between gap-2">
      <SourceBadge rec={rec} />
      {addButton}
    </div>
    {open && <PickDetails rec={rec} color={color} addButton={addButton} onClose={() => setOpen(false)} />}
  </article>
}

function PreferencesSummary({ preferences }: { preferences: TravelPreferences }) {
  const budget = BUDGETS.find(option => option.value === preferences.budget)
  const when = preferences.when === 'Specific dates' && preferences.startDate ? `${formatDate(preferences.startDate)}${preferences.endDate ? ` – ${formatDate(preferences.endDate)}` : ''}` : preferences.when
  const parts = [preferences.travelers && (TRAVELER_LABELS[preferences.travelers as keyof typeof TRAVELER_LABELS] ?? preferences.travelers), preferences.length, when,
    preferences.distance && `${preferences.distance}${preferences.from ? ` from ${preferences.from}` : ''}`, budget?.label, preferences.destinationTypes.join(', '), preferences.activities.join(', '),
    preferences.vibes?.join(', '), preferences.friends?.length && `With ${preferences.friends.map(name => name.split(' ')[0]).join(', ')}’s places`].filter(Boolean)
  return <p className="ml-auto w-fit max-w-[85%] rounded-2xl border border-mist-line bg-mist px-4 py-2 text-xs text-ink"><span className="font-semibold">This trip:</span> {parts.join(' · ')}</p>
}

function SourceBadge({ rec }: { rec: Recommendation }) {
  return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-label font-semibold ${rec.source === 'claude' ? 'bg-mist text-link' : 'bg-mist text-link'}`}>{rec.source === 'claude' ? <><Sparkles size={12} />Postcard’s pick</> : rec.source === 'you' ? <><MapPin size={12} />Your past trip</> : <><Users size={12} />{rec.friendName}</>}</span>
}

type PickInfo = { author: string | null; notes: string | null; rating: number | null; description: string | null; googleRating?: { value: number; count: number } | null; photos: { url: string; credit: string | null }[]; photosFromGoogle: boolean; address: string | null; website: string | null; placeId: string | null; trip: { title: string; href: string } | null }
// Details are fetched once per place per page load; Google lookups are slow and billed.
const pickInfoCache = new Map<string, Promise<PickInfo>>()
function loadPickInfo(rec: Recommendation) {
  const key = rec.sourceItemId ? `item:${rec.sourceItemId}` : `web:${rec.name}|${[rec.destination, rec.country].filter(Boolean).join(', ')}`
  if (!pickInfoCache.has(key)) {
    const query = rec.sourceItemId ? `item=${encodeURIComponent(rec.sourceItemId)}` : `name=${encodeURIComponent(rec.name)}&city=${encodeURIComponent(rec.destination)}&country=${encodeURIComponent(rec.country ?? '')}`
    const request = fetch(`/api/testplan/place?${query}`).then(response => response.ok ? response.json() as Promise<PickInfo> : Promise.reject(new Error()))
    request.catch(() => pickInfoCache.delete(key))
    pickInfoCache.set(key, request)
  }
  return pickInfoCache.get(key)!
}

// Pop-out in the same style as the place cards on trip pages: the friend's own notes and photos
// when the pick came from a trip, otherwise Claude's description with photos from Google.
function PickDetails({ rec, color, addButton, onClose }: { rec: Recommendation; color: string; addButton: React.ReactNode; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [info, setInfo] = useState<PickInfo | null>(null)
  const [failed, setFailed] = useState(false)
  const category = categories.find(category => category.value === rec.type) ?? categories[2]
  const city = [rec.destination, rec.country].filter(Boolean).join(', ')

  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    let active = true
    loadPickInfo(rec).then(data => { if (active) setInfo(data) }, () => { if (active) setFailed(true) })
    return () => { active = false; element?.close(); document.body.style.overflow = previous }
  }, [rec])

  const mapUrl = new URL('https://www.google.com/maps/search/')
  mapUrl.searchParams.set('api', '1')
  mapUrl.searchParams.set('query', rec.lat != null && rec.lng != null ? `${rec.lat},${rec.lng}` : [rec.name, info?.address ?? city].join(', '))
  const placeId = rec.placeId ?? info?.placeId
  if (placeId) mapUrl.searchParams.set('query_place_id', placeId)
  const website = info?.website && /^https?:\/\//i.test(info.website) ? info.website : null
  const who = rec.source === 'you' ? 'Your' : `${rec.friendName}’s`

  return <dialog ref={dialog} className={detailStyles.dialog} aria-labelledby={titleId} onClose={onClose}
    onClick={event => { if (event.target === event.currentTarget) dialog.current?.close() }}>
    <div className={detailStyles.content}>
      <header className={detailStyles.header}>
        <div>
          <p className={detailStyles.category}>{category.eyebrow} · {city}</p>
          <p className="mt-2 flex flex-wrap items-center gap-2 text-sm"><SourceBadge rec={rec} /><span className="inline-flex items-center gap-1.5 text-xs font-semibold" style={{ color }}><span aria-hidden="true" className="size-2.5 rounded-full" style={{ background: color }} />{optionOf(rec)}</span></p>
          <h2 id={titleId} className={detailStyles.title}>{rec.name}</h2>
        </div>
        <button type="button" autoFocus className={detailStyles.close} aria-label="Close place details" onClick={() => dialog.current?.close()}><X size={22} /></button>
      </header>

      {rec.source !== 'claude' && <section>
        <h3 className={detailStyles.sectionTitle}>{who} notes{info?.rating ? <span className="ml-2 inline-block align-middle"><RatingStars value={info.rating} /></span> : null}</h3>
        {!info && !failed ? <p className={detailStyles.muted}>Loading…</p> : info?.notes ? <p className={detailStyles.text}>{info.notes}</p> : <p className={detailStyles.muted}>{rec.source === 'you' ? 'You didn’t add notes for this place.' : `${rec.friendName} didn’t add notes for this place.`}</p>}
        {info?.trip && <Link href={info.trip.href} className="mt-2 inline-block text-sm font-semibold text-link">From {rec.source === 'you' ? 'your' : `${rec.friendName}’s`} trip “{info.trip.title}” →</Link>}
      </section>}

      {!info && !failed ? <div className="h-56 animate-pulse rounded-lg bg-chip" aria-hidden="true" />
        : info && info.photos.length > 0 && <section>
          <div className="flex snap-x snap-mandatory gap-2 overflow-x-auto rounded-lg">{info.photos.map(photo => <figure key={photo.url} className="relative h-56 w-[85%] shrink-0 snap-center overflow-hidden rounded-lg bg-chip sm:w-[70%]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photo.url} alt="" loading="lazy" className="h-full w-full object-cover" />
            {photo.credit && <figcaption className="absolute bottom-1 right-2 rounded-lg bg-black/50 px-1.5 text-label text-white">{photo.credit}</figcaption>}
          </figure>)}</div>
          {info.photosFromGoogle && <p className="mt-1 text-label text-muted">Photos from Google{rec.source !== 'claude' ? ` · ${rec.source === 'you' ? 'you' : rec.friendName} didn’t add any` : ''}</p>}
        </section>}

      <section><h3 className={detailStyles.sectionTitle}>Why Postcard suggested it</h3><p className={detailStyles.text}>{rec.why}</p></section>
      {(rec.description || info?.description) && <section><h3 className={detailStyles.sectionTitle}>About</h3>
        {rec.description && <p className={detailStyles.text}>{rec.description}</p>}
        {info?.description && info.description !== rec.description && <p className={`${detailStyles.text} ${rec.description ? 'mt-2 text-muted' : ''}`}>{info.description}</p>}
        {info?.googleRating && <p className="mt-2 text-sm text-muted">★ {info.googleRating.value.toFixed(1)} on Google · {info.googleRating.count.toLocaleString()} reviews</p>}
      </section>}
      {info?.address && <section><h3 className={detailStyles.sectionTitle}>Address</h3><p className={detailStyles.address}><MapPin size={16} />{info.address}</p></section>}
      {failed && <p className={detailStyles.muted}>Couldn’t load photos and details right now.</p>}

      <div className={detailStyles.actions}>
        <a href={mapUrl.toString()} target="_blank" rel="noopener noreferrer" className={detailStyles.mapLink}><MapPin size={16} />View on map<span className="sr-only"> (opens Google Maps in a new tab)</span></a>
        {website && <a href={website} target="_blank" rel="noopener noreferrer" className={detailStyles.website}>Official website<ArrowUpRight size={16} /><span className="sr-only"> (opens in a new tab)</span></a>}
        {rec.type === 'food_drink' && <MenuLink name={rec.name} town={rec.destination} placeId={placeId} className={detailStyles.website} />}
        {addButton}
      </div>
    </div>
  </dialog>
}

// Same lookup strategy as PlanningMap, sized to fill its panel.
function TripMap({ places }: { places: MapPlace[] }) {
  const cache = useRef(new Map<string, { lat: number; lng: number } | null>())
  const [locations, setLocations] = useState<Record<string, { lat: number; lng: number } | null>>({})
  const lookupKeys = JSON.stringify([...new Set(places.filter(place => !validMapLocation(place)).map(tripMapLookupKey))].sort())
  useEffect(() => {
    const controller = new AbortController()
    const keys: string[] = JSON.parse(lookupKeys)
    async function worker() {
      while (keys.length && !controller.signal.aborted) {
        const key = keys.shift()!
        if (cache.current.has(key)) continue
        try {
          const response = await fetch(key.startsWith('id:') ? `/api/place-details?id=${encodeURIComponent(key.slice(3))}` : `/api/trip-map-location?q=${encodeURIComponent(key.slice(2))}`, { signal: controller.signal })
          const data = response.ok ? await response.json() : null
          if (controller.signal.aborted) return
          const location = validMapLocation(data) ? { lat: data.lat, lng: data.lng } : null
          cache.current.set(key, location)
          setLocations(previous => ({ ...previous, [key]: location }))
        } catch { if (controller.signal.aborted) return; cache.current.set(key, null) }
      }
    }
    void Promise.all([worker(), worker(), worker()])
    return () => controller.abort()
  }, [lookupKeys])
  const pins: ItemPin[] = places.flatMap(place => {
    const location = validMapLocation(place) ? { lat: place.lat, lng: place.lng } : locations[tripMapLookupKey(place)]
    return location ? [{ id: place.id, name: place.name, type: place.type, day: place.day, recommendation: 'none' as const, color: place.color, label: place.label, ...location }] : []
  })
  return pins.length ? <ItineraryMap pins={pins} /> : <div className="flex h-full items-center justify-center p-6 text-center text-sm text-muted">{places.length ? 'Finding places on the map…' : 'Suggestions and the places in your trip will appear here.'}</div>
}

// Past conversations, newest first, each labelled by its topic.
// fromTrip: opened from a trip's planner, so a past chat reopens as that trip's chat.
function PastChats({ history, currentId, limit, fromTrip = false }: { history: PastChat[]; currentId?: string; limit?: number; fromTrip?: boolean }) {
  const [all, setAll] = useState(false)
  const shown = limit && !all ? history.slice(0, limit) : history
  return <><ul className="space-y-1">{shown.map(past => <li key={past.id}>
    <Link href={`/testplan?chat=${past.id}${fromTrip ? '&from=planner' : ''}`} aria-current={past.id === currentId ? 'page' : undefined}
      className={`block rounded-xl px-3 py-2 text-sm hover:bg-paper ${past.id === currentId ? 'bg-mist font-semibold text-ink' : 'text-ink'}`}>
      <span className="block [overflow-wrap:anywhere]">{past.topic}</span>
      {past.summary && <span className="mt-0.5 line-clamp-2 block text-xs font-normal text-ink-soft">{past.summary}</span>}
      <span className="block text-xs font-normal text-muted">{new Date(past.updatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}</span>
    </Link>
  </li>)}</ul>
  {limit && history.length > limit && <button type="button" onClick={() => setAll(value => !value)} className="px-3 py-2 text-xs font-semibold text-link underline">{all ? 'Show fewer' : `Show all ${history.length}`}</button>}</>
}

// A reply with rental searches, in two: up to the end of the paragraph that mentions Airbnb, Vrbo or rentals (the
// buttons go there), and the rest. Without that paragraph, the buttons follow the whole reply.
function splitAtRentals(text: string, rentals: boolean) {
  if (!rentals) return [text]
  const paragraphs = text.split(/\n\s*\n/)
  const at = paragraphs.findIndex(paragraph => /airbnb|vrbo|rental|condo/i.test(paragraph))
  if (at < 0) return [text]
  return [paragraphs.slice(0, at + 1).join('\n\n'), paragraphs.slice(at + 1).join('\n\n')]
}
