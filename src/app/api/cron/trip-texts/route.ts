import { NextRequest } from 'next/server'
import { auth } from '@/auth'
import { sendTripTexts, previewTripText, tripsAroundNow } from '@/lib/tripTexts'
import { isDate } from '@/lib/placeDates'

export const maxDuration = 300

// Every 15 minutes (vercel.json): trip texts that are due (lib/tripTexts). Vercel's scheduler signs in with CRON_SECRET.
// The admin can open it too: with ?trip=<id>&date=YYYY-MM-DD&kind=morning|gap it only shows what that trip's text
// would say that day, sending nothing; with ?trips=1 it lists the trips around now and who'd get updates.
export async function GET(req: NextRequest) {
  const cron = !!process.env.CRON_SECRET && req.headers.get('authorization') === `Bearer ${process.env.CRON_SECRET}`
  if (!cron) {
    const session = await auth()
    if (!process.env.ADMIN_EMAIL || session?.user?.email !== process.env.ADMIN_EMAIL) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const origin = process.env.VERCEL_ENV === 'production' ? 'https://postcardtravel.app' : req.nextUrl.origin
  const trip = req.nextUrl.searchParams.get('trip'), date = req.nextUrl.searchParams.get('date'), kind = req.nextUrl.searchParams.get('kind')
  if (!cron && req.nextUrl.searchParams.get('trips') === '1') return Response.json(await tripsAroundNow())
  if (trip) {
    if (!isDate(date) || (kind !== 'morning' && kind !== 'gap')) return Response.json({ error: 'Give date=YYYY-MM-DD and kind=morning or gap.' }, { status: 400 })
    return Response.json({ preview: await previewTripText(trip, kind, date, origin) ?? 'Nothing to send that day.' })
  }
  // Only the live site sends (a preview shares its database, and would text people too).
  if (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== 'production') return Response.json({ error: 'Trip texts are only sent from the live site.' })
  const report = await sendTripTexts(origin)
  console.log('[trip-texts]', JSON.stringify(report))
  return Response.json(report)
}
