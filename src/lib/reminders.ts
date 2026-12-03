import { prisma } from '@/lib/prisma'
import { pushConfigured, sendToDevices } from '@/lib/push'
import { sendText } from '@/lib/sendblue'

// Reminders the AI planner sets (lib/planner/tools/reminders): sent when due by the cron (api/cron/reminders), by text
// when the person has linked their phone (Text Postcard), otherwise as a push notification to their iPhone.

// A local date and time in a time zone ("2027-02-09", "09:00", "America/Denver") as the moment it happens, or null.
export function zonedTime(date: string, time: string, timeZone: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null
  try { new Intl.DateTimeFormat('en-US', { timeZone }) } catch { return null }
  const [y, mo, d] = date.split('-').map(Number), [h, mi] = time.split(':').map(Number)
  const wanted = Date.UTC(y, mo - 1, d, h, mi)
  // The zone's offset at that moment, found by reading the guess back in the zone (twice, for daylight-saving edges).
  const offsetAt = (at: number) => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(new Date(at)).map(part => [part.type, part.value]))
    return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute) - at
  }
  let at = wanted - offsetAt(wanted)
  at = wanted - offsetAt(at)
  return Number.isNaN(at) ? null : new Date(at)
}

// "Tue, Feb 9, 2027, 9:00 AM MST": how a reminder's time reads back to the person.
export const describeTime = (at: Date, timeZone: string) => new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(at)

// Sends every reminder that's due. Each is marked sent first, so two runs at once can't send it twice.
export async function sendDueReminders(origin: string) {
  const due = await prisma.reminder.findMany({ where: { sentAt: null, sendAt: { lte: new Date() } }, orderBy: { sendAt: 'asc' }, take: 100,
    select: { id: true, message: true, link: true, tripId: true, user: { select: { id: true, phone: true } } } })
  let texted = 0, pushed = 0, missed = 0
  for (const reminder of due) {
    const claimed = await prisma.reminder.updateMany({ where: { id: reminder.id, sentAt: null }, data: { sentAt: new Date() } })
    if (!claimed.count) continue
    const link = reminder.link || (reminder.tripId ? `${origin}/plan/${reminder.tripId}` : '')
    if (reminder.user.phone && await sendText(reminder.user.phone, `Reminder: ${reminder.message}${link ? `\n\n${link}` : ''}`)) { texted++; continue }
    const devices = pushConfigured() ? await prisma.pushDevice.findMany({ where: { userId: reminder.user.id } }) : []
    if (devices.length) {
      const url = reminder.tripId ? `/plan/${reminder.tripId}` : '/testplan'
      await sendToDevices(devices, JSON.stringify({ aps: { alert: { title: 'Postcard reminder', body: reminder.message.slice(0, 300) }, sound: 'default' }, url }), reminder.id)
      pushed++
    } else missed++
  }
  return { due: due.length, texted, pushed, missed }
}
