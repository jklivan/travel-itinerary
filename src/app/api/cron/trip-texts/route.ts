import { NextRequest } from 'next/server'
import { auth } from '@/auth'
import { sendTripTexts, previewTripText, tripsAroundNow, sentLately } from '@/lib/tripTexts'
import { isDate } from '@/lib/placeDates'
import { checkClosedPlaces, previewClosedPlaces } from '@/lib/closedPlaces'

export const maxDuration = 300

// Every 15 minutes (vercel.json): trip texts that are due (lib/tripTexts). Vercel's scheduler signs in with CRON_SECRET.
// The admin can open it too: with ?trip=<id>&date=YYYY-MM-DD&kind=morning|gap it only shows what that trip's text
// would say that day, sending nothing; with ?trips=1 it lists the trips around now and who'd get updates; with
// ?closed=<trip id> it shows which of that trip's places Google says are closed (lib/closedPlaces), sending nothing; with
// ?sent=7 who was sent trip updates in the last 7 days.
export async function GET(req: NextRequest) {
  const cron = !!process.env.CRON_SECRET && req.headers.get('authorization') === `Bearer ${process.env.CRON_SECRET}`
  if (!cron) {
    const session = await auth()
    if (!process.env.ADMIN_EMAIL || session?.user?.email !== process.env.ADMIN_EMAIL) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const origin = process.env.VERCEL_ENV === 'production' ? 'https://postcardtravel.app' : req.nextUrl.origin
  const trip = req.nextUrl.searchParams.get('trip'), date = req.nextUrl.searchParams.get('date'), kind = req.nextUrl.searchParams.get('kind')
  if (!cron && req.nextUrl.searchParams.get('trips') === '1') return Response.json(await tripsAroundNow())
  const sent = Number(req.nextUrl.searchParams.get('sent'))
  if (!cron && sent > 0) return Response.json(await sentLately(Math.min(sent, 60)))
  const closedTrip = req.nextUrl.searchParams.get('closed')
  if (!cron && closedTrip) return Response.json({ preview: await previewClosedPlaces(closedTrip, origin) ?? 'No such trip.' })
  if (trip) {
    if (!isDate(date) || (kind !== 'morning' && kind !== 'gap')) return Response.json({ error: 'Give date=YYYY-MM-DD and kind=morning or gap.' }, { status: 400 })
    return Response.json({ preview: await previewTripText(trip, kind, date, origin) ?? 'Nothing to send that day.' })
  }
  // Only the live site sends (a preview shares its database, and would text people too).
  if (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== 'production') return Response.json({ error: 'Trip texts are only sent from the live site.' })
  const report = await sendTripTexts(origin)
  console.log('[trip-texts]', JSON.stringify(report))
  // Then whether the places on trips coming up are still open (once a day each).
  const closed = await checkClosedPlaces(origin).catch(error => { console.log('[closed-places] failed', error instanceof Error ? error.message : error); return null })
  if (closed?.checked) console.log('[closed-places]', JSON.stringify(closed))
  return Response.json({ ...report, closed })
}
