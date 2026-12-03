import { NextRequest } from 'next/server'
import { auth } from '@/auth'
import { sendDueReminders } from '@/lib/reminders'

export const maxDuration = 300

// Every 15 minutes (vercel.json): sends the reminders that are due (lib/reminders). Vercel's scheduler signs in with
// CRON_SECRET; it only runs on the live site, so the admin can also open this in the browser (on the preview, to test).
export async function GET(req: NextRequest) {
  const cron = !!process.env.CRON_SECRET && req.headers.get('authorization') === `Bearer ${process.env.CRON_SECRET}`
  if (!cron) {
    const session = await auth()
    if (!process.env.ADMIN_EMAIL || session?.user?.email !== process.env.ADMIN_EMAIL) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }
  // Links go to the live site's own address (the scheduler calls the deployment's vercel.app one).
  const origin = process.env.VERCEL_ENV === 'production' ? 'https://postcardtravel.app' : req.nextUrl.origin
  const report = await sendDueReminders(origin)
  console.log('[reminders]', JSON.stringify(report))
  return Response.json(report)
}
