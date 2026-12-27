import Anthropic from '@anthropic-ai/sdk'
import sharp from 'sharp'
import { pdfText } from '@/lib/pdfText'

// Turning travel notes and documents into an itinerary (places, days, dates). Used by the import (api/extract-pdf),
// emailed-in imports (lib/inboxImport) and the assistant connector's "import a trip" (api/mcp).
// Claude Opus 5.5, thinking a little before it answers: the earlier model couldn't think while giving structured
// output, and dropped or misread places in messier notes.
const client = new Anthropic()
const MODEL = 'claude-opus-5-5'

export type ExtractedItem = { type: string; name: string; notes: string; mealType?: string; dayIndex?: number; date?: string; time?: string; endDate?: string; endTime?: string }
export type ExtractedDest = { name: string; country: string; items: ExtractedItem[] }
export type ExtractedItinerary = {
  title: string
  startDate?: string
  endDate?: string
  destinations: ExtractedDest[]
}

// The itinerary's shape. Structured output keeps the answer to it; numbers' ranges (days, nights) are checked in
// lib/planImport, as structured output doesn't take limits. Only fields the app reads: with more optional ones
// Claude turned it down ("Schema is too complex").
const ITINERARY_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    startDate: { type: 'string', description: 'YYYY-MM-DD' },
    endDate: { type: 'string', description: 'YYYY-MM-DD' },
    destinations: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          country: { type: 'string' },
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                type: { type: 'string', enum: ['hotel', 'activity', 'food_drink', 'transport'] },
                name: { type: 'string' },
                notes: { type: 'string' },
                booking: { type: 'string', description: 'Private booking details for the traveller only: confirmation or record numbers, booking references, seat and cabin, room type, who booked it, party size, the cancellation policy, deposits and what is still to pay (amounts and deadlines), check-in or arrival instructions, and for a tour or activity the phone, email and meeting point of its guide or driver. Never card numbers or other payment card details. Omit if none.' },
                guide: { type: 'string', description: 'For a tour or activity: who guides it, as a name and company if given ("Minh Tran, Hanoi Food Tours"). Never a phone number or email (those go in booking). Omit if none.' },
                mealType: { type: 'string', enum: ['breakfast', 'lunch', 'dinner', 'drinks', 'coffee', 'dessert', 'bakery'] },
                dayIndex: { type: 'integer', description: 'Trip day number for dated restaurants or activities. Omit when no day is clear.' },
                date: { type: 'string', description: 'Calendar date of the booking or visit, YYYY-MM-DD, exactly as the document gives it (a hotel: check-in date; a flight: departure date). Omit if the document gives no calendar date.' },
                time: { type: 'string', description: 'Local start time, 24-hour HH:MM (a reservation time, tour start, hotel check-in time, flight departure). Omit if none is given.' },
                endDate: { type: 'string', description: 'YYYY-MM-DD: a hotel\'s check-out date, a flight\'s arrival date, or the last day of a multi-day activity. Omit if none.' },
                nights: { type: 'integer', description: 'Hotels only: nights stayed, from the document or from the days the itinerary spends there. Omit if unclear.' },
                endTime: { type: 'string', description: 'Local end time, 24-hour HH:MM (check-out time, flight arrival, activity end). Omit if none.' },
              },
              required: ['type', 'name', 'notes'],
              additionalProperties: false,
            },
          },
        },
        required: ['name', 'country', 'items'],
        additionalProperties: false,
      },
    },
  },
  required: ['title', 'destinations'],
  additionalProperties: false,
}

// What to take from the document. A finished trip's import (posting a trip already taken) keeps only what really
// happened or is booked: agency itineraries' "optional" and "nearby" extras used to appear as places people went.
// Planning notes keep everything the travellers put on the plan, booked or not (a group chat's "once the boat's
// confirmed, I'll book these" dinners are the plan), and their own ideas, but still not a supplier's extras: emailed-in
// imports are added without a review step. These open the prompt rather than being added after it: a later "include ideas too" lost to the
// opening "only confirmed" and dropped every dinner not yet booked.
const CONFIRMED_ONLY = `Extract only confirmed or scheduled items from this travel document. It may be a professionally compiled itinerary, booking confirmation, reservation email, hotel folio, or trip notes.

- Include a place only when it is actually booked, scheduled, attended, stayed at, or explicitly placed on the itinerary. For a professional itinerary, entries in its day-by-day schedule count as confirmed.
- Exclude suggestions, recommendations, options, alternatives, "consider" lists, nearby places, and unselected restaurants or activities — even if they sound appealing.
- Exception: a plain list of places the traveller kept themselves, such as a saved list or favourites in Google Maps, Apple Maps or another app (names with ratings, categories or their own notes, and no bookings or schedule), is a record of the places they went: include every place on it.`

const PLANNING = `Extract every place from these trip planning notes. They may be a message or email between travellers, a draft plan, a list of ideas, or booking confirmations.

- Include every place on the plan whether or not it is booked yet: confirmed bookings, places the travellers plan, hope or intend to book ("once the boat is confirmed I'll book these", "trying to get…", "~8:30"), and ideas, suggestions and recommendations they list. Booking status never decides whether a place is included.
- A planned meal or activity on a day counts even with a generic name ("Private chef", "Hotel restaurant", "Boat day"): name it as the notes do. Give each its date and time when stated, approximate times ("~6:30 PM") as that time.
- Ideas count when the travellers chose to list them: their own wish list, a friend's recommendations they pasted, a guide's picks they copied. Include those.
- Leave out the extras that come with a supplier's document rather than from the travellers: a travel agent's or hotel's "optional", "you might also enjoy", "nearby restaurants" or "consider" lists, and alternatives the document offers that weren't chosen. From an agency itinerary or a booking confirmation, keep what it books or schedules.
- Leave out places mentioned in passing that aren't part of the plan (for example "upstairs from Frascati, where we went last year": Frascati is not on this trip).`

const EXTRACT_RULES = `- Before extracting individual reservations, inspect the whole document for the property that issued it. Include accommodation when the overall context makes it clear with high confidence that this is where the traveller is staying, even if the booking details are absent. A prominent hotel or resort name/logo in the header, cover, letterhead, or recurring page header is strong evidence — especially when the document contains the traveller's confirmed on-property dining, spa, or other services. In that case, you MUST add that named property once as a "hotel" item, even if there is no separate room confirmation. A named property paired with the itinerary or repeated references establishing it as the trip base are also strong evidence. Do not treat a generic supplier logo, a meeting point, or a passing hotel mention as accommodation, and never invent a hotel from the destination alone.
- Classify each remaining item as "food_drink" (a confirmed restaurant, bar, cafe, or dining reservation) or "activity" (a confirmed tour, sight, spa, or experience).
- GUIDES: never make a guide, tour leader or driver an item of its own, and never put a guide's contact details in notes (notes can be posted publicly). For the tour or activity they lead, put the guide's name and company in "guide" (e.g. "Minh Tran, Hanoi Food Tours") and their phone, email and where to meet in the private "booking" (e.g. "Guide: +84 90 123 4567, minh@example.com; meet in the hotel lobby 8:30"). A guide or driver for the whole trip or a whole stop goes on the first activity they lead (or, if there is none, the first activity at that stop), saying in booking that they are with you throughout. If a named guide company is the booked tour provider, the company can be the activity.
- SCHEDULED FREE TIME: time the itinerary sets aside for something, such as shopping, the beach, the spa or exploring a neighbourhood ("Afternoon: shopping in the Old Quarter"), is an "activity" on its day, named for what and where ("Shopping in the Old Quarter"), with its time if given and any specific shops or markets it names in notes. Only when the document gives it a time or a day; not a vague "free time" with nothing named.
- For food_drink, mealType is the meal the traveller or document names: a dinner reservation is "dinner" whatever its time (a 5:30pm dinner is still dinner), and "drinks" only when it is drinks, a bar or happy hour. Only when no meal is named, infer it from the time: before 11am = breakfast, 11am–3pm = lunch, 3pm–5pm = drinks or coffee, 5pm or later = dinner. Otherwise pick the best fit.
- For restaurants and activities with a clear date or day in the document, include dayIndex counting from Day 1 of the entire trip — not Day 1 of that destination. For example, if Rome is Days 1–2 and Puglia is Days 3–5, a Puglia dinner on Day 3 gets dayIndex 3, not dayIndex 1. Do not guess a day when the document does not establish one. Hotels are location-level stays: omit dayIndex for them.
- DATES AND TIMES: For every item, copy the real calendar date (date, YYYY-MM-DD) and local time (time, 24-hour HH:MM) exactly as the document states them: a dinner reservation's date and time, a tour's date and start time, a hotel's check-in date (date) and check-out date (endDate) with their times if given, a flight's departure (date, time) and arrival (endDate, endTime). Work out the year from the document when it is only implied. Never invent or estimate a date or time; omit them when the document doesn't give them.
- RATINGS: never include a rating. Only the traveller rates places, in the app. Guide or press awards (Michelin stars or keys, Forbes stars, "best of" lists) and general praise are not ratings; mention a notable award in notes instead.
- HOTELS ON DAYS: for each place to stay in a day-by-day itinerary, set dayIndex to the trip day of check-in (counting from Day 1 of the whole trip) and nights to how many nights are spent there (from the document, or from which days the itinerary spends at that stop).
- Write notes for someone deciding whether they would want to stay there, do the activity, or visit the restaurant. Keep only concise, generally useful context such as what the experience includes, a notable feature, atmosphere, location context, or a broadly relevant dress code. If there is nothing genuinely useful to say about the place itself, leave notes as an empty string — do not fill it with booking status, confirmation phrases ("confirmed dinner", "reserved", "booked"), or any logistics. Keep out of notes (notes can be posted publicly): confirmation numbers and dates, cancellation or payment terms, deposits, rates, contact details, check-in instructions, transport coordination, seating or dietary requests, and similar personal logistics. Put those in the private "booking" instead, so nothing the document says about the booking is lost: for example "Cancellation: no refund within 7 days. Deposit of \$200 paid; balance due on arrival."
- Populate startDate/endDate only from actual trip dates in the document (YYYY-MM-DD). Do not use document creation dates or invent dates. If none are given, omit them.
- Include transportation as "transport": flights, ferries, trains, buses, transfers, car rentals, taxis and rideshare. Never skip a flight: the outbound flight counts even when it departs the evening before the dates in the document's title (an overnight flight leaving Aug 12 for a trip "August 13 to 21" is still an item, dated Aug 12), and so does the flight home. Also preserve explicitly supplied advice about getting around, such as Uber availability, as transport entries. Put each transport item under the destination it serves, never a destination of its own for the city it leaves from: the flight out goes under the first stop of the trip (flying JFK to Lisbon is a Lisbon item, not a New York destination), the flight home under the last stop, and a transfer between stops under the stop it arrives at. For transport, retain useful routes, departure times, flight numbers, and booking advice in notes; put confirmation numbers, booking references, seats and room types in "booking" (kept private to the traveller), never in notes, and never include card or payment details anywhere.`

// Every place needs a location. Imports into a planned trip also say where the trip is going, so places listed
// without a city land under the right destination, and planning notes keep ideas, not just bookings.
export function extractPrompt(planning: boolean, tripDestinations: string[]) {
  // Planning notes are about a trip to come, and often give dates without a year ("Dec. 20"): without today's date
  // the AI sometimes left every date out, putting each place on no day.
  const today = new Date().toISOString().slice(0, 10)
  const year = planning ? `
Today is ${today}. A date given without a year is the next time that date comes, on or after today (for example "Dec. 20" is the coming December 20th): always give it as a full date.` : ''
  // The planner files every place under the trip's destination itself; it asks for each place's own town so
  // the place can be found on Google.
  const trip = tripDestinations.length ? `
The trip is planned to: ${tripDestinations.join('; ')}. When the document divides the trip into named stops, regions or legs (for example "Loire Valley", "Bordeaux", "Paris"), use those names as the destinations, each place under the stop it is listed in, in the order of the trip. Otherwise give each place the real town or city it is in as its destination (with its country), even when that is a nearby town rather than the trip destination. Use the trip destination itself only for places you can't place more precisely.` : ''
  return `${planning ? PLANNING : CONFIRMED_ONLY}
${EXTRACT_RULES}

LOCATIONS: Every destination needs a name and country; never leave them empty. If the document is organised into named stops or regions, those are the destinations (not the country or the trip's overall title). When the document doesn't say where a place is, use what you know about the place (or the rest of the document) to give its real city or area and country.${year}${trip}`
}

export async function fetchBlob(url: string): Promise<Response> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 2 * 60 * 1000)
  try {
    const response = await fetch(url, { signal: controller.signal })
    if (!response.ok) throw new Error(`Failed to download uploaded file: ${response.status}`)
    return response
  } catch (err) {
    if (controller.signal.aborted) throw new Error('Downloading the uploaded file timed out.')
    throw err
  } finally {
    clearTimeout(timeout)
  }
}

// One reading: the document (text, a PDF or an image) and the instructions, answered as an itinerary.
async function extract(content: Anthropic.Beta.BetaContentBlockParam[]): Promise<ExtractedItinerary> {
  // Streamed, as a long PDF's itinerary can be a long answer. If Opus declines (its safety checks can misfire on an
  // ordinary document), Opus 4.8 reads it instead.
  const response = await client.beta.messages.stream({
    model: MODEL,
    max_tokens: 64000,
    betas: ['server-side-fallback-2026-06-01'],
    fallbacks: [{ model: 'claude-opus-4-8' }],
    output_config: { effort: 'low', format: { type: 'json_schema', schema: ITINERARY_SCHEMA } },
    messages: [{ role: 'user', content }],
  }).finalMessage()
  if (response.stop_reason === 'refusal') throw new Error('Couldn’t read this document. Please try again, or paste the itinerary as notes.')
  if (response.stop_reason === 'max_tokens') throw new Error('This document is too long to read in one go. Please split it into smaller imports.')
  const text = response.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('')
  try { return JSON.parse(text) as ExtractedItinerary }
  catch { throw new Error('Could not extract itinerary.') }
}

// What a picture says, for the planner (read_photo): every word in it as written, then a line on what it shows (a
// screenshot of a message, a menu, a sign). Not an itinerary: a quick read with Sonnet.
export async function readImageText(base64: string, contentType: string) {
  const response = await client.messages.create({ model: 'claude-sonnet-5-5', max_tokens: 4000,
    messages: [{ role: 'user', content: [await imageBlock(base64, contentType) as Anthropic.ImageBlockParam, { type: 'text', text: 'Write out all the text in this image exactly as it appears (keep line breaks; skip phone status bars and keyboard keys). Then, on a last line starting "Shows:", say in one sentence what the image is.' }] }] })
  return response.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('').trim()
}

export async function extractFromText(text: string, prompt: string): Promise<ExtractedItinerary> {
  return extract([{ type: 'text', text: `${prompt}\n\n<document>\n${text}\n</document>` }])
}

// A PDF's itinerary: the file itself goes to Claude (pages as text and images, up to 32 MB a request, which base64
// makes about 24 MB of PDF); bigger ones (usually full of photos) send their text.
export async function extractFromPdfBuffer(buffer: Buffer, _filename: string, prompt: string): Promise<ExtractedItinerary> {
  if (buffer.length > 22 * 1024 * 1024) {
    const text = await pdfText(new Uint8Array(buffer))
    if (text.replace(/Page \d+:|\s/g, '').length < 200) throw new Error('This PDF is too big to read and has no text in it (it may be scanned pages). Try a smaller copy, or paste the itinerary as notes.')
    return extractFromText(text, prompt)
  }
  return extract([
    { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: buffer.toString('base64') } },
    { type: 'text', text: prompt },
  ])
}

// A screenshot or photo. Claude takes JPEG, PNG, GIF and WebP up to 5 MB; a bigger one is made a smaller JPEG,
// keeping its size where it can, so a tall screenshot's text stays readable.
// An image as the model takes it: JPEG/PNG/GIF/WebP under 5 MB (others, and bigger ones, are turned into a JPEG).
async function imageBlock(base64: string, contentType: string): Promise<Anthropic.Beta.BetaContentBlockParam> {
  let data = base64
  let mediaType = contentType
  if (!['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(contentType) || base64.length > 5 * 1024 * 1024) {
    const image = sharp(Buffer.from(base64, 'base64')).rotate()
    let smaller = await image.clone().jpeg({ quality: 85 }).toBuffer()
    if (smaller.length * 4 / 3 > 5 * 1024 * 1024) smaller = await image.clone().resize({ width: 3000, height: 3000, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer()
    data = smaller.toString('base64'); mediaType = 'image/jpeg'
  }
  return { type: 'image', source: { type: 'base64', media_type: mediaType as 'image/jpeg', data } }
}

export async function extractFromImageBase64(base64: string, contentType: string, prompt: string): Promise<ExtractedItinerary> {
  return extract([await imageBlock(base64, contentType), { type: 'text', text: prompt }])
}

// Several screenshots of one itinerary (#229): read together, in order, as one document, so days and stops that run
// across them stay together (one at a time lost that, and took minutes).
export async function extractFromImages(images: { base64: string; mediaType: string }[], prompt: string): Promise<ExtractedItinerary> {
  const blocks = await Promise.all(images.map(image => imageBlock(image.base64, image.mediaType)))
  return extract([...blocks, { type: 'text', text: `These ${images.length} images are screenshots of one itinerary or set of notes, in order. Read them together as one document.\n\n${prompt}` }])
}
