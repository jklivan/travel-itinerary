'use client'

import { inTimeOrder } from '@/lib/timeOrder'
import { sortDay } from '@/lib/dayOrder'
import { ArrowDownUp, FileDown, ImagePlus, Send } from 'lucide-react'
import ItineraryPdf from '@/components/ItineraryPdf'
import RatingStars from '@/components/RatingStars'
import { destinationRanges, stayOn, totalDays, type DayRange } from '@/lib/tripStays'

import Link from 'next/link'
import { IMPORT_FILES_EVENT, carriesFiles, clearHeldFiles, heldFiles, importable, type ImportFilesDetail } from '@/lib/pendingImport'
import styles from '../../itinerary/[id]/places.module.css'
import planningStyles from './Planner.module.css'
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { CalendarDays, Clock, Plus, MapPin, Trash2, LockKeyhole, Globe, UserRound, Check, Hotel, Utensils, Camera, Plane, Pencil, Sparkles, Users, EyeOff } from 'lucide-react'
import { addDays, daysBetween, isDate, tripDay, whenLabel } from '@/lib/placeDates'
import { addPlanPlace, removeTripPhoto, setPlanStartDate, editPlanPlace, savePlanDetails, removePlanPlace, savePublishDetails, sharePlan, removePlanDestination, renamePlanDestination, mergePlanDestination, setPlanDays, deletePlanDay, setPlaceDay, setPlaceTime, applyDayPlan, setTripCover, setPlacePrivate, setDayOrder } from '@/actions/planning'
import PlanImport from '@/components/PlanImport'
import TripTags from '@/components/TripTags'
import PlaceEntryForm from '@/components/PlaceEntryForm'
import PlaceEditForm, { type PlaceEditValues, type PlaceType } from '@/components/PlaceEditForm'
import EventPhotoInput from '@/components/EventPhotoInput'
import PlaceQuickEdit from '@/components/PlaceQuickEdit'
import PlaceCardRating from '@/components/PlaceCardRating'
import PlaceCardNotes from '@/components/PlaceCardNotes'
import CopyTripButton from '@/components/CopyTripButton'
import TripDescriptors from '@/components/TripDescriptors'
import CoverPhotoPicker from '@/components/CoverPhotoPicker'
import CoverFramer from '@/components/CoverFramer'
import { StarPicker } from '@/components/ui/Stars'
import { updatePlace } from '@/actions/placeQuickEdit'
import DeleteButton from '@/components/DeleteButton'
import PlacesAutocomplete from '@/components/PlacesAutocomplete'
import PlanningMap from '@/components/PlanningMap'
import PlacePeople from '@/components/PlacePeople'
import SwipeToDelete from '@/components/SwipeToDelete'
import SortableDay, { DayDragArea } from '@/components/SortableDay'
import PlacePhoto from '@/components/PlacePhoto'
import { placeTown } from '@/lib/placeTown'
import { TripDates } from '@/lib/tripPhotos'
import PhotoSorter from '@/components/PhotoSorter'
import ForgotToPost from './ForgotToPost'
import SendTripButton from '@/components/SendTripButton'
import ShareToInstagram from '@/components/ShareToInstagram'
import { AUDIENCES, audienceLabel } from '@/lib/audience'
import { DateFields, inputClass, buttonClass } from '../NewPlanForm'
import { tagMeta } from '@/lib/tags'
import { samePlanDestination } from '@/lib/planPlaceIdentity'
import { stayLookAlikes } from '@/lib/planDestinationMatch'
import { X as XIcon } from 'lucide-react'
import { PRIVATE_TAG } from '@/lib/privateTransport'
import { getRecommendation } from '@/lib/placeRecommendation'
import TripPeople from '@/components/TripPeople'
import { TransportRoute, TransportTile } from '@/components/TransportSummary'
import { transportInfo } from '@/lib/transportCard'
import DeletedPlaces from '@/components/DeletedPlaces'
import { copyForPosting, tripFingerprint } from '@/actions/tripMembers'
import TripChat from '@/components/TripChat'
import { askForNotifications } from '@/components/NativeNotifications'

type PlaceSource = { kind: string; person: string | null; trip: { id: string; title: string } | null }
type Place = { othersNotes?: { name: string; text: string }[]; addedBy?: string | null; bookingDetails?: string | null; guide?: string | null; date?: string | null; time?: string | null; endDate?: string | null; endTime?: string | null; source?: PlaceSource | null; order: number; nights?: number | null; tags: string[]; lat: number | null; lng: number | null; placeId: string | null; id: string; name: string; type: string; notes: string | null; status: string; day: number | null; rating: number | null; photos: string[]; mealType: string | null; alternative: string | null; description: string | null; link: string | null; address: string | null }
// A group trip's people: the creator, then everyone invited or joined (#116).
type TripPerson = { id: string; name: string; image: string | null; status: string }
type Trip = { isOwner?: boolean; viewerId?: string; deletedCount?: number; people?: TripPerson[]; coverPhoto?: string | null; coverFocus?: string | null; tripPhotos?: string[]; notes?: string | null; bestMonths?: string[]; budget?: number | null; tripRating?: number | null; tags?: string[]; postType: string; durationDays?: number | null; id: string; title: string; audience: string; isPlan: boolean; visibility: string; start: string; end: string; destinations: { id: string; name: string; country: string | null; days?: number | null; items: Place[] }[] }
const categories = [{ value: 'hotel', label: 'Accommodation', eyebrow: 'Stay', Icon: Hotel }, { value: 'food_drink', label: 'Restaurants', eyebrow: 'Food & drink', Icon: Utensils }, { value: 'activity', label: 'Activities', eyebrow: 'Explore', Icon: Camera }, { value: 'transport', label: 'Transportation', eyebrow: 'Getting around', Icon: Plane }]

// Day names in the planner: "Day 3", or the date when the plan has a start date and dates are chosen ("Thu, Jul 3").
// Days are still stored as numbers, so a posted trip always shows Day 1, Day 2…
type DayName = (day: number) => string
const DayNames = createContext<DayName>(day => `Day ${day}`)
// Whether someone has joined this trip (a group trip): deletes go to Deleted places.
const GroupTrip = createContext(false)
function dateOfDay(start: string, day: number) {
  const date = new Date(`${start}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + day - 1)
  return date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
}

// A trip's type, worked out rather than asked: days (dates, a number of days, or places on days) make it day by day
// (just one: a day trip); none make it a guide, a list of places.
function postFormatOf(trip: Trip): 'guide' | 'day-trip' | 'itinerary' {
  const dated = trip.start && trip.end ? daysBetween(trip.start, trip.end) + 1 : 0
  const scheduled = Math.max(0, ...trip.destinations.flatMap(d => d.items.flatMap(item => item.day === null ? [] : [item.day])))
  const days = Math.max(trip.durationDays ?? 0, scheduled, totalDays(trip.destinations), dated)
  return days >= 2 ? 'itinerary' : days === 1 ? 'day-trip' : 'guide'
}

export default function Planner({ trip, been = false, audienceSuggestion, planDays = false, initialImport = false, firstImport = false, initialDetails = false, initialPost = false, inboxAddress = null }: { trip: Trip; inboxAddress?: string | null; been?: boolean; audienceSuggestion?: string; planDays?: boolean; initialImport?: boolean; firstImport?: boolean; initialDetails?: boolean; initialPost?: boolean }) {
  const router = useRouter()
  // A shared plan keeps itself up to date: every few seconds (while on screen) it checks whether anyone changed the
  // trip and, if so, refreshes in place (not while you're typing in a box, so nothing you're writing is lost).
  const shared = !!trip.people?.some(person => person.status === 'joined')
  useEffect(() => {
    if (!shared) return
    let known: string | null = null, active = true
    void tripFingerprint(trip.id).then(value => { known = value })
    const timer = setInterval(async () => {
      if (!active || document.visibilityState !== 'visible') return
      // (The chat's box keeps its text through a refresh, so it doesn't count.)
      const typing = document.activeElement instanceof HTMLElement && document.activeElement.matches('input, textarea, select, [contenteditable="true"]') && !document.activeElement.closest('#trip-chat')
      if (typing) return
      const now = await tripFingerprint(trip.id).catch(() => null)
      if (!active || !now) return
      if (known && now !== known) router.refresh()
      known = now
    }, 8000)
    return () => { active = false; clearInterval(timer) }
  }, [shared, trip.id, router])
  // "Plan my days with AI" tapped before the trip had a length: plan as soon as the days are set.
  // Also on arriving from the AI chat with places it didn't give days (?days=1).
  const [aiAfterDays, setAiAfterDays] = useState(planDays)
  // The trip's AI chat at the top: open when just arrived from it (or asked about a place), folded otherwise.
  const [detailsOpen, setDetailsOpen] = useState(initialDetails)
  // Trips imported before the import set a length: places are on days but the trip has none, so save it from the
  // last day once, instead of asking how many days.
  const lastScheduledDay = Math.max(0, ...trip.destinations.flatMap(d => d.items.flatMap(item => item.day === null ? [] : [item.day])))
  useEffect(() => {
    if (trip.durationDays || lastScheduledDay < 1 || lastScheduledDay > 365) return
    void setPlanDays(trip.id, lastScheduledDay).then(result => { if (!result.error) router.refresh() }).catch(() => {})
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip.id, trip.durationDays, lastScheduledDay])
  // A trip you've posted opens on its places; a day-by-day plan you're still working on opens on its days.
  const [tab, setTab] = useState<'places' | 'itinerary' | 'map'>(trip.durationDays && trip.visibility === 'draft' ? 'itinerary' : 'places')
  const [mapOpened, setMapOpened] = useState(false)
  // Days show their dates once the trip has a start date (set with the calendar button on Day 1; the rest follow).
  const showDates = !!trip.start
  const dayName: DayName = day => showDates ? dateOfDay(trip.start, day) : `Day ${day}`
  const [askingStart, setAskingStart] = useState(false)
  // Where the add-a-place form is open: the top button, under a destination's heading, or on an empty day.
  // The destination heading whose Edit panel is open.
  const [editingDestination, setEditingDestination] = useState<string | null>(null)
  const [adding, setAdding] = useState<{ at: string; destination?: string; destinationId?: string; day?: number } | null>(null)
  // Files for the importer: dropped on the page, attached in the trip's AI chat, or handed over from the chat on another
  // page (lib/pendingImport). It opens with them and reads them straight away.
  const [importFiles, setImportFiles] = useState<{ files: File[]; key: number } | null>(() => { const files = heldFiles(); return files?.length ? { files, key: Date.now() } : null })
  const [importing, setImporting] = useState(initialImport || !!importFiles)
  useEffect(() => { if (importFiles) clearHeldFiles() }, [importFiles])
  const [publishing, setPublishing] = useState(false)
  const [publishFormat, setPublishFormat] = useState<'guide' | 'day-trip' | 'itinerary' | null>(initialPost && trip.destinations.some(d => d.items.length) ? postFormatOf(trip) : null)
  // Prefilled from an earlier Continue, so going back to make changes keeps these choices.
  const [publishBudget, setPublishBudget] = useState(trip.budget ?? 0)
  const [publishRating, setPublishRating] = useState(trip.tripRating ?? 0)
  const [publishTags, setPublishTags] = useState<string[]>((trip.tags ?? []).filter(tag => tag !== 'day-trip'))
  const [publishMonths, setPublishMonths] = useState<string[]>(trip.bestMonths ?? [])
  // Who it was with (shown on the trip's card in the feed), filled in from who usually goes; one tap to change it.
  const [publishAudience, setPublishAudience] = useState(audienceSuggestion ?? trip.audience ?? 'family')
  // Every photo in the trip (trip photos, then each place's), for choosing the cover.
  const allPhotos = tripPhotoList(trip)
  const [publishCover, setPublishCover] = useState<string | null>(trip.coverPhoto ?? allPhotos[0] ?? null)
  // How the cover is framed in the feed (drag and zoom); choosing another photo starts it centred.
  const [publishFocus, setPublishFocus] = useState<string | null>(trip.coverPhoto ? trip.coverFocus ?? null : null)
  const [publishMessage, setPublishMessage] = useState('')
  // After Post trip: offer to rate places without a rating (not transport or alternatives) before posting.
  // The places listed when the prompt opened; they stay listed (showing their new stars) as they're rated.
  const [unratedPrompt, setUnratedPrompt] = useState<string[] | null>(null)
  // After Post trip: offer to add photos first when some places have none (then ratings, then it posts).
  const [photosPrompt, setPhotosPrompt] = useState(false)
  const places = trip.destinations.flatMap(d => d.items.map(item => ({ ...item, destinationId: d.id, destinationName: d.name, destination: [d.name, d.country].filter(Boolean).join(', ') })))
  const planDaysShown = places.length > 0 && (places.some(p => p.day === null) || aiAfterDays)
  // The friends' trips browser (/plan/[id]/friends) is the owner's.
  const friendsShown = !!trip.viewerId && trip.isOwner !== false
  // Trip photos not on any place yet: the photo sorter's pile to tap into places.
  const photoPile = (trip.tripPhotos ?? []).filter(url => !places.some(place => place.photos.includes(url)))
  // Trips with more than one destination split their places under a heading for each.
  const destinations = trip.destinations.filter(d => d.items.length || d.name !== 'Destination to decide')
  const multiDestination = destinations.length > 1
  // Destinations that start with the same name ("Capri" and "Capri, Metropolitan City of Naples, Italy"), grouped,
  // so the planner can offer to merge them. Each group keeps its shortest name.
  // Adding the whole trip's photos: a small link beside Edit opens the sorter at the top.
  const [sortingPhotos, setSortingPhotos] = useState(false)
  // Files from the trip's AI chat (lib/pendingImport) open the importer, like a drop.
  useEffect(() => {
    function take(event: Event) {
      const detail = (event as CustomEvent<ImportFilesDetail>).detail
      if (!detail?.files.length) return
      detail.handled = true
      setAdding(null); setSortingPhotos(false); setImportFiles({ files: detail.files, key: Date.now() }); setImporting(true)
      setTimeout(() => document.getElementById('plan-import-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
    }
    window.addEventListener(IMPORT_FILES_EVENT, take)
    return () => window.removeEventListener(IMPORT_FILES_EVENT, take)
  }, [])
  // A just-made trip opens on its import box (NewPlanForm), scrolled to it.
  useEffect(() => { if (firstImport) setTimeout(() => document.getElementById('plan-import-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50) }, [firstImport])
  // On the trip now (by the phone's date): opens on today's day, the days before it above (Derek's family, 12/24). Not
  // when a link points somewhere on the page (#place-… from a trip update).
  useEffect(() => {
    if (!trip.start || !trip.end || window.location.hash || firstImport) return
    const day = daysBetween(trip.start, new Date().toLocaleDateString('en-CA')) + 1
    if (day < 1 || day > daysBetween(trip.start, trip.end) + 1) return
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTab('itinerary')
    setTimeout(() => document.getElementById(`day-${day}`)?.scrollIntoView({ block: 'start' }), 50)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip.id])
  // An empty plan, with nothing open yet: point at Import.
  const nudgeImport = !places.length && !importing && !adding && !sortingPhotos
  // The circles stay pinned while you scroll, but what they open sits under them at the top of the page. Scrolled
  // down, it would open out of sight (and on iPhone push the page down), so bring it up just under the circles.
  const actionsRef = useRef<HTMLDivElement>(null)
  const panelsRef = useRef<HTMLDivElement>(null)
  const topPanelOpen = adding?.at === 'top' || sortingPhotos || importing
  useEffect(() => {
    if (!topPanelOpen || !panelsRef.current) return
    const below = actionsRef.current?.getBoundingClientRect().bottom ?? 0
    const top = panelsRef.current.getBoundingClientRect().top
    if (top < below - 4 || top > window.innerHeight * 0.6) window.scrollBy({ top: top - below, behavior: 'smooth' })
  }, [topPanelOpen, adding?.at, sortingPhotos, importing])
  const lookAlikes = destinations.reduce<{ keep: typeof destinations[number]; others: typeof destinations }[]>((groups, destination) => {
    const group = groups.find(g => samePlanDestination(g.keep, destination))
    if (!group) return [...groups, { keep: destination, others: [] }]
    if (destination.name.length < group.keep.name.length) { group.others.push(group.keep); group.keep = destination } else group.others.push(destination)
    return groups
  }, []).filter(group => group.others.length > 0)
  // And destinations with no hotel of their own that sit around another one's hotel: same hotel, same destination.
  const inLookAlikes = new Set(lookAlikes.flatMap(group => [group.keep.id, ...group.others.map(other => other.id)]))
  const sameStay = stayLookAlikes(destinations.map(d => ({ ...d, lat: null, lng: null }))).filter(pair => !inLookAlikes.has(pair.other.id))
  // A stop that only holds transport (flying out of JFK made "New York" a stop): offer to move it into the trip's
  // nearest real stop (the next one, else the one before).
  const transportStops = destinations.flatMap((destination, index) => {
    if (!destination.items.length || destination.items.some(item => item.type !== 'transport') || inLookAlikes.has(destination.id)) return []
    const real = (d: typeof destination) => d.items.some(item => item.type !== 'transport')
    const keep = destinations.slice(index + 1).find(real) ?? [...destinations.slice(0, index)].reverse().find(real)
    return keep ? [{ keep, other: destination }] : []
  })
  const scheduled = [...new Set(places.flatMap(p => p.day === null ? [] : [p.day]))].sort((a, b) => a - b)
  // Days each destination (or a hotel stay) covers, when the person has set them.
  const ranges = destinationRanges(trip.destinations)
  const maxDay = Math.max(trip.durationDays ?? 0, ...scheduled, totalDays(trip.destinations), 1)
  // The days shown day by day, and each day's places in order (timed ones by time).
  const shownDays = Array.from({ length: maxDay }, (_, index) => index + 1).filter(day => trip.durationDays || scheduled.includes(day))
  const placesOn = (day: number) => inTimeOrder(places.filter(p => p.day === day).sort((a, b) => a.order - b.order))
  const withoutPhotos = places.filter(place => place.type !== 'transport' && !place.photos.length && getRecommendation(place.tags) !== 'option')
  const unrated = places.filter(place => place.type !== 'transport' && !place.rating && getRecommendation(place.tags) !== 'option')
  function renderPlace(place: Place & { destination: string; destinationName: string; destinationId: string }) { return <PlaceRow key={place.id} tripStart={trip.start} place={place} maxDay={maxDay} destinationChoices={destinations.map(d => ({ id: d.id, name: d.name }))} /> }
  // Day by day: the same card with a quick Time setting under it.
  function renderDayPlace(place: Place & { destination: string; destinationName: string; destinationId: string }) { return <PlaceRow key={place.id} tripStart={trip.start} place={place} maxDay={maxDay} destinationChoices={destinations.map(d => ({ id: d.id, name: d.name }))} dayTime /> }
  function addForm(at: string) { return adding?.at === at && !importing ? <AddPlace key={at} trip={trip} maxDay={maxDay} initialDestination={adding.destination} initialDestinationId={adding.destinationId} initialDay={adding.day} onClose={() => setAdding(null)} /> : null }
  function categorySections(items: typeof places) {
    return categories.map(category => { const inCategory = items.filter(p => p.type === category.value); return inCategory.length > 0 && <section key={category.value} className="mb-7"><div className={`${styles.categoryHeading} ${styles[category.value]}`}><h3><span className={styles.categoryIcon}><category.Icon size={17} /></span>{category.label}</h3><span className={styles.count}>{inCategory.length} {inCategory.length === 1 ? 'place' : 'places'}</span></div><div className="space-y-3">{inCategory.map(renderPlace)}</div></section> })
  }
  // An empty day suggests the destination of the closest earlier day that has places.
  // Posts the trip (no preview step) and goes to the feed, where it shows first.
  const postFormat = useRef<'guide' | 'day-trip' | 'itinerary'>('itinerary')
  const [postError, setPostError] = useState('')
  // Post on a trip with no places: say so and open Add a place, rather than the details box (which can't post it).
  const [needsPlace, setNeedsPlace] = useState(false)
  function askForPlace() { setNeedsPlace(true); setTab('places'); setImporting(false); setAdding({ at: 'top' }); window.scrollTo({ top: 0, behavior: 'smooth' }) }
  // The post box starts from what's saved on the trip now, so details filled in through Edit after the page
  // opened show here (and posting doesn't save the empty ones over them).
  function openPostBox() {
    setPublishBudget(trip.budget ?? 0); setPublishRating(trip.tripRating ?? 0); setPublishMonths(trip.bestMonths ?? [])
    setPublishTags((trip.tags ?? []).filter(tag => tag !== 'day-trip'))
    setPublishCover(trip.coverPhoto ?? allPhotos[0] ?? null); setPublishFocus(trip.coverPhoto ? trip.coverFocus ?? null : null)
    setPublishFormat(postFormatOf(trip))
  }
  // Group trips: someone who joined posts their own copy (with their stars and photos), opened ready to post.
  async function postMine() {
    if (publishing) return
    setPublishing(true); setPostError('')
    try { const result = await copyForPosting(trip.id); if (result.error || !result.tripId) setPostError(result.error ?? 'Could not make your copy.'); else router.push(`/plan/${result.tripId}?post=1`) }
    catch { setPostError('Could not make your copy. Please try again.') } finally { setPublishing(false) }
  }
  const posting = useRef(false)
  async function postNow() {
    if (posting.current) return
    posting.current = true; setPublishing(true); setPostError('')
    try {
      const result = await sharePlan(trip.id, postFormat.current, { budget: publishBudget, tripRating: publishRating, tags: publishTags, bestMonths: publishMonths, audience: publishAudience })
      if (result.error) { setPostError(result.error); return }
      setUnratedPrompt(null)
      askForNotifications('posted')
      router.push(`/?posted=${encodeURIComponent(trip.id)}`)
    } catch { setPostError('Could not post your trip. Please try again.') }
    finally { posting.current = false; setPublishing(false) }
  }
  // After the photos step: ratings when some places have none, otherwise post.
  async function afterPhotos() {
    setPhotosPrompt(false)
    if (unrated.length) setUnratedPrompt(unrated.map(place => place.id)); else await postNow()
  }
  // Continue saves these details on the still-private plan, then shows the trip exactly as it will be posted.
  async function continueToPost(format: 'guide' | 'day-trip' | 'itinerary') {
    if (publishing) return
    setPublishing(true); setPublishMessage('')
    try {
      if (publishCover && (publishCover !== trip.coverPhoto || publishFocus !== (trip.coverFocus ?? null))) {
        const cover = await setTripCover(trip.id, publishCover, publishFocus)
        if (cover.error) { setPublishMessage(cover.error); return }
      }
      const result = await savePublishDetails(trip.id, format, { budget: publishBudget, tripRating: publishRating, tags: publishTags, bestMonths: publishMonths, audience: publishAudience })
      if (result.error) setPublishMessage(result.error)
      else { postFormat.current = format; setPublishFormat(null); if (withoutPhotos.length) setPhotosPrompt(true); else await afterPhotos() }
    } catch { setPublishMessage('Could not save these details. Please try again.') }
    finally { setPublishing(false) }
  }
  // The title's last word and the pencil wrap together, so the pencil never sits alone on a line (Jen, 12/15).
  const titleEnd = trip.title.trim().split(/\s+/).pop() ?? ''
  const titleStart = trip.title.trim().slice(0, trip.title.trim().length - titleEnd.length)
  // Under the title: who it's for (as set in the pencil's details) and the month it starts, as in "Family trip · December 2026".
  const who = audienceLabel(trip.audience)
  const subtitle = [who && `${who} trip`, trip.start && new Date(`${trip.start}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })].filter(Boolean).join(' · ')
  const visibility = <span className="inline-flex items-center gap-1.5 text-sm font-medium text-link">{trip.visibility === 'draft' ? <><LockKeyhole size={16} />Private</> : <><Globe size={16} />Posted</>}</span>
  const send = <SendTripButton pill tripId={trip.id} title={trip.title} />
  // Where the iPhone photo picker opens: the trip's dates, else the dates of its bookings (a dated flight or hotel).
  const bookedDates = places.flatMap(place => [place.date, place.endDate].filter((date): date is string => !!date)).sort()
  const photoDates = trip.start && trip.end ? { start: trip.start, end: trip.end } : bookedDates.length ? { start: bookedDates[0], end: bookedDates[bookedDates.length - 1] } : null
  return <DayNames.Provider value={dayName}><GroupTrip.Provider value={!!trip.people?.some(person => person.status === 'joined')}><TripDates.Provider value={photoDates}><div className="mx-auto max-w-2xl px-4 pb-6 pt-2 text-ink"
    onDragOver={event => { if (carriesFiles(event)) event.preventDefault() }}
    onDrop={event => { const files = importable(event.dataTransfer.files); if (!files.length) return; event.preventDefault(); setAdding(null); setSortingPhotos(false); setImportFiles({ files, key: Date.now() }); setImporting(true) }}>
    {/* The title with a pencil (the trip's name, dates and cover photo), who it's for and when, then one row: Private,
      who's planning it, Send (Jen's layout, 12/14). A posted trip opens as posted; Done editing goes back there. */}
    {/* The pencil follows the title's last word, even when the title wraps (Jen, 12/15). */}
    <div className="flex items-start gap-2">
      <h1 className="trip-title min-w-0 break-words font-[family-name:var(--font-playfair)] text-display sm:text-display-lg">{titleStart}<span className="inline-block max-w-full break-words">{titleEnd}<button type="button" aria-label="Edit trip details: name, dates, cover photo" aria-expanded={detailsOpen} aria-controls="trip-details" onClick={() => setDetailsOpen(open => !open)} className="ml-1.5 inline-flex size-9 items-center justify-center align-middle text-link"><Pencil size={18} /></button></span></h1>
      {trip.visibility !== 'draft' && <Link href={`/itinerary/${trip.id}`} className="ml-auto mt-3 shrink-0 text-sm font-semibold text-link underline underline-offset-2">Done editing</Link>}
    </div>
    {subtitle && <p className="mt-1 text-base text-muted">{subtitle}</p>}
    {detailsOpen && <div id="trip-details" className="mt-2 scroll-mt-24"><DetailsForm key={`${trip.title}:${trip.start}:${trip.end}`} trip={trip} /></div>}
    {/* Group trips: who's planning it (tap for People: invite, remove) or Leave. A trip you've been on (and not planned
      as a group): tag who went with you (#212), under the row. Send: the trip's link by Messages, WhatsApp… */}
    {trip.viewerId && !(been && trip.isOwner !== false && !trip.people?.some(person => person.status === 'joined')) && (trip.visibility === 'draft' || (trip.people?.length ?? 0) > 1)
      ? <TripPeople tripId={trip.id} people={trip.people ?? []} isOwner={trip.isOwner !== false} viewerId={trip.viewerId} before={visibility} beside={send} />
      : <><div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line-soft pb-3">{visibility}<span className="ml-auto">{send}</span></div>
        {trip.viewerId && been && trip.isOwner !== false && <div className="mt-2 flex flex-wrap items-center gap-2"><TripTags tripId={trip.id} /></div>}</>}
    {/* A posted trip keeps showing where it is and what it's posted with (budget, who it's for, tags), as on its page. */}
    {trip.visibility !== 'draft' && <div className="mt-2 [&>*:last-child]:mb-0"><TripDescriptors trip={trip} /></div>}
    {/* A posted trip can go on Instagram as a picture (its link opens for anyone). */}
    {trip.visibility !== 'draft' && <div className="mt-2"><ShareToInstagram tripId={trip.id} title={trip.title}
      photos={[...new Set([trip.coverPhoto, ...(trip.tripPhotos ?? []), ...places.flatMap(place => place.photos)].filter((url): url is string => !!url))]} /></div>}
    {/* One row of compact actions, so the places start higher up the screen. */}
    <div ref={actionsRef} className={`sticky top-[var(--app-header-height,0px)] z-20 -mx-1 mt-1 grid ${friendsShown ? 'grid-cols-4' : 'grid-cols-3'} items-start gap-2 bg-paper px-1 py-2`}>
      {/* The whole trip's photos at once, then tap them into places. */}
      <button type="button" onClick={() => { setImporting(false); setSortingPhotos(false); setAdding(current => current?.at === 'top' ? null : { at: 'top' }) }} aria-expanded={adding?.at === 'top'} className={action}><span className={`${actionIcon} border-ink bg-ink text-white`}><Plus size={22} /></span>Add a place</button>
      {/* Friends' trips to the same places, to copy places from: second, as it matters most after adding (Jen, 12/9). */}
      {friendsShown && <Link href={`/plan/${trip.id}/friends`} className={action}><span className={`${actionIcon} border-line bg-card text-ink`}><Users size={22} strokeWidth={1.75} /></span>Browse friends’ trips</Link>}
      <button type="button" aria-expanded={sortingPhotos} onClick={() => { setAdding(null); setImporting(false); setSortingPhotos(value => !value) }} className={action}><span className={`${actionIcon} border-line bg-card text-ink`}><ImagePlus size={22} strokeWidth={1.75} /></span>Add photos</button>
      {/* A new, empty plan points at Import: an itinerary or notes you already have become its places. */}
      <button type="button" onClick={() => { setAdding(null); setSortingPhotos(false); setImporting(true) }} aria-expanded={importing} aria-controls="plan-import-panel" className={`${action} relative`}>
        {nudgeImport && <><span aria-hidden="true" className="absolute -inset-x-2 -top-2 bottom-[-0.5rem] -z-10 rounded-full bg-mist" />
          <span className="absolute bottom-full left-1/2 z-10 mb-0 w-44 -translate-x-1/2 rounded-2xl bg-mist px-3 py-1.5 text-center text-xs font-medium leading-snug text-link shadow-card after:absolute after:left-1/2 after:top-full after:-translate-x-1/2 after:border-x-[7px] after:border-t-[7px] after:border-x-transparent after:border-t-mist">Have an itinerary or notes? Import them here.</span></>}
        <span className={`${actionIcon} ${nudgeImport ? 'border-mist-line bg-mist text-link' : 'border-line bg-card text-ink'}`}><FileDown size={22} strokeWidth={1.75} /></span>Import notes or files</button>
    </div>
    {/* Day planning: fills in the places without a day (a suggestion to review first), while some have none. The AI
      chat is the bottom bar's Plan (Jen, 12/14: no chat on the trip page). */}
    {planDaysShown && <div className="mb-4"><OrganizeWithAI tripId={trip.id} places={places} canFill={places.some(p => p.day === null)} wide
      hasDays={!!trip.durationDays} autoStart={aiAfterDays && !!trip.durationDays} onStarted={() => setAiAfterDays(false)}
      onNeedDays={() => { setAiAfterDays(true); setTab('itinerary'); requestAnimationFrame(() => { const input = document.getElementById(`trip-days-${trip.id}`); input?.scrollIntoView({ block: 'center', behavior: 'smooth' }); input?.focus() }) }} /></div>}
    {needsPlace && !places.length && <p role="alert" className="panel-hint mb-3 p-3 text-sm text-ink">Add at least one place before you post this trip: a place you stayed, ate or visited.</p>}
    <div ref={panelsRef}>
    {addForm('top')}
    {/* Photos can be added before places: they wait on the trip until they're tapped into places. */}
    {sortingPhotos && <PhotoSorter tripId={trip.id} places={places} initialPile={photoPile} startOpen onClose={() => setSortingPhotos(false)} />}
    {importing && <div id="plan-import-panel"><PlanImport key={importFiles?.key ?? 'import'} firstStep={firstImport && !importFiles} initialFiles={importFiles?.files} tripId={trip.id} inboxAddress={inboxAddress} trip={trip.start && trip.end ? { start: trip.start, end: trip.end } : null} destinations={destinations.filter(d => d.name !== 'Destination to decide').map(d => ({ name: d.name, country: d.country }))} onClose={() => { setImporting(false); setImportFiles(null) }} /></div>}
    </div>
    <div role="tablist" aria-label="Trip view" className="tabs mb-4 mt-1">{(['places', 'itinerary', 'map'] as const).map(value => <button key={value} role="tab" id={`${value}-tab`} aria-controls="trip-panel" aria-selected={tab === value} onClick={() => { setTab(value); if (value === 'map') setMapOpened(true) }} className="tab">{value === 'places' ? 'Places' : value === 'map' ? 'Map' : 'Itinerary'}</button>)}</div>
    <section role="tabpanel" id="trip-panel" aria-labelledby={`${tab}-tab`}>
      {mapOpened && <div hidden={tab !== 'map'}><PlanningMap places={places.filter(place => place.type !== 'transport' || place.placeId || (place.lat !== null && place.lng !== null)).map(place => ({ id: place.id, name: place.name, city: place.destination, type: place.type === 'hotel' ? 'hotel' : place.type === 'food_drink' ? 'food_drink' : place.type === 'transport' ? 'transport' : 'activity', day: place.day, placeId: place.placeId ?? undefined, lat: place.lat, lng: place.lng }))} /></div>}
      {tab === 'itinerary' && !places.length && (trip.durationDays ? <p className="mb-4 text-sm text-muted">Your {trip.durationDays}-day trip. Add places and choose a day for each.</p> : <TripDaysPrompt tripId={trip.id} />)}
      {/* A plan with several destinations shows their headings (each with Add a place) even before anything is added. */}
      {tab === 'map' ? null : !places.length && !(multiDestination && tab === 'places') && !(tab === 'itinerary' && trip.durationDays) ? <div className="panel-dashed p-8 text-center"><MapPin size={28} className="mx-auto mb-3 text-link" /><h2 className="type-title">A place to start</h2><p className="mt-2 text-sm text-muted">A hotel you love, a restaurant someone mentioned, something you want to do. Add it now and decide when later.</p></div> : tab === 'places' ? <>
        {/* Adding the trip's photos: first on a posted trip; at the bottom while you're still planning it (you
            haven't been yet). */}
        {lookAlikes.map(group => <MergeLookAlikes key={group.keep.id} tripId={trip.id} keep={group.keep} others={group.others} />)}
        {sameStay.map(pair => <MergeLookAlikes key={pair.other.id} tripId={trip.id} keep={pair.keep} others={[pair.other]} nearHotel />)}
        {transportStops.map(pair => <MergeLookAlikes key={pair.other.id} tripId={trip.id} keep={pair.keep} others={[pair.other]} transportOnly />)}
        {multiDestination ? destinations.map(destination => { const items = places.filter(p => p.destinationId === destination.id); return <section key={destination.id} aria-label={destination.name} className="mb-10">
          <div className="mb-3 flex items-baseline justify-between gap-3 border-b-2 border-ink pb-2"><h2 className="type-title flex min-w-0 items-center gap-2 [overflow-wrap:anywhere]"><MapPin size={18} className="shrink-0 text-link" />{destination.name}</h2><span className="flex shrink-0 items-center gap-3"><span className="text-xs font-semibold uppercase tracking-wider text-muted">{items.length} {items.length === 1 ? 'place' : 'places'}</span><button type="button" aria-expanded={editingDestination === destination.id} onClick={() => setEditingDestination(current => current === destination.id ? null : destination.id)} className="inline-flex min-h-9 items-center gap-1 text-xs font-semibold text-link"><Pencil size={14} />Edit</button></span></div>
          {editingDestination === destination.id && <DestinationEditor key={destination.id} tripId={trip.id} destination={destination} places={items.length} others={destinations.filter(other => other.id !== destination.id)} onClose={() => setEditingDestination(null)} />}
          {/* Adds here search near this destination. Not on phones, where it took too much room: Add a place at the top
              asks which destination. */}
          <button type="button" onClick={() => { setImporting(false); setAdding({ at: `destination:${destination.id}`, destination: destination.name, destinationId: destination.id }) }} className="mb-5 hidden min-h-12 w-full items-center sm:flex justify-center gap-2 rounded-xl border border-dashed border-link px-4 text-sm font-semibold text-link hover:bg-mist"><Plus size={16} />Add a place in {destination.name}</button>
          {addForm(`destination:${destination.id}`)}
          {categorySections(items)}
        </section> }) : categorySections(places)}
      </> : <>
        {!trip.durationDays && !lastScheduledDay && <TripDaysPrompt tripId={trip.id} hint={places.length ? 'Then Postcard plans each day.' : undefined} onDone={() => { if (places.length) setAiAfterDays(true) }} />}
        {/* The calendar button on Day 1 opens this: choose the first day, and every day gets its date. */}
        {askingStart && <StartDateForm tripId={trip.id} initial={trip.start} onDone={() => setAskingStart(false)} />}
        {/* Every day is one drag area: press and hold a place to move it within its day or onto another. */}
        <DayDragArea tripId={trip.id} days={Object.fromEntries(shownDays.map(day => [day, placesOn(day).map(place => place.id)]))} name={id => places.find(place => place.id === id)?.name ?? 'This place'} label={dayName} overlay={id => { const place = places.find(other => other.id === id); return place ? renderDayPlace(place) : null }}>
        {shownDays.map(day => { const dayPlaces = placesOn(day); const stay = stayOn(day, trip.destinations, ranges); const dayLocation = stay.destination ?? [...new Set(dayPlaces.map(p => p.destinationName))].filter(name => name !== 'Destination to decide').join(' · '); return <section key={day} id={`day-${day}`} className="mb-6 scroll-mt-24"><h2 className={styles.dayHeading}>{dayName(day)}{showDates && <span className="font-sans text-sm text-muted">Day {day}</span>}{dayLocation && <span className="font-sans text-sm text-muted">{dayLocation}</span>}{day === 1 && <button type="button" onClick={() => setAskingStart(value => !value)} aria-expanded={askingStart} aria-label={trip.start ? 'Change the trip’s dates' : 'Choose the trip’s dates'} title={trip.start ? 'Change dates' : 'Choose dates'} className="btn-icon ml-auto self-center"><CalendarDays size={18} /></button>}</h2>{stay.hotel && <p className="mb-3 flex items-center gap-1.5 text-sm text-link"><Hotel size={16} />Staying at {stay.hotel}</p>}{!been && <SortDay tripId={trip.id} places={dayPlaces} day={day} lastDay={maxDay} />}{/* Places are added from the one Add a place at the top, which asks for the day. */}<SortableDay day={day} places={dayPlaces} render={renderDayPlace} empty={<p className="mb-1 text-sm text-muted">Nothing planned yet</p>} />
          {!!trip.durationDays && trip.durationDays > 1 && <DeleteDay tripId={trip.id} day={day} places={dayPlaces.length} />}</section> })}
        </DayDragArea>
        {!!trip.durationDays && <AddDay tripId={trip.id} days={trip.durationDays} />}
        <section><h2 className={styles.dayHeading}>Unscheduled</h2>
          <div className="space-y-3">{places.filter(p => p.day === null).map(place => trip.durationDays ? <PlaceRow key={place.id} tripStart={trip.start} place={place} maxDay={maxDay} destinationChoices={destinations.map(d => ({ id: d.id, name: d.name }))} dayChips={trip.durationDays} dayRange={ranges.get(place.destinationId)} /> : renderPlace(place))}</div>{places.length > 0 && places.every(p => p.day !== null) && <p className="text-sm text-muted">All your places have a day.</p>}{!places.length && <p className="text-sm text-muted">Places you haven’t put on a day yet show here.</p>}</section>
      </>}
    </section>
    {/* Group trips: the trip's own chat, at the bottom. */}
    {trip.viewerId && trip.people?.some(person => person.status === 'joined') && <TripChat tripId={trip.id} viewerId={trip.viewerId} />}
    {/* Group trips: places someone deleted, to bring back. */}
    {!!trip.deletedCount && <DeletedPlaces tripId={trip.id} count={trip.deletedCount} />}
    {/* The end of the trip: Post trip across the page, then one row for the PDF (with private transport and booking
        details), a copy as a new plan (going back somewhere) and deleting it (the creator's). Someone else on a group
        trip posts their own version: their stars and photos. */}
    <div className="mt-8 space-y-3 border-t border-line pt-5">
      {trip.visibility !== 'draft' ? null
        : trip.isOwner === false ? <button type="button" disabled={publishing} onClick={() => void postMine()} title="Post your version: your stars and photos" className="btn btn-primary w-full"><Send size={18} />Post yours</button>
        : <button type="button" disabled={publishing} onClick={() => { if (!places.length) { askForPlace(); return } openPostBox() }} className="btn btn-primary w-full"><Send size={18} />Post trip</button>}
      <div className={`panel grid ${trip.isOwner !== false ? 'grid-cols-3' : 'grid-cols-1'} divide-x divide-line-soft overflow-hidden`}>
        <ItineraryPdf tripId={trip.id} title={trip.title} row />
        {trip.isOwner !== false && <><CopyTripButton itineraryId={trip.id} title={trip.title} isOwn row /><DeleteButton id={trip.id} visibility={trip.visibility} returnTo="/plan" row /></>}
      </div>
    </div>
    {trip.visibility === 'draft' && publishFormat && <div className="fixed inset-0 z-[70] grid place-items-center overflow-y-auto bg-ink/50 px-4 py-6 [grid-template-columns:minmax(0,1fr)]" role="dialog" aria-modal="true" aria-labelledby="publish-format-heading"><div className="panel w-full max-w-md p-5 shadow-pop"><div className="flex items-start justify-between gap-4"><div><h2 id="publish-format-heading" className="type-title">A few more details</h2><p className="mt-1 text-sm text-muted">Add a few details before sharing your trip.</p></div><button type="button" onClick={() => setPublishFormat(null)} className="text-title leading-none text-muted" aria-label="Close">×</button></div><div className="mt-5 space-y-5">{allPhotos.length > 0 && <fieldset><legend className="mb-1 text-sm font-semibold text-link">Choose cover photo</legend><p className="mb-1 text-xs text-muted">The photo people see first. Scroll sideways to see them all.</p><CoverPhotoPicker photos={allPhotos} value={publishCover} onChange={url => { setPublishCover(url); setPublishFocus(null) }} />{publishCover && <div className="mt-2"><CoverFramer url={publishCover} value={publishFocus} onChange={setPublishFocus} /></div>}</fieldset>}<fieldset><legend className="mb-2 text-sm font-semibold text-link">Who was it with?</legend><div className="flex flex-wrap gap-2">{AUDIENCES.map(option => <button key={option.id} type="button" aria-pressed={publishAudience === option.id} onClick={() => setPublishAudience(option.id)} className="chip">{option.label}</button>)}</div></fieldset><TripExtras budget={publishBudget} onBudget={setPublishBudget} rating={publishRating} onRating={setPublishRating} legendClass="mb-2 text-sm font-semibold text-link" />{/* Why posting didn't go through, right above the button (it used to show behind this box). */}{publishMessage && <p role="alert" className="rounded-xl bg-cream p-3 text-sm text-danger">{publishMessage}{!places.length && <> <button type="button" onClick={() => { setPublishFormat(null); setPublishMessage(''); setTab('places'); setImporting(false); setAdding({ at: 'top' }) }} className="font-semibold text-link underline underline-offset-2">Add a place</button></>}</p>}<button type="button" disabled={publishing} onClick={() => void continueToPost(publishFormat)} className="btn btn-primary w-full">{publishing ? 'Posting…' : 'Post trip'}</button></div></div></div>}
    {been && trip.visibility === 'draft' && trip.isOwner !== false && places.length > 0 && !publishFormat && <ForgotToPost tripId={trip.id} onPost={openPostBox} />}
    {photosPrompt && <PhotosPrompt tripId={trip.id} pile={photoPile} places={places} missing={withoutPhotos.length} onClose={() => setPhotosPrompt(false)} onNext={() => void afterPhotos()} posting={publishing} last={!unrated.length} />}
    {unratedPrompt && <UnratedPrompt places={places.filter(place => unratedPrompt.includes(place.id))} onClose={() => setUnratedPrompt(null)} onPost={() => void postNow()} posting={publishing} />}
    {postError && <p role="alert" className="panel-hint fixed inset-x-4 bottom-[calc(var(--app-bottom-clearance)+0.5rem)] z-[75] mx-auto max-w-md p-3 text-sm text-danger">{postError}</p>}
  </div></TripDates.Provider></GroupTrip.Provider></DayNames.Provider>
}

function AddPlace({ trip, maxDay, initialDestination, initialDestinationId, initialDay, onClose }: { trip: Trip; maxDay: number; initialDestination?: string; initialDestinationId?: string; initialDay?: number; onClose: () => void }) {
  const dayName = useContext(DayNames)
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const saving = useRef(false)
  const clientId = useRef('')
  const [category, setCategory] = useState<'hotel' | 'food_drink' | 'activity' | 'transport'>('hotel')
  // For transport: the trip's current choice, changeable here (it applies to all the trip's transport).
  const [privateTransport, setPrivateTransport] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [day, setDay] = useState(initialDay ? String(initialDay) : '')
  // Hotels: nights from the check-in day. Starts from the destination's days when they're set.
  const [nights, setNights] = useState('')
  // New places are saved as "Want to go"; there's no booking-status choice.
  const status = 'considering'
  // Added from a destination or a day: that destination. Otherwise the person picks (a one-destination trip picks itself).
  const realDestinations = trip.destinations.filter(d => d.name !== 'Destination to decide')
  const [destination, setDestination] = useState(initialDestination ?? (realDestinations.length === 1 ? realDestinations[0].name : ''))
  const [destinationId, setDestinationId] = useState<string | null>(initialDestinationId ?? trip.destinations.find(d => d.name === (initialDestination ?? (realDestinations.length === 1 ? realDestinations[0].name : '')))?.id ?? null)
  const selectedDestination = trip.destinations.find(d => d.id === destinationId) ?? trip.destinations.find(d => d.name === destination)
  const city = [destination, selectedDestination?.country].filter(Boolean).join(', ')
  function changeDestination(value: string, id: string | null = null) { setDestination(value); setDestinationId(id) }
  const stayRange = selectedDestination ? destinationRanges(trip.destinations).get(selectedDestination.id) : undefined
  // Choosing Hotel suggests a check-in on the destination's first day, for all of its days.
  const [suggested, setSuggested] = useState(false)
  if (category === 'hotel' && stayRange && !suggested && !nights) {
    // From the chosen day (or the destination's first) to the destination's last day.
    const checkIn = day && Number(day) >= stayRange.start && Number(day) <= stayRange.end ? Number(day) : stayRange.start
    setSuggested(true); setDay(String(checkIn)); setNights(String(stayRange.end - checkIn + 1))
  }

  const nightsSelect = <label className="block text-xs uppercase tracking-wide text-link">How many nights?<select value={nights} onChange={event => setNights(event.target.value)} className={inputClass}><option value="">Not sure yet</option>{Array.from({ length: 30 }, (_, index) => index + 1).map(value => <option key={value} value={value}>{value} {value === 1 ? 'night' : 'nights'}</option>)}</select></label>
  return <section className="panel mb-4 space-y-3 p-4" aria-label="Add a place"><button type="button" onClick={onClose} className="text-sm text-link">← Back</button><div><h2 className="type-title">Add a place</h2><Link href={`/plan/${trip.id}/friends`} className="mt-1 inline-flex items-center gap-1.5 text-sm font-semibold text-link"><Users size={16} />Your trips and friends’ places</Link></div><fieldset disabled={busy || uploading} className="space-y-3">
    <DestinationPicker destinations={trip.destinations.map(d => ({ id: d.id, name: d.name }))} value={destination} selectedId={destinationId} onChange={changeDestination} labelClass="mb-1 text-sm" />
    <fieldset><legend className="mb-2 text-sm">Category</legend><div className="flex flex-wrap gap-2">
      {[
        { value: 'hotel', label: 'Accommodation', Icon: Hotel },
        { value: 'food_drink', label: 'Food / Drink', Icon: Utensils },
        { value: 'activity', label: 'Activity', Icon: Camera },
        { value: 'transport', label: 'Transport', Icon: Plane },
      ].map(({ value, label, Icon }) => <label key={value}>
        <input type="radio" name="type" value={value} checked={category === value} onChange={() => setCategory(value as 'hotel' | 'food_drink' | 'activity' | 'transport')} className="peer sr-only" />
        <span className="chip"><Icon size={14} />{label}</span>
      </label>)}
    </div></fieldset>
    </fieldset>
    {category === 'transport' && <label className="flex items-start gap-3 rounded-xl bg-mist p-3 text-sm text-ink">
      <input type="checkbox" checked={privateTransport} onChange={event => setPrivateTransport(event.target.checked)} className="mt-0.5 size-5 shrink-0 accent-link" />
      <span><span className="block font-semibold">Keep private</span><span className="block text-xs text-muted">It stays in your plan, but isn’t shown when you post the trip.</span></span>
    </label>}
    <PlaceEntryForm planning type={category} city={city || undefined} onPhotoBusyChange={setUploading} onClose={onClose} onAdd={async item => {
      if (saving.current) return false
      if (!destination.trim()) { setError('Choose a destination first.'); return false }
      saving.current = true; setBusy(true); setError('')
      if (!clientId.current) clientId.current = crypto.randomUUID()
      const data = new FormData()
      for (const [key, value] of Object.entries({ ...item, destination, destinationId: destinationId ?? '', day, ...(category === 'hotel' && nights ? { nights } : {}), ...(category === 'transport' ? { privateTransport: privateTransport ? '1' : '0' } : {}), status, clientId: clientId.current })) data.set(key, Array.isArray(value) ? JSON.stringify(value) : String(value))
      try {
        const result = await addPlanPlace(trip.id, data)
        if (result.error) { setError(result.error); return false }
        router.refresh(); onClose(); return true
      } catch { setError('Could not save. Your place is still here; try again.'); return false }
      finally { saving.current = false; setBusy(false) }
    }}>
      {/* Day-by-day trips ask which day right away; idea lists keep it tucked away. */}
      {trip.durationDays ? <label className="block text-xs uppercase tracking-wide text-link">{category === 'hotel' ? 'Check-in day' : 'Which day?'}<select value={day} onChange={event => setDay(event.target.value)} className={inputClass}><option value="">Unscheduled</option>{Array.from({ length: maxDay }, (_, index) => index + 1).map(value => <option key={value} value={value}>{dayName(value)}</option>)}</select></label>
      : <details><summary className="text-sm text-link">{category === 'hotel' ? 'Add check-in day and nights (optional)' : 'Add a day (optional)'}</summary>
      <label className="block text-sm">Day (optional)<select value={day} onChange={event => setDay(event.target.value)} className={inputClass}><option value="">Unscheduled</option>{Array.from({ length: maxDay }, (_, index) => index + 1).map(value => <option key={value} value={value}>{dayName(value)}</option>)}</select></label>
      {category === 'hotel' && nightsSelect}
      </details>}
      {trip.durationDays && category === 'hotel' ? nightsSelect : null}
    </PlaceEntryForm>
    {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
  </section>
}

// After "A few more details" → Continue: rate places that have no rating, right here. Each tap saves.
// Before posting: places without photos. The trip's photos go in all at once (in the iPhone app, straight from the
// trip's dates), then tap them into places. Then ratings, or straight to posting.
function PhotosPrompt({ tripId, pile, places, missing, onClose, onNext, posting, last }: { tripId: string; pile: string[]; places: Parameters<typeof PhotoSorter>[0]['places']; missing: number; onClose: () => void; onNext: () => void; posting: boolean; last: boolean }) {
  return <div className="fixed inset-0 z-[70] grid place-items-center overflow-y-auto bg-ink/50 px-4 py-6 [grid-template-columns:minmax(0,1fr)]" role="dialog" aria-modal="true" aria-labelledby="photos-heading">
    <div className="panel w-full max-w-md min-w-0 p-5 shadow-pop">
      <div className="flex items-start justify-between gap-4"><div className="min-w-0"><h2 id="photos-heading" className="type-title">Add your photos?</h2><p className="mt-1 text-sm text-muted">{missing === 0 ? 'Every place has photos. Thanks!' : missing === 1 ? 'One place doesn’t have photos yet.' : `${missing} places don’t have photos yet.`} Trips with photos are the ones friends open.</p></div>
        <button type="button" onClick={onClose} aria-label="Close" className="btn-icon shrink-0"><XIcon size={18} /></button></div>
      <div className="mt-4 max-h-[55dvh] overflow-y-auto"><PhotoSorter tripId={tripId} places={places} initialPile={pile} prompt="Choose all your trip photos at once, then tap them into places." /></div>
      <button type="button" onClick={onNext} disabled={posting} className="btn btn-primary mt-4 w-full">{posting ? 'Posting…' : missing === 0 ? (last ? 'Post trip' : 'Next') : (last ? 'Skip and post' : 'Skip')}</button>
    </div>
  </div>
}

function UnratedPrompt({ places, onClose, onPost, posting }: { places: (Place & { destination: string })[]; onClose: () => void; onPost: () => void; posting: boolean }) {
  const router = useRouter()
  const [ratings, setRatings] = useState<Record<string, number>>({})
  const [saving, setSaving] = useState<string | null>(null)
  const [error, setError] = useState('')
  const remaining = places.filter(place => !ratings[place.id]).length
  async function rate(id: string, value: number) {
    if (saving) return
    const previous = ratings[id] ?? 0
    setRatings(current => ({ ...current, [id]: value })); setSaving(id); setError('')
    try {
      const result = await updatePlace(id, { kind: 'rating', rating: value })
      if (result.error) { setError(result.error); setRatings(current => ({ ...current, [id]: previous })) } else router.refresh()
    } catch { setError('Could not save that rating. Please try again.'); setRatings(current => ({ ...current, [id]: previous })) }
    finally { setSaving(null) }
  }
  return <div className="fixed inset-0 z-[70] grid place-items-center overflow-y-auto bg-ink/50 px-4 py-6 [grid-template-columns:minmax(0,1fr)]" role="dialog" aria-modal="true" aria-labelledby="unrated-heading">
    <div className="panel w-full max-w-md min-w-0 p-5 shadow-pop">
      <div className="flex items-start justify-between gap-4"><div className="min-w-0"><h2 id="unrated-heading" className="type-title">Rate your places?</h2><p className="mt-1 text-sm text-muted">{remaining === 0 ? 'All rated. Thanks!' : remaining === 1 ? 'One place doesn’t have a rating yet.' : `${remaining} places don’t have a rating yet.`} Ratings help friends know what to prioritize.</p></div><button type="button" onClick={onClose} className="shrink-0 text-title leading-none text-muted" aria-label="Close">×</button></div>
      <ul className="mt-4 max-h-[50dvh] divide-y divide-line-soft overflow-y-auto">{places.map(place => <li key={place.id} className="min-w-0 py-3">
        <p className="text-sm font-semibold [overflow-wrap:anywhere]">{place.name}</p>
        <p className="text-xs text-muted">{categories.find(category => category.value === place.type)?.eyebrow ?? 'Place'}</p>
        <div className="mt-1 flex items-center"><StarPicker value={ratings[place.id] ?? 0} onChange={value => void rate(place.id, value)} name={place.name} disabled={!!saving} />{saving === place.id ? <span className="ml-2 text-xs text-muted">Saving…</span> : ratings[place.id] ? <span className="ml-2 flex items-center gap-1 text-xs text-link"><Check size={12} />Saved</span> : null}</div>
      </li>)}</ul>
      {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
      <button type="button" onClick={onPost} disabled={!!saving || posting} className="btn btn-primary mt-4 w-full">{posting ? 'Posting…' : remaining === 0 ? 'Post trip' : 'Skip and post'}</button>
    </div>
  </div>
}

// "Idea from …": where a place in your plan came from. The trip links to it.
function IdeaFrom({ source }: { source: PlaceSource }) {
  const first = source.person?.split(' ')[0]
  const label = source.kind === 'ai' ? 'Plan with AI' : source.kind === 'snapshot' ? (first ? `${first}’s snapshot` : 'a snapshot') : first ? `${first}’s trip` : 'a friend’s trip'
  return <p className="relative z-[2] mt-1.5 text-xs text-muted">Idea from {source.kind === 'trip' && source.trip
    ? <Link href={`/itinerary/${source.trip.id}`} onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()} className="font-semibold text-link hover:underline">{label} · {source.trip.title}</Link>
    : <span className="font-semibold text-ink-soft">{label}</span>}</p>
}

function PlaceRow({ tripStart, place, maxDay, destinationChoices, dayChips, dayRange, dayTime = false }: { dayTime?: boolean; tripStart?: string; place: Place & { destination: string; destinationName: string; destinationId: string }; maxDay: number; destinationChoices: { id: string; name: string }[]; dayChips?: number; dayRange?: DayRange }) {
  const dayName = useContext(DayNames)
  const group = useContext(GroupTrip)
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [removing, setRemoving] = useState(false)
  const saving = useRef(false)
  const [placeId, setPlaceId] = useState(place.placeId ?? '')
  const [photos, setPhotos] = useState(place.photos)
  const [day, setDay] = useState(place.day === null ? '' : String(place.day))
  const [nights, setNights] = useState(place.nights ? String(place.nights) : '')
  // The booking's real date and time. Setting a date on a dated trip also puts the place on that day.
  const [when, setWhen] = useState({ date: place.date ?? '', time: place.time ?? '', endDate: place.endDate ?? '', endTime: place.endTime ?? '' })
  function changeWhen(next: Partial<typeof when>) {
    const merged = { ...when, ...next }
    setWhen(merged)
    if (next.date && isDate(next.date) && tripStart) { const day = tripDay(next.date, tripStart); if (day >= 1 && day <= 365) setDay(String(day)) }
    // A hotel's nights follow its check-in and check-out dates.
    if (type === 'hotel' && isDate(merged.date) && isDate(merged.endDate)) { const count = daysBetween(merged.date, merged.endDate); if (count >= 1 && count <= 30) setNights(String(count)) }
  }
  // And the other way (#226): picking a day on a dated trip fills in its date (a hotel's check-out moves with it), so
  // the two never disagree. Unscheduled clears the date.
  function changeDay(next: string) {
    setDay(next)
    if (!tripStart) return
    if (!next) { setWhen(current => ({ ...current, date: '', endDate: type === 'hotel' ? '' : current.endDate })); return }
    const date = addDays(tripStart, Number(next) - 1)
    setWhen(current => {
      const stay = type === 'hotel' && isDate(current.date) && isDate(current.endDate) ? daysBetween(current.date, current.endDate) : 0
      return { ...current, date, ...(stay > 0 ? { endDate: addDays(date, stay) } : {}) }
    })
  }
  const [type, setType] = useState(place.type)
  const [destination, setDestination] = useState(place.destinationName)
  const [destinationId, setDestinationId] = useState<string | null>(place.destinationId)
  const [uploading, setUploading] = useState(false)
  const [foundAddress, setFoundAddress] = useState<string | null>(null)
  // Private booking details (confirmation numbers, seats): only you see them; they're in your itinerary PDF.
  const [booking, setBooking] = useState(place.bookingDetails ?? '')
  // Who guided it (tours and activities): shown on the posted trip; their contact goes in the booking details.
  const [guide, setGuide] = useState(place.guide ?? '')
  const category = categories.find(category => category.value === place.type) ?? categories[2]
  function openEditor() { setWhen({ date: place.date ?? '', time: place.time ?? '', endDate: place.endDate ?? '', endTime: place.endTime ?? '' }); setType(place.type); setDestination(place.destinationName); setDestinationId(place.destinationId); setPlaceId(place.placeId ?? ''); setPhotos(place.photos); setDay(place.day === null ? '' : String(place.day)); setNights(place.nights ? String(place.nights) : ''); setEditing(true); setError(''); setSaved(false) }
  async function save(values: PlaceEditValues) {
    if (saving.current || uploading) return
    saving.current = true; setBusy(true); setError('')
    const data = new FormData()
    for (const [key, value] of Object.entries({ name: values.name, category: type, destination, destinationId: destinationId ?? '', placeId, status: place.status, notes: values.notes, ...(type === 'transport' ? {} : { rating: String(values.rating) }), day, ...(type === 'hotel' ? { nights } : {}), mealType: values.mealType,
      tags: JSON.stringify(values.tags), alternative: values.alternative, description: values.description, link: values.link, address: values.address, photos: JSON.stringify(photos), bookingDetails: booking, guide, ...when })) data.set(key, value)
    try { const result = await editPlanPlace(place.id, data); if (result.error) setError(result.error); else { setEditing(false); setSaved(true); router.refresh() } }
    catch { setError('Could not save. Your changes are still here; try again.') }
    finally { saving.current = false; setBusy(false) }
  }
  const Icon = category.Icon
  // Flights and transfers: their kind, a shorter title and a flight's route, read from the name (lib/transportCard).
  const transport = place.type === 'transport' ? transportInfo(place.name) : null
  async function remove() {
    const result = await removePlanPlace(place.id)
    if (result.error) return result.error
    router.refresh()
  }
  // Swipe left (or hover on a computer) to delete; off while the place's edit form is open.
  // Swipe left, or the Delete button under the card; both ask first.
  return <SwipeToDelete title={place.name} disabled={editing} hoverButton={false} className="" confirmLabel="Delete place" keepLabel="Keep place" onDelete={remove}
    message={group ? <>Delete <span className="font-semibold">{place.name}</span>? It goes to Deleted places, where anyone on the trip can bring it back.</> : <>Delete <span className="font-semibold">{place.name}</span> and its notes? The rest of your trip will stay.</>}>{askDelete => <>
  <article id={`place-${place.id}`} className={`${planningStyles.place} ${styles[category.value]} scroll-mt-40`}>
      {/* Tapping the photo or text opens the place with its full notes and details. */}
      <div role="button" tabIndex={0} aria-label={`Open ${place.name}`} onClick={() => { if (!editing) openEditor() }} onKeyDown={event => { if (!editing && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); openEditor() } }} className={`${styles.card} ${planningStyles.card} cursor-pointer`}>
      {/* Where it came from (Idea from …) sits under the photo, so the text beside it is shorter. */}
      {/* A flight or transfer without photos: a small icon tile, not a big placeholder (Jen, #285). */}
      {transport && !place.photos.length ? <TransportTile kind={transport.kind} /> : <>
      <div className={styles.thumbnail}>
        <PlacePhoto itemId={place.id} name={place.name} photos={place.photos} onAddress={setFoundAddress} thumbnailClass="block w-full" fallback={<div className={styles.keepsake} aria-hidden="true"><span>{category.eyebrow}</span><Icon size={28} strokeWidth={1} /><span>{place.name.split(/\s+/).map(word => word[0]).slice(0, 3).join('')}</span></div>} />
        {place.source && <IdeaFrom source={place.source} />}
      </div>
      </>}
      <div className={styles.cardBody}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className={styles.eyebrow}>{transport?.label ?? category.eyebrow}</p>
          {getRecommendation(place.tags) === 'option' && <span className="rounded-full border border-mist-line bg-mist px-2.5 py-1 text-label font-semibold uppercase tracking-wider text-link">Alternative</span>}
        </div>
        <h3 className={styles.placeName}>{transport?.title ?? place.name}</h3>
        {transport?.from && <TransportRoute info={transport} time={place.time} endTime={place.endTime} />}
        {!transport?.from && whenLabel(place) && <p className="mt-0.5 flex items-center gap-1 text-xs font-semibold text-link"><Clock size={12} />{whenLabel(place)}</p>}
        {/* The place's own town once Google has it; until then, the destination it's filed under. */}
        <p className={planningStyles.location}>{place.address || foundAddress ? placeTown(place.address || foundAddress!) : place.destination}</p>
        {/* Tap the stars to rate it right here (not transport or a backup option; while Edit details is open,
            the stars are in the form). */}
        {editing || place.type === 'transport' || getRecommendation(place.tags) === 'option' ? !!place.rating && <p className="mt-1"><RatingStars value={place.rating} label={`Your rating: ${place.rating} out of 5`} /></p>
          : <PlaceCardRating itemId={place.id} name={place.name} rating={place.rating} />}
        {/* Notes, typed right on the card (an empty box says Add details…); read-only while Edit details is open. */}
        {editing ? place.notes && <p className={styles.note}>{place.notes}</p> : <PlaceCardNotes itemId={place.id} name={place.name} notes={place.notes} />}
        {/* On a trip planned together: everyone else's notes on this place, by name (yours are the box above). */}
        {place.othersNotes?.map(note => <p key={note.name} className={`${styles.note} whitespace-pre-line`}><span className="font-semibold text-ink">{note.name.split(/\s+/)[0]}:</span> {note.text}</p>)}
        {place.guide && <p className="mt-1 flex items-start gap-1 text-xs text-ink-soft [overflow-wrap:anywhere]"><UserRound size={12} className="mt-0.5 shrink-0" />Guide: {place.guide}</p>}
        {/* Private booking details: only you see these (and they're in your itinerary PDF). */}
        {place.bookingDetails && <p className="mt-1 flex items-start gap-1 text-xs text-muted [overflow-wrap:anywhere]"><LockKeyhole size={12} className="mt-0.5 shrink-0" />{place.bookingDetails}</p>}
        {/* Group trips: who added it (when it wasn't you). */}
        {place.addedBy && <p className="mt-1 text-xs text-muted">Added by {place.addedBy.split(' ')[0]}</p>}
        {place.type === 'transport' && <PlacePrivacy itemId={place.id} on={place.tags.includes(PRIVATE_TAG)} />}
      </div>
    </div>
    {!!dayChips && <DayChips itemId={place.id} days={dayChips} range={dayRange} destination={place.destinationName} />}
    {/* Keyed by the time, so a time set in Edit details shows here once saved (it kept the old, empty one, #226). */}
    {dayTime && !editing && <DayTime key={place.time ?? ''} itemId={place.id} name={place.name} time={place.time ?? ''} />}
    {place.type !== 'transport' && <PlacePeople key={`${place.placeId}:${place.name}:${place.destination}`} compact placeId={place.placeId ?? ''} name={place.name} location={place.destination} itemId={place.id} />}
    <div className={planningStyles.controls}>
    {!editing ? <PlaceQuickEdit compact row itemId={place.id} name={place.name} photos={place.photos}
        leading={<button onClick={openEditor} type="button" className="inline-flex min-h-11 items-center justify-center gap-1.5 px-2 text-xs text-link sm:text-sm"><Pencil size={16} />Edit details</button>}
        trailing={<button onClick={askDelete} type="button" aria-label={`Delete ${place.name}`} className="inline-flex min-h-11 items-center justify-center gap-1.5 px-2 text-xs text-danger sm:text-sm"><Trash2 size={16} />Delete</button>} />
      : <div className="w-full">
        {/* What kind of place it is comes first, so a restaurant saved as a stay is easy to fix. */}
        <fieldset className="mb-3"><legend className="mb-1 text-xs text-muted">What is it?</legend><div className="flex flex-wrap gap-1.5">{categories.map(option => <button key={option.value} type="button" aria-pressed={type === option.value} onClick={() => setType(option.value)} className="chip"><option.Icon size={14} />{option.label}</button>)}</div></fieldset>
        {/* Same fields as the trip editor, plus photos and the day for this plan. */}
        <PlaceEditForm key={type} type={type as PlaceType} city={place.destination} busy={busy || uploading} saveLabel="Save changes" showRating={type !== 'transport'} showStars={false} showNotes={false} onPlaceIdChange={setPlaceId} onClose={() => setEditing(false)} onSave={values => void save(values)}
          initial={{ name: place.name, mealType: place.mealType ?? '', rating: place.rating ?? 0, notes: place.notes ?? '', tags: place.tags, isHighlight: false, alternative: place.alternative ?? '', description: place.description ?? '', link: place.link ?? '', address: place.address ?? '' }}>
          <div className="space-y-1"><p className="text-xs text-muted">Photos</p><EventPhotoInput photos={photos} name={place.name} onChange={setPhotos} onBusyChange={setUploading} /></div>
          {/* Moving a place to another destination puts it under that destination's heading. */}
          <DestinationPicker destinations={destinationChoices} value={destination} selectedId={destinationId} onChange={(name, id) => { setDestination(name); setDestinationId(id) }} labelClass="mb-1 text-xs text-muted" />
          <label className="block text-xs text-muted">{type === 'hotel' ? 'Check-in day (optional)' : 'Day (optional)'}<select value={day} onChange={event => changeDay(event.target.value)} className={inputClass}><option value="">Unscheduled</option>{Array.from({ length: maxDay }, (_, index) => index + 1).map(value => <option key={value} value={value}>{dayName(value)}</option>)}</select></label>
          {/* The booking's date and time (from a confirmation, say). Hotels: check-in and check-out; transport: departure and arrival. */}
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-xs text-muted">{type === 'hotel' ? 'Check-in date' : type === 'transport' ? 'Departs' : 'Date'}<input type="date" value={when.date} onChange={event => changeWhen({ date: event.target.value })} className={inputClass} /></label>
            <label className="block text-xs text-muted">Time<input type="time" value={when.time} onChange={event => changeWhen({ time: event.target.value })} className={inputClass} /></label>
            {(type === 'hotel' || type === 'transport') && <>
              <label className="block text-xs text-muted">{type === 'hotel' ? 'Check-out date' : 'Arrives'}<input type="date" value={when.endDate} min={when.date || undefined} onChange={event => changeWhen({ endDate: event.target.value })} className={inputClass} /></label>
              <label className="block text-xs text-muted">Time<input type="time" value={when.endTime} onChange={event => changeWhen({ endTime: event.target.value })} className={inputClass} /></label>
            </>}
          </div>
          {type === 'activity' && <label className="block text-xs text-muted">Guide (optional)<input value={guide} onChange={event => setGuide(event.target.value)} maxLength={200} placeholder="Minh Tran, Hanoi Food Tours" className={inputClass} /><span className="mt-1 block">Shown on your posted trip, so friends can book them too. Put their phone or email in the booking details below.</span></label>}
          <label className="block text-xs text-muted">Booking details (private)<textarea value={booking} onChange={event => setBooking(event.target.value)} maxLength={2000} rows={2} placeholder="Confirmation number, seats, who booked it…" className={inputClass} /><span className="mt-1 block">Only you see these. They’re never shown on a posted trip, and they’re in your itinerary PDF.</span></label>
          {/* Hotels: how many nights, from the check-in day. The itinerary shows the stay on those days. */}
          {type === 'hotel' && <label className="block text-xs text-muted">Nights (optional)<select value={nights} onChange={event => setNights(event.target.value)} className={inputClass}><option value="">Not set</option>{Array.from({ length: 30 }, (_, index) => index + 1).map(value => <option key={value} value={value}>{value} {value === 1 ? 'night' : 'nights'}</option>)}</select></label>}
        </PlaceEditForm>
        {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
      </div>}
    {saved && <p role="status" className="flex items-center gap-1 text-xs text-link"><Check size={14} />Saved</p>}
    {editing && <div className="w-full">{!removing ? <button type="button" aria-label={`Delete ${place.name}`} className="min-h-11 text-xs text-danger" onClick={() => setRemoving(true)}>Delete place</button> : <div className="text-sm"><p>Delete this place and its notes? The rest of your trip will stay.</p><button type="button" disabled={busy} className="min-h-11 pr-4 text-danger" onClick={async () => {
      if (saving.current) return
      saving.current = true; setBusy(true); setError('')
      try { const result = await removePlanPlace(place.id); if (result.error) setError(result.error); else router.refresh() }
      catch { setError('Could not remove. Please try again.') } finally { saving.current = false; setBusy(false) }
    }}>{busy ? 'Deleting…' : 'Delete this place'}</button><button type="button" disabled={busy} className="min-h-11" onClick={() => setRemoving(false)}>Keep place</button></div>}{error && <p role="alert" className="text-sm text-danger">{error}</p>}</div>}
    </div>
  </article>
  </>}</SwipeToDelete>
}
// Planner action row: a round icon button with its label underneath.
const action = 'group flex flex-col items-center gap-1.5 text-center text-xs leading-tight text-ink'
const actionIcon = 'flex size-14 items-center justify-center rounded-full border shadow-card transition-transform group-active:scale-95'
// Budget, overall rating (5 stars sets the Must go! stamp, 1 star Avoid) and travel-style tags: chosen when posting, and
// changeable afterwards in Edit trip details. Day trip isn't a tag here; it follows the trip type.
// Budget, overall rating and the cover photo. (When to go and trip tags aren't asked any more; trips keep any they have.)
function TripExtras({ budget, onBudget, rating, onRating, legendClass, cover }: { cover?: React.ReactNode; budget: number; onBudget: (value: number) => void; rating: number; onRating: (value: number) => void; legendClass: string }) {
  return <>
    <fieldset><legend className={legendClass}>Budget</legend><div className="flex gap-2">{[1, 2, 3, 4, 5].map(value => <button key={value} type="button" onClick={() => onBudget(budget === value ? 0 : value)} className={`text-title ${value <= budget ? 'text-gold' : 'text-gold-faint'}`} aria-label={`${value} dollar signs`}>$</button>)}</div></fieldset>
    <fieldset><legend className={legendClass}>Overall trip rating</legend><div className="flex gap-1"><StarPicker value={rating} onChange={onRating} name="trip" size={26} /></div></fieldset>
    {cover}
  </>
}
// "Positano, SA, Italy, Italy" → "Positano, SA, Italy": a name saved with its country added twice.
function cleanDestination(name: string) { return name.split(',').map(part => part.trim()).filter((part, index, parts) => part && part.toLowerCase() !== parts[index - 1]?.toLowerCase()).join(', ') }

// Which destination a place goes under: your trip's destinations as buttons, or "Somewhere else…" to type a new one.
// Nothing is chosen for you unless the place already belongs somewhere (editing) or was added from a destination or day.
function DestinationPicker({ destinations, value, selectedId, onChange, labelClass }: { destinations: { id: string; name: string }[]; value: string; selectedId: string | null; onChange: (name: string, id: string | null) => void; labelClass: string }) {
  const options = destinations.filter(d => d.name !== 'Destination to decide')
  const [typing, setTyping] = useState(!options.length || (!!value && !selectedId && !options.some(d => d.name === value)))
  // Each button is one destination (by id), so two that read alike, like two "Positano"s, stay separate.
  return <fieldset className="space-y-1.5"><legend className={labelClass}>Destination</legend>
    {options.length > 0 && <div className="flex flex-wrap gap-1.5">
      {options.map(d => <button key={d.id} type="button" aria-pressed={!typing && selectedId === d.id} onClick={() => { setTyping(false); onChange(d.name, d.id) }} className="chip">{cleanDestination(d.name)}</button>)}
      <button type="button" aria-pressed={typing} onClick={() => { setTyping(true); onChange('', null) }} className="chip"><Plus size={14} />Somewhere else…</button>
    </div>}
    {typing && <PlacesAutocomplete maxLength={160} value={value} onChange={name => onChange(name, null)} onSelect={(main, secondary) => onChange(cleanDestination([main, secondary].filter(Boolean).join(', ')), null)} type="destination" placeholder="City or area" aria-label="New destination" className={inputClass} />}
  </fieldset>
}

// Two or more destinations that look like the same place: ask, then merge them into the shortest name (their
// places, days and hotel stays move across). Asked rather than automatic: "Springfield, IL" and "Springfield, MO" differ.
function MergeLookAlikes({ tripId, keep, others, nearHotel = false, transportOnly = false }: { tripId: string; keep: { id: string; name: string }; others: { id: string; name: string }[]; nearHotel?: boolean; transportOnly?: boolean }) {
  const router = useRouter()
  const [hidden, setHidden] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (hidden) return null
  return <div role="status" className="panel mb-6 space-y-3 border-link p-4 text-sm">
    {transportOnly
      ? <p className="text-ink"><strong>{cleanDestination(others[0].name)}</strong> only has your flights or transfers. Move them into <strong>{cleanDestination(keep.name)}</strong>, so the trip starts where you land?</p>
      : nearHotel
      ? <p className="text-ink">The places in <strong>{cleanDestination(others[0].name)}</strong> are near your hotel in <strong>{cleanDestination(keep.name)}</strong>. Same hotel, same stay?</p>
      : <p className="text-ink"><strong>{cleanDestination(keep.name)}</strong> and {others.map((other, index) => <span key={other.id}>{index > 0 && ' and '}<strong>{cleanDestination(other.name)}</strong></span>)} look like the same place.</p>}
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={busy} onClick={async () => {
        setBusy(true); setError('')
        try {
          for (const other of others) { const result = await mergePlanDestination(tripId, other.id, keep.id); if (result.error) { setError(result.error); return } }
          router.refresh()
        } catch { setError('Could not merge them. Please try again.') } finally { setBusy(false) }
      }} className="btn btn-primary btn-sm">{busy ? 'Merging…' : `${transportOnly ? 'Move into' : 'Merge into'} ${cleanDestination(keep.name)}`}</button>
      <button type="button" disabled={busy} onClick={() => setHidden(true)} className="btn btn-outline btn-sm">{nearHotel || transportOnly ? 'Keep it separate' : 'They’re different'}</button>
    </div>
    {error && <p role="alert" className="text-danger">{error}</p>}
  </div>
}

// A destination heading's Edit panel: change the destination, move all its places into another one (which
// removes it), or remove it. Removing one that has places asks first and says how many go with it.
// The trip's Edit form → Where: change a destination's name (a trip started from a hospital or a hotel's address
// instead of its town). Its places stay with it; if the trip already has that destination, they join it.
function StopName({ tripId, destination, label }: { tripId: string; destination: { id: string; name: string }; label?: string }) {
  const router = useRouter()
  const [name, setName] = useState(destination.name)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const changed = !!name.trim() && name.trim() !== destination.name
  return <div className="space-y-2">
    <PlacesAutocomplete maxLength={160} value={name} onChange={value => { setName(value); setMessage('') }} onSelect={(main, secondary) => setName(cleanDestination([main, secondary].filter(Boolean).join(', ')))} type="destination" placeholder="City or area" aria-label={label ?? `Rename ${cleanDestination(destination.name)}`} className={inputClass} />
    {changed && <button type="button" disabled={busy} onClick={async () => {
      setBusy(true); setMessage('')
      try { const result = await renamePlanDestination(tripId, destination.id, name); if (result.error) setMessage(result.error); else router.refresh() }
      catch { setMessage('Could not save. Please try again.') } finally { setBusy(false) }
    }} className="btn btn-primary btn-sm">{busy ? 'Saving…' : 'Save destination'}</button>}
    {message && <p role="alert" className="text-sm text-danger">{message}</p>}
  </div>
}

function DestinationEditor({ tripId, destination, places, others, onClose }: { tripId: string; destination: { id: string; name: string }; places: number; others: { id: string; name: string }[]; onClose: () => void }) {
  const router = useRouter()
  const [name, setName] = useState(destination.name)
  const [moveTo, setMoveTo] = useState<{ id: string; name: string } | null>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const placesLabel = `${places} ${places === 1 ? 'place' : 'places'}`
  async function run(action: () => Promise<{ error?: string }>) {
    setBusy(true); setError('')
    try { const result = await action(); if (result.error) setError(result.error); else { onClose(); router.refresh() } }
    catch { setError('Could not save. Please try again.') } finally { setBusy(false) }
  }
  return <div className="panel mb-5 space-y-5 p-4">
    <fieldset disabled={busy} className="space-y-5">
      <div className="space-y-2"><p className="text-sm font-semibold text-ink">Change destination</p>
        <PlacesAutocomplete maxLength={160} value={name} onChange={setName} onSelect={(main, secondary) => setName(cleanDestination([main, secondary].filter(Boolean).join(', ')))} type="destination" placeholder="City or area" aria-label="Destination" className={inputClass} />
        <button type="button" disabled={!name.trim() || name.trim() === destination.name} onClick={() => void run(() => renamePlanDestination(tripId, destination.id, name))} className="btn btn-primary btn-sm">Save</button>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        {places > 0 && <p className="text-xs text-muted">Its {placesLabel} stay with it{others.length ? '. If the trip already has that destination, they join it' : ''}.</p>}</div>
      {places > 0 && others.length > 0 && <div className="space-y-2"><p className="text-sm font-semibold text-ink">Move its places to…</p>
        <div className="flex flex-wrap gap-1.5">{others.map(other => <button key={other.id} type="button" aria-pressed={moveTo?.id === other.id} onClick={() => setMoveTo(current => current?.id === other.id ? null : other)} className="chip">{cleanDestination(other.name)}</button>)}</div>
        {moveTo && <button type="button" onClick={() => void run(() => mergePlanDestination(tripId, destination.id, moveTo.id))} className="btn btn-primary btn-sm">Move {placesLabel} to {cleanDestination(moveTo.name)} and remove {cleanDestination(destination.name)}</button>}</div>}
      {others.length > 0 && <div className="space-y-2 border-t border-line-soft pt-4">
        {!confirmRemove ? <button type="button" onClick={() => places ? setConfirmRemove(true) : void run(() => removePlanDestination(tripId, destination.id))} className="inline-flex items-center gap-1.5 text-sm font-semibold text-danger"><Trash2 size={16} />Remove destination</button>
        : <><p className="text-sm text-ink">Remove {cleanDestination(destination.name)} and its {placesLabel}? Their notes, ratings and photos go too. This can’t be undone.{others.length > 0 && ' To keep them, move them to another destination above instead.'}</p>
          <div className="flex flex-wrap gap-2"><button type="button" onClick={() => void run(() => removePlanDestination(tripId, destination.id, true))} className="btn btn-danger btn-sm">Remove destination and {placesLabel}</button><button type="button" onClick={() => setConfirmRemove(false)} className="btn btn-outline btn-sm">Keep it</button></div></>}
      </div>}
    </fieldset>
    <button type="button" onClick={onClose} className="text-sm text-link">Done</button>
  </div>
}

function DetailsForm({ trip }: { trip: Trip }) {
  const router = useRouter()
  const coverPhotos = tripPhotoList(trip)
  const [cover, setCover] = useState<string | null>(trip.coverPhoto ?? coverPhotos[0] ?? null)
  const [coverBusy, setCoverBusy] = useState(false)
  const [coverMessage, setCoverMessage] = useState('')
  const [coverFocus, setCoverFocus] = useState<string | null>(trip.coverPhoto ? trip.coverFocus ?? null : null)
  const focusSave = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Framing saves a moment after the last drag or zoom.
  function frameCover(focus: string | null) {
    setCoverFocus(focus); setCoverMessage('')
    if (focusSave.current) clearTimeout(focusSave.current)
    const url = cover
    if (!url) return
    focusSave.current = setTimeout(async () => {
      try { const result = await setTripCover(trip.id, url, focus); setCoverMessage(result.error ?? 'Saved.'); if (!result.error) router.refresh() }
      catch { setCoverMessage('Could not save. Please try again.') }
    }, 700)
  }
  // Kept as they are (no longer asked): the trip's When to go months and tags.
  const [months] = useState<string[]>(trip.bestMonths ?? [])
  const [audience, setAudience] = useState(trip.audience ?? '')
  const stops = trip.destinations.filter(destination => destination.name !== 'Destination to decide')
  const [stopDays, setStopDays] = useState<Record<string, string>>(Object.fromEntries(stops.map(stop => [stop.id, stop.days ? String(stop.days) : ''])))
  const [length, setLength] = useState(trip.durationDays ? String(trip.durationDays) : '')
  // The trip grows to fit the days given to its destinations.
  function setStopDay(id: string, value: string) {
    const next = { ...stopDays, [id]: value }
    setStopDays(next)
    const total = Object.values(next).reduce((sum, days) => sum + (Number(days) || 0), 0)
    if (total > (Number(length) || 0)) setLength(String(total))
  }
  const [budget, setBudget] = useState(trip.budget ?? 0)
  const [tripRating, setTripRating] = useState(trip.tripRating ?? 0)
  // Retired tags show as the tag they now count as (Hiking → Nature), so saving keeps them.
  const [tags] = useState<string[]>([...new Set((trip.tags ?? []).map(tag => tagMeta(tag)?.id ?? tag).filter(tag => tag !== 'day-trip'))])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  return <>{stops.length > 0 && <section className="panel mb-3 space-y-3 p-4" aria-labelledby="trip-where-heading">
    <h3 id="trip-where-heading" className="type-label text-ink">Where</h3>
    {stops.map(stop => <StopName key={`${stop.id}:${stop.name}`} tripId={trip.id} destination={stop} label={stops.length > 1 ? undefined : 'Destination'} />)}
  </section>}<form className="panel space-y-3 p-4" onSubmit={async event => {
    event.preventDefault(); if (busy) return
    setBusy(true); setMessage('')
    const form = event.currentTarget, data = new FormData(form)
    // Saved: close the Edit box (the trip's details show above it).
    try { const result = await savePlanDetails(trip.id, data); setMessage(result.error || ''); if (!result.error) { form.closest('details')?.removeAttribute('open'); window.scrollTo({ top: 0, behavior: 'smooth' }); router.refresh() } }
    catch { setMessage('Could not save. Please try again.') } finally { setBusy(false) }
  }}><fieldset disabled={busy} className="min-w-0 space-y-3"><label className="block text-sm">Trip name<input name="title" required defaultValue={trip.title} maxLength={160} className={inputClass} /></label><label className="block text-sm">Number of days (optional)<input name="durationDays" type="number" min="1" step="1" value={length} onChange={event => setLength(event.target.value)} className={inputClass} /></label>{stops.length > 0 && <fieldset><legend className="mb-1 text-sm">Days in each destination (optional)</legend><p className="mb-2 text-xs text-muted">The itinerary sets those days aside for each stop, in order.</p><div className="space-y-2">{stops.map(stop => <label key={stop.id} className="flex items-center justify-between gap-3 text-sm"><span className="min-w-0 break-words">{stop.name}</span><input type="number" min="1" max="365" step="1" inputMode="numeric" aria-label={`Days in ${stop.name}`} value={stopDays[stop.id] ?? ''} onChange={event => setStopDay(stop.id, event.target.value)} placeholder="–" className="field w-20 shrink-0" /></label>)}</div><input type="hidden" name="destinationDays" value={JSON.stringify(stopDays)} /></fieldset>}<fieldset><legend className="mb-2 text-sm">Who is this trip for?</legend><input type="hidden" name="audience" value={audience} /><div className="flex flex-wrap gap-2">{([{ value: 'friends', label: 'Friends' }, { value: 'family', label: 'Family' }, { value: 'romantic', label: 'Couples' }, { value: 'solo', label: 'Solo' }] as const).map(option => <button key={option.value} type="button" aria-pressed={audience === option.value} onClick={() => setAudience(option.value)} className="chip">{option.label}</button>)}</div></fieldset><DateFields start={trip.start} end={trip.end} /><p className="text-xs text-muted">Leave both dates blank to keep things flexible.</p><TripExtras budget={budget} onBudget={setBudget} rating={tripRating} onRating={setTripRating} legendClass="mb-2 text-sm" cover={coverPhotos.length > 0 && <fieldset className="min-w-0"><legend className="mb-1 text-sm">Cover photo</legend><p className="mb-1 text-xs text-muted">Tap a photo to make it the cover. It saves straight away. {coverMessage}</p><CoverPhotoPicker photos={coverPhotos} value={cover} disabled={coverBusy} onRemove={async url => { const result = await removeTripPhoto(trip.id, url); if (result.error) return result.error; if (url === cover) { setCover(coverPhotos.find(photo => photo !== url) ?? null); setCoverFocus(null) } router.refresh() }} onChange={async url => { const previous = cover; setCover(url); setCoverFocus(null); setCoverBusy(true); setCoverMessage(''); try { const result = await setTripCover(trip.id, url); if (result.error) { setCover(previous); setCoverMessage(result.error) } else { setCoverMessage('Saved.'); router.refresh() } } catch { setCover(previous); setCoverMessage('Could not save. Please try again.') } finally { setCoverBusy(false) } }} />{cover && <div className="mt-2"><CoverFramer url={cover} value={coverFocus} disabled={coverBusy} onChange={frameCover} /></div>}</fieldset>} /><input type="hidden" name="bestMonths" value={JSON.stringify(months)} /><input type="hidden" name="budget" value={budget} /><input type="hidden" name="tripRating" value={tripRating} /><input type="hidden" name="tags" value={JSON.stringify(tags)} /><label className="block text-sm">Trip notes & tips (optional)<textarea name="notes" rows={4} defaultValue={trip.notes ?? ''} maxLength={8000} placeholder="Tips, packing list, visa info…" className={inputClass} /></label><button className={buttonClass}>{busy ? 'Saving…' : 'Save details'}</button></fieldset>{message && <p role="status" className="text-sm">{message}</p>}</form></>
}

// Itinerary tab: how many days the trip is, so places can be put on days.
function TripDaysPrompt({ tripId, current, onDone, hint = 'Then give each place a day.' }: { tripId: string; current?: number; onDone?: () => void; hint?: string }) {
  const router = useRouter()
  const [days, setDays] = useState(current ? String(current) : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <form className="panel mb-5 p-4" onSubmit={async event => {
    event.preventDefault(); if (busy) return
    setBusy(true); setError('')
    try { const result = await setPlanDays(tripId, Number(days)); if (result.error) setError(result.error); else { onDone?.(); router.refresh() } }
    catch { setError('Could not save. Please try again.') } finally { setBusy(false) }
  }}>
    <label className="block text-sm font-semibold text-ink">How many days is your trip?
      <span className="mt-0.5 block text-xs font-normal text-muted">{hint}</span>
      <span className="mt-2 flex items-center gap-2"><input id={`trip-days-${tripId}`} type="number" inputMode="numeric" min={1} max={365} step={1} required value={days} onChange={event => setDays(event.target.value)} placeholder="e.g. 5" className="field max-w-32" />
      <button disabled={busy} className={buttonClass}>{busy ? 'Saving…' : 'Set days'}</button></span>
    </label>
    {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
  </form>
}

// Itinerary tab: a dotted "+ Add a day" after the last day, which makes the trip one day longer.
// "When does the trip start?" under the Days / Dates switch; the end date follows from the trip's length.
function StartDateForm({ tripId, initial = '', onDone }: { tripId: string; initial?: string; onDone: () => void }) {
  const router = useRouter()
  const [start, setStart] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <form className="panel mb-5 flex flex-wrap items-end gap-3 p-4" onSubmit={async event => {
    event.preventDefault(); if (!start || busy) return
    setBusy(true); setError('')
    try { const result = await setPlanStartDate(tripId, start); if (result.error) setError(result.error); else { router.refresh(); onDone() } }
    catch { setError('Could not save. Please try again.') } finally { setBusy(false) }
  }}>
    <label className="min-w-0 flex-1"><span className="type-label">{initial ? 'Start date' : 'When does the trip start?'}</span><input type="date" required value={start} onChange={event => setStart(event.target.value)} className={inputClass} /></label>
    <button className="btn btn-primary" disabled={!start || busy}>{busy ? 'Saving…' : initial ? 'Save' : 'Use dates'}</button>
    {error && <p role="alert" className="w-full text-sm text-danger">{error}</p>}
  </form>
}

function AddDay({ tripId, days }: { tripId: string; days: number }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <div className="mb-8">
    <button type="button" disabled={busy || days >= 365} onClick={async () => {
      setBusy(true); setError('')
      try { const result = await setPlanDays(tripId, days + 1); if (result.error) setError(result.error); else router.refresh() }
      catch { setError('Could not add a day. Please try again.') } finally { setBusy(false) }
    }} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-mist-edge text-sm font-semibold text-link hover:bg-mist disabled:opacity-50"><Plus size={18} />{busy ? 'Adding…' : 'Add a day'}</button>
    {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
  </div>
}

// Under each day: delete it. Its places move to Unscheduled and later days move up.
function DeleteDay({ tripId, day, places }: { tripId: string; day: number; places: number }) {
  const dayName = useContext(DayNames)
  const router = useRouter()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function remove() {
    setBusy(true); setError('')
    try { const result = await deletePlanDay(tripId, day); if (result.error) setError(result.error); else { setConfirming(false); router.refresh() } }
    catch { setError('Could not delete this day. Please try again.') } finally { setBusy(false) }
  }
  return <div className="mt-2 text-right text-xs">
    {!confirming ? <button type="button" onClick={() => places ? setConfirming(true) : void remove()} disabled={busy} className="min-h-9 text-danger hover:underline disabled:opacity-50">{busy ? 'Deleting…' : `Delete ${dayName(day)}`}</button>
    : <span className="inline-flex flex-wrap items-center justify-end gap-3 text-ink">Delete {dayName(day)}? Its {places === 1 ? 'place moves' : `${places} places move`} to Unscheduled.
      <button type="button" disabled={busy} onClick={() => void remove()} className="min-h-9 font-semibold text-danger">{busy ? 'Deleting…' : 'Delete'}</button>
      <button type="button" disabled={busy} onClick={() => setConfirming(false)} className="min-h-9">Keep</button></span>}
    {error && <p role="alert" className="mt-1 text-danger">{error}</p>}
  </div>
}

// On an unscheduled place in a day-by-day trip: one tap puts it on a day. "+" adds a new day for it.
// range: the days set aside for this place's destination; those chips are outlined and named above the row.
// Day by day: set a place's time right under it. Saves when a full time is picked; the day then sorts by time.
function DayTime({ itemId, name, time }: { itemId: string; name: string; time: string }) {
  const router = useRouter()
  const [value, setValue] = useState(time)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save(next: string) {
    if (next === time) return
    setBusy(true); setError('')
    try { const result = await setPlaceTime(itemId, next || null); if (result.error) { setError(result.error); setValue(time) } else router.refresh() }
    catch { setError('Could not save the time. Please try again.'); setValue(time) } finally { setBusy(false) }
  }
  return <div className="flex flex-wrap items-center gap-2 border-t border-line-soft px-3 py-2.5">
    <label className="flex items-center gap-2 text-label font-semibold uppercase tracking-label text-muted"><Clock size={14} />Time
      <input type="time" value={value} disabled={busy} aria-label={`Time for ${name}`} onChange={event => setValue(event.target.value)} onBlur={() => void save(value)}
        className="field w-32 !min-h-9 !py-1 normal-case tracking-normal" /></label>
    {value && <button type="button" disabled={busy} onClick={() => { setValue(''); void save('') }} className="text-xs text-link underline">Clear</button>}
    {busy && <span role="status" className="text-xs text-muted">Saving…</span>}
    {error && <p role="alert" className="w-full text-xs text-danger">{error}</p>}
  </div>
}

function DayChips({ itemId, days, range, destination }: { itemId: string; days: number; range?: DayRange; destination?: string }) {
  const dayName = useContext(DayNames)
  const router = useRouter()
  const [busy, setBusy] = useState<number | null>(null)
  const [error, setError] = useState('')
  async function move(day: number) {
    setBusy(day); setError('')
    try { const result = await setPlaceDay(itemId, day); if (result.error) setError(result.error); else router.refresh() }
    catch { setError('Could not move this place. Please try again.') } finally { setBusy(null) }
  }
  return <div className="border-t border-line-soft px-3 py-2.5">
    <p className="mb-1.5 text-label font-semibold uppercase tracking-label text-muted">Add to a day{range && destination && <span className="ml-1 normal-case tracking-normal text-link">· {destination}: day{range.start === range.end ? ` ${range.start}` : `s ${range.start}–${range.end}`}</span>}</p>
    <div className="flex flex-wrap gap-1.5">
      {Array.from({ length: days }, (_, index) => index + 1).map(day => <button key={day} type="button" disabled={busy !== null} onClick={() => void move(day)} aria-label={`Move to day ${day}`} className={`chip min-w-12 justify-center font-semibold ${range && day >= range.start && day <= range.end ? "!border-link" : ""} disabled:opacity-50`}>{busy === day ? '…' : dayName(day)}</button>)}
      <button type="button" disabled={busy !== null || days >= 365} onClick={() => void move(days + 1)} aria-label={`Add day ${days + 1} for this place`} title="New day" className="flex min-h-9 min-w-9 items-center justify-center rounded-full border border-dashed border-mist-edge text-link hover:bg-mist disabled:opacity-50">{busy === days + 1 ? '…' : <Plus size={16} />}</button>
    </div>
    {error && <p role="alert" className="mt-1 text-xs text-danger">{error}</p>}
  </div>
}

// Itinerary tab: ask the AI to put the unscheduled places on days, review its plan, then apply it.
// At the top of the trip, next to the AI chat (wide: on its own row); its suggested days take the full width.
function OrganizeWithAI({ tripId, places, canFill, hasDays, autoStart, wide, onStarted, onNeedDays }: { tripId: string; places: (Place & { destination: string })[]; canFill: boolean; hasDays: boolean; autoStart: boolean; wide: boolean; onStarted: () => void; onNeedDays: () => void }) {
  const dayName = useContext(DayNames)
  const router = useRouter()
  const [state, setState] = useState<'idle' | 'thinking' | 'review' | 'applying'>('idle')
  const [plan, setPlan] = useState<{ assignments: { id: string; day: number }[]; days: { day: number; theme: string; why: string }[]; checked?: string[]; fixed?: number } | null>(null)
  const [error, setError] = useState('')
  // Re-plan: every place, from scratch (also moves places already on a day). Otherwise only the unscheduled ones.
  const [replan, setReplan] = useState(false)
  const name = (id: string) => places.find(place => place.id === id)?.name ?? ''
  async function organize(whole: boolean) {
    setReplan(whole); setState('thinking'); setError('')
    try {
      const response = await fetch(`/api/plan/${tripId}/organize`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ replan: whole }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Something went wrong.')
      if (!data.assignments.length) throw new Error('Postcard couldn’t find a good day for these places. Try the day buttons instead.')
      setPlan(data); setState('review')
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Something went wrong.'); setState('idle') }
  }
  async function apply() {
    if (!plan) return
    setState('applying'); setError('')
    try { const result = await applyDayPlan(tripId, plan.assignments, replan); if (result.error) { setError(result.error); setState('review') } else { setPlan(null); setState('idle'); router.refresh() } }
    catch { setError('Could not apply the plan. Please try again.'); setState('review') }
  }
  // The days were just set: put the places on days straight away (no review; they can be moved afterwards).
  async function organizeNow() {
    setReplan(false); setState('thinking'); setError('')
    try {
      const response = await fetch(`/api/plan/${tripId}/organize`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apply: true }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Something went wrong.')
      setState('idle'); router.refresh()
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Something went wrong.'); setState('idle') }
  }
  useEffect(() => {
    if (!autoStart) return
    const timer = setTimeout(() => { onStarted(); void organizeNow() }, 0)
    return () => clearTimeout(timer)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart])
  const byDay = plan ? [...new Set(plan.assignments.map(a => a.day))].sort((a, b) => a - b) : []
  const reviewing = state === 'review' || state === 'applying'
  return <div className={wide || reviewing ? 'col-span-2' : ''}>
    {!reviewing ? <button type="button" disabled={state === 'thinking'} onClick={() => { if (!hasDays) onNeedDays(); else void organize(!canFill) }} className="btn btn-outline w-full gap-1.5 whitespace-nowrap bg-mist px-3 hover:bg-mist-strong"><Sparkles size={18} className="shrink-0" />{state === 'thinking' ? 'Planning…' : canFill ? 'Plan days with AI' : 'Re-plan days with AI'}</button>
    : plan && <div className="panel p-4">
      <p className="flex items-center gap-2 text-sm font-semibold text-ink"><Sparkles size={16} />Suggested days</p>
      <p className="mt-1 text-xs text-muted">{replan ? 'A fresh plan for every place. ' : ''}Nothing moves until you apply. You can change any day afterwards.</p>
      {/* What the plan was checked against (opening hours on each date, distances, busy days), and what that changed. */}
      {!!plan.checked?.length && <p className="mt-2 flex items-start gap-1.5 text-xs text-link"><Check size={14} className="mt-px shrink-0" />Checked: {plan.checked.join(', ').toLowerCase()}{plan.fixed ? `. Moved places to fix ${plan.fixed} ${plan.fixed === 1 ? 'problem' : 'problems'}.` : '.'}</p>}
      <div className="mt-3 space-y-3">{byDay.map(day => { const theme = plan.days.find(d => d.day === day); return <section key={day} className="rounded-xl bg-paper p-3">
        <h3 className="type-label text-ink normal-case">{dayName(day)}{theme ? ` · ${theme.theme}` : ''}</h3>
        {theme?.why && <p className="mt-0.5 text-xs text-muted">{theme.why}</p>}
        <ul className="mt-1.5 list-disc pl-5 text-sm text-ink-soft">{plan.assignments.filter(a => a.day === day).map(a => <li key={a.id}>{name(a.id)}</li>)}</ul>
      </section> })}</div>
      <div className="mt-4 flex gap-2">
        <button type="button" disabled={state === 'applying'} onClick={() => void apply()} className={`${buttonClass} flex-1`}>{state === 'applying' ? 'Applying…' : 'Apply these days'}</button>
        <button type="button" disabled={state === 'applying'} onClick={() => { setPlan(null); setState('idle') }} className="btn btn-outline">Cancel</button>
      </div>
    </div>}
    {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
  </div>
}

// All of a trip's photos for choosing a cover: trip photos, then each place's, once each.
function tripPhotoList(trip: Trip) {
  return [...new Set([...(trip.tripPhotos ?? []), ...trip.destinations.flatMap(d => d.items.flatMap(item => item.photos))])]
}

// On a transport card: keep this one private (only you see it; it isn't shown when the trip is posted), or show it.
function PlacePrivacy({ itemId, on }: { itemId: string; on: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <div className="relative z-[2] mt-2" onClick={event => event.stopPropagation()}>
    <label className="inline-flex items-center gap-2 text-xs font-semibold text-link">
      <input type="checkbox" role="switch" checked={on} disabled={busy} onChange={async event => {
        const next = event.target.checked
        setBusy(true); setError('')
        try { const result = await setPlacePrivate(itemId, next); if (result.error) setError(result.error); else router.refresh() }
        catch { setError('Could not save. Please try again.') } finally { setBusy(false) }
      }} className="size-4 accent-link" />
      <EyeOff size={12} />{on ? 'Private: only you see this' : 'Keep private'}
    </label>
    {error && <p role="alert" className="mt-1 text-xs text-danger">{error}</p>}
  </div>
}

// "Sort this day": flights, then the car or transfer, the hotel, then meals in order (lib/dayOrder). Only shown when
// the day isn't in that order already, so it never sits there doing nothing, and not on a day that came from an
// imported itinerary or email (its places' ids are "<import>:<n>", actions/planImport): that day is already in the
// itinerary's own order. Not on trips you've been on either: nothing left to plan.
function SortDay({ tripId, places, day, lastDay }: { tripId: string; places: (Place & { destination: string })[]; day: number; lastDay: number }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const sorted = sortDay(places, { day, lastDay })
  if (places.length < 2 || places.every(place => place.id.includes(':')) || sorted.every((place, index) => place.id === places[index].id)) return null
  return <button type="button" disabled={busy} onClick={async () => {
    setBusy(true)
    try { const result = await setDayOrder(tripId, sorted.map(place => place.id)); if (!result.error) router.refresh() } finally { setBusy(false) }
  }} className="chip mb-3"><ArrowDownUp size={14} />{busy ? 'Sorting…' : 'Sort this day'}</button>
}
