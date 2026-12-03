import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'
import { saveTripId } from '@/lib/saveTripReturn'
import { POSTCARD_NUMBER, displayPhone, textingAllowed } from '@/lib/sendblue'
import WelcomeText from './WelcomeText'

export const metadata = { title: 'Text Postcard — Postcard' }

// Sign-up, after following people: an optional step to link their phone for Text Postcard (lib/textPostcard), then on
// to the questions about how they like to travel. Skipped for anyone texting isn't open to yet, or already linked.
export default async function WelcomeTextPage({ searchParams }: { searchParams: Promise<{ saveTrip?: string }> }) {
  const userId = (await auth())?.user?.id
  if (!userId) redirect('/login?callbackUrl=%2Fwelcome%2Ftext')
  const tripId = saveTripId((await searchParams).saveTrip ?? null)
  const next = `/welcome/trip${tripId ? `?saveTrip=${encodeURIComponent(tripId)}` : ''}`
  const me = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, phone: true } })
  if (!me || me.phone || !textingAllowed(me.email)) redirect(next)
  return <WelcomeText next={next} number={POSTCARD_NUMBER} numberLabel={displayPhone(POSTCARD_NUMBER)} />
}
