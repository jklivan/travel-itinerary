import { prisma } from '@/lib/prisma'
import { describeTime, zonedTime } from '@/lib/reminders'
import { findBookingLink } from '@/lib/bookingLink'
import { fail, isoDate, hhmm, ok, text, type PlannerTool } from '../types'

// Reminders the traveler asks for ("text me when Horn & Cantle opens reservations"), sent by lib/reminders when due.
const MAX_PENDING = 50

export const setReminder: PlannerTool = {
  name: 'set_reminder',
  description: 'Sets a reminder Postcard sends the traveler at a given moment (by text if their phone is linked, else a push notification): for when a restaurant, tour or event opens bookings, a booking deadline, a check-in, or anything else they ask to be reminded about. Give the date and time in the time zone of the place it\'s about (a restaurant\'s reservations open in its own local time), and set it a few minutes before the moment itself, so they\'re ready. Only when they asked for a reminder or said yes to your offer of one.',
  inputSchema: { type: 'object', additionalProperties: false, required: ['date', 'time', 'time_zone', 'message'], properties: {
    date: { type: 'string', description: 'YYYY-MM-DD, in time_zone.' },
    time: { type: 'string', description: 'HH:MM (24-hour), in time_zone.' },
    time_zone: { type: 'string', description: 'IANA time zone, e.g. "America/Denver".' },
    message: { type: 'string', description: 'What the reminder says, complete on its own, e.g. "Horn & Cantle (Big Sky) opens dinner reservations for Sat, Mar 13 at 10:00 am Mountain time. Book on SevenRooms or call (406) 995-2782."' },
    link: { type: 'string', description: 'Optional booking link (https), only one you know is right. Leave it out and give place instead: Postcard finds the booking page.' },
    place: { type: 'string', description: 'The restaurant, tour or venue it\'s about, when it\'s one ("Horn & Cantle"): its booking page (OpenTable, Resy, Tock, SevenRooms…) is found and sent with the reminder, so they can book in one tap.' },
    place_city: { type: 'string', description: 'The town it\'s in ("Big Sky, MT"), with place.' },
  } },
  async run(input, { userId, tripId }) {
    const date = isoDate(input.date), time = hhmm(input.time), zone = text(input.time_zone, 60), message = text(input.message, 1000)
    const at = date && time ? zonedTime(date, time, zone) : null
    if (!at) return fail('Give the date (YYYY-MM-DD), time (HH:MM) and an IANA time zone.')
    if (at.getTime() < Date.now() + 60_000) return fail('That time has already passed. Pick a later one, or tell them it\'s open now.')
    if (!message) return fail('Say what the reminder should say.')
    // The booking page (Josh, 12/16: reminders to book came without a link): the one given, else found from the place.
    let link = /^https:\/\//.test(text(input.link, 500)) ? text(input.link, 500) : ''
    const place = text(input.place, 160)
    const found = !link && place ? await findBookingLink(place, text(input.place_city, 120)) : null
    if (found) link = found.url
    const [pending, user] = await Promise.all([
      prisma.reminder.count({ where: { userId, sentAt: null } }),
      prisma.user.findUnique({ where: { id: userId }, select: { phone: true, _count: { select: { pushDevices: true } } } }),
    ])
    if (pending >= MAX_PENDING) return fail(`They already have ${pending} reminders waiting. Ask them to cancel some first.`)
    const localTime = describeTime(at, zone)
    const reminder = await prisma.reminder.create({ data: { userId, tripId: tripId ?? null, sendAt: at, localTime, message, link: link || null }, select: { id: true } })
    const how = user?.phone ? 'by text' : user?._count.pushDevices ? 'as a notification on their iPhone' : null
    return ok({ reminder_id: reminder.id, when: localTime, link: link ? (found?.via === 'Google Maps' ? `${link} (the place on Google Maps; no booking page was found on its website)` : link) : 'none (no booking page found)', how: how ?? 'nowhere yet: they have no linked phone and no iPhone notifications on. Tell them to turn on notifications in the Postcard app or link their phone in Settings (Text Postcard).' })
  },
}

export const listReminders: PlannerTool = {
  name: 'list_reminders',
  description: 'The traveler\'s reminders that haven\'t been sent yet, soonest first, with their ids.',
  inputSchema: { type: 'object', additionalProperties: false, properties: {} },
  async run(_input, { userId }) {
    const reminders = await prisma.reminder.findMany({ where: { userId, sentAt: null }, orderBy: { sendAt: 'asc' }, take: MAX_PENDING, select: { id: true, localTime: true, message: true } })
    return ok(reminders.length ? reminders.map(reminder => ({ reminder_id: reminder.id, when: reminder.localTime, message: reminder.message })) : 'No reminders waiting.')
  },
}

export const cancelReminder: PlannerTool = {
  name: 'cancel_reminder',
  description: 'Cancels one of the traveler\'s waiting reminders (id from list_reminders), when they ask.',
  inputSchema: { type: 'object', additionalProperties: false, required: ['reminder_id'], properties: { reminder_id: { type: 'string' } } },
  async run(input, { userId }) {
    const removed = await prisma.reminder.deleteMany({ where: { id: text(input.reminder_id, 40), userId, sentAt: null } })
    return removed.count ? ok('Cancelled.') : fail('No waiting reminder with that id. Use list_reminders.')
  },
}

// "What's the booking link for Sam's?": the place's booking page (lib/bookingLink), the same one a reminder gets.
export const bookingLink: PlannerTool = {
  name: 'booking_link',
  description: 'Finds the booking page for a restaurant, tour or venue: its OpenTable, Resy, Tock or SevenRooms page from its own website, else the place on Google Maps (which often has Reserve a table). Use it when they ask how or where to book, or for the link, and give them the link itself.',
  inputSchema: { type: 'object', additionalProperties: false, required: ['place'], properties: {
    place: { type: 'string', description: 'Its name ("Sam\'s").' },
    place_city: { type: 'string', description: 'The town it\'s in ("Snowmass Village, CO").' },
  } },
  async run(input) {
    const place = text(input.place, 160)
    if (!place) return fail('Say which place.')
    const found = await findBookingLink(place, text(input.place_city, 120))
    if (!found) return fail('No booking page found for that place. Suggest calling or its website.')
    return ok(found.via === 'Google Maps' ? { link: found.url, note: 'This is the place on Google Maps: no booking page was found on its website. Say so, and that Reserve a table is there when the restaurant takes online bookings.' } : { link: found.url })
  },
}

