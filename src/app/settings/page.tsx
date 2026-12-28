import { auth } from '@/auth'
import { redirect } from 'next/navigation'
import { NotificationPreferences } from '@/components/NativeNotifications'
import Link from 'next/link'
import { prisma } from '@/lib/prisma'
import DeleteAccount from '@/components/DeleteAccount'
import SignOutButton from '@/components/SignOutButton'
import BlockButton from '@/components/BlockButton'
import UserAvatar from '@/components/UserAvatar'
import DisconnectAssistant from '@/components/DisconnectAssistant'
import ForgetLearned from '@/components/ForgetLearned'
import AddTravelNote from '@/components/AddTravelNote'
import { healthFrom, learnedFrom, memoryOn } from '@/lib/travelerMemory'
import MemorySwitch from '@/components/MemorySwitch'
import TripTextsSwitch from '@/components/TripTextsSwitch'
import { ChevronRight, Mail, Sparkles } from 'lucide-react'
import { inboxAddress } from '@/lib/inbox'
import TextPostcard from '@/components/TextPostcard'
import { AppsFlyerTestId } from '@/components/AppsFlyerSetup'
import { POSTCARD_NUMBER, displayPhone, textingAllowed } from '@/lib/sendblue'

export default async function SettingsPage() {
  const session = await auth()
  if (!session?.user?.id) redirect('/login')
  // AI assistants connected to this account (their keys still work): Muse, ChatGPT, Claude…
  const connected = await prisma.oAuthClient.findMany({ where: { tokens: { some: { userId: session.user.id, kind: 'refresh', revokedAt: null, expiresAt: { gt: new Date() } } } }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true } })
  const me = await prisma.user.findUnique({ where: { id: session.user.id }, select: { email: true, inboxToken: true, inboxSenders: true, bestVacation: true, phone: true, phoneVerifiedAt: true, tripTexts: true } })
  // What the AI planner has picked up about them in chats (lib/travelerMemory).
  const learned = learnedFrom(me?.bestVacation), health = healthFrom(me?.bestVacation), remembering = memoryOn(me?.bestVacation)
  const blocked = await prisma.block.findMany({ where: { blockerId: session.user.id }, orderBy: { createdAt: 'desc' }, select: { blocked: { select: { id: true, name: true, image: true } } } })

  return (
    <div className="max-w-2xl mx-auto px-4 py-6">
      <h1 className="type-display mb-6">Settings</h1>
      <NotificationPreferences />

      <section className="panel p-5">
        <div>
          <h2 className="type-label text-ink">Public profiles</h2>
          <p className="text-sm text-brown mt-0.5">
            Profiles and published itineraries are public for now. You can still follow friends to see their trips together.
          </p>
        </div>
      </section>
      {/* Bringing trips in: connecting an AI assistant, and your Postcard email address. */}
      <div className="mt-6 space-y-3">
        <Link href="/settings/assistant" className="panel group flex min-h-20 items-center gap-4 p-4 hover:bg-paper">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-link/10 text-link"><Sparkles size={22} /></span>
          <span className="min-w-0 flex-1"><span className="block font-[family-name:var(--font-playfair)] text-title">Connect an AI assistant</span><span className="mt-0.5 block text-sm text-muted">Muse, ChatGPT or Claude</span></span><ChevronRight size={18} className="text-link" />
        </Link>
        <Link href="/settings/email" className="panel group flex min-h-20 items-center gap-4 p-4 hover:bg-paper">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-link/10 text-link"><Mail size={22} /></span>
          <span className="min-w-0 flex-1"><span className="block font-[family-name:var(--font-playfair)] text-title">Email trips to Postcard</span><span className="mt-0.5 block truncate text-sm text-muted">{me?.inboxToken ? inboxAddress(me.inboxToken) : 'Get your own address for confirmations'}</span></span><ChevronRight size={18} className="text-link" />
        </Link>
      </div>
      {!!me?.email && me.email.toLowerCase() === (process.env.ADMIN_EMAIL ?? '').toLowerCase() && <AppsFlyerTestId />}
      {(me?.phone || textingAllowed(me?.email)) && <TextPostcard number={POSTCARD_NUMBER} numberLabel={displayPhone(POSTCARD_NUMBER)} phone={me?.phone ? displayPhone(me.phone) : null} admin={!!me?.email && me.email.toLowerCase() === (process.env.ADMIN_EMAIL ?? '').toLowerCase()} />}
      <section className="panel mt-6 p-5" aria-labelledby="trip-texts-heading">
        <h2 id="trip-texts-heading" className="type-label text-ink">Trip updates</h2>
        <p className="mt-0.5 text-sm text-brown">During a trip, Postcard sends your plan each morning, what’s still to come each afternoon (with dinner ideas from friends when none is planned), and a heads-up if a place on it closes. As a notification on your phone if you have the Postcard app, and {me?.phone && me.phoneVerifiedAt ? 'by text to your linked phone' : 'by email'}.</p>
        {!(me?.phone && me.phoneVerifiedAt) && textingAllowed(me?.email) && <a href="#text-postcard" className="mt-2 inline-block text-sm font-semibold text-link underline underline-offset-2">Get them by text instead: link your phone</a>}
        <div className="mt-3 flex items-center justify-between gap-3"><span className="text-sm text-ink">Send me trip updates</span><TripTextsSwitch on={me?.tripTexts ?? true} /></div>
      </section>
      <section className="panel mt-6 p-5" aria-labelledby="learned-heading">
        <h2 id="learned-heading" className="type-label text-ink">What Postcard knows about you</h2>
        <p className="mt-0.5 text-sm text-brown">Things you’ve told the AI planner about how you travel. It uses them in every chat, so you don’t have to say them again. Health details, like an allergy, are only kept when you ask it to and tap Save (<Link href="/privacy/health-data" className="underline">how we handle health information</Link>).</p>
        <div className="mt-3 flex items-center justify-between gap-3"><span className="text-sm text-ink">Let the planner remember things about me</span><MemorySwitch on={remembering} /></div>
        {!remembering ? <p className="mt-3 text-sm text-muted">Remembering is off: nothing is kept between chats.</p>
        : learned.length || health.length ? <ul className="mt-3 divide-y divide-line-soft">{learned.map(item => <li key={item} className="flex items-center justify-between gap-3 py-1.5">
          <span className="min-w-0 break-words text-sm">{item}</span>
          <ForgetLearned item={item} />
        </li>)}
          {/* Health details, kept with their consent (when is shown). */}
          {health.map(item => <li key={item.text} className="flex items-center justify-between gap-3 py-1.5">
            <span className="min-w-0 break-words text-sm">{item.text}<span className="block text-xs text-muted">Health detail · saved with your OK on {new Date(item.consentedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span></span>
            <ForgetLearned item={item.text} />
          </li>)}</ul>
        : <p className="panel-dashed mt-3 p-3 text-sm text-muted">Nothing yet. Tell the planner things like “we’re vegetarian” or “the kids don’t like museums”, or add them below, and they’ll show up here.</p>}
        {remembering && <AddTravelNote />}
      </section>
      {connected.length > 0 && <section className="panel mt-6 p-5" aria-labelledby="assistants-heading">
        <h2 id="assistants-heading" className="type-label text-ink">Connected assistants</h2>
        <p className="mt-0.5 text-sm text-brown">These can see your trips and add private plans.</p>
        <ul className="mt-3 divide-y divide-line-soft">{connected.map(client => <li key={client.id} className="flex items-center justify-between gap-3 py-2.5">
          <span className="truncate text-sm">{client.name}</span>
          <DisconnectAssistant clientId={client.id} name={client.name} />
        </li>)}</ul>
      </section>}
      <div className="mt-6"><SignOutButton /></div>
      {/* People you've blocked, with Unblock. */}
      {blocked.length > 0 && <section className="panel mt-6 p-5" aria-labelledby="blocked-heading">
        <h2 id="blocked-heading" className="type-label text-ink">Blocked accounts</h2>
        <ul className="mt-3 divide-y divide-line-soft">{blocked.map(({ blocked: person }) => <li key={person.id} className="flex items-center justify-between gap-3 py-2.5">
          <Link href={`/user/${person.id}`} className="flex min-w-0 items-center gap-2"><UserAvatar name={person.name} image={person.image} size={32} /><span className="truncate text-sm">{person.name}</span></Link>
          <BlockButton userId={person.id} name={person.name} initialBlocked />
        </li>)}</ul>
      </section>}
      <p className="mt-8 text-xs text-muted"><Link href="/support" className="underline">Help</Link> · <Link href="/terms" className="underline">Terms of use</Link> · <Link href="/privacy/health-data" className="underline">Consumer Health Data Privacy Policy</Link> · <Link href="/privacy" className="underline">Privacy</Link></p>
      {/* Kept small and last, away from Sign out, so no one deletes their account by mistake. */}
      <DeleteAccount />
    </div>
  )
}
