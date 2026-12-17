import type { Metadata } from 'next'
import Link from 'next/link'
import { Map, Users, Gift, Sparkles, Plane, BookOpen } from 'lucide-react'
import { SUPPORT_EMAIL } from '@/lib/support'

export const metadata: Metadata = {
  title: 'Postcard Abroad Ambassadors',
  description: 'Your semester abroad. Worth sharing. Become a founding Postcard Abroad Ambassador: applications for Spring 2027 are open.',
}

// The study-abroad ambassador program's application page (#287, Jen's copy, 12/16), for anyone, signed in or not.
// No portal yet: Apply goes to Jen's Google Form.
const APPLY_URL = 'https://docs.google.com/forms/d/e/1FAIpQLSf32zX9DjHVzJOxB78Eb6uXpA_g_fDFy4C0_NmIsIsEqvZ1Dg/viewform'

const perks: { icon: typeof Map; title: string; text: string }[] = [
  { icon: Map, title: 'Turn your adventures into guides', text: 'Plan your weekend trips in Postcard and share them as guides other students can follow.' },
  { icon: Users, title: 'Help your friends plan', text: 'Be the person everyone asks where to go, and send them your trips.' },
  { icon: Gift, title: 'Earn rewards', text: 'Get rewarded for the guides you post and the friends you bring to Postcard.' },
  { icon: Sparkles, title: 'Work with the founder', text: 'Shape what Postcard becomes, with a direct line to the people building it.' },
  { icon: Plane, title: 'Early access', text: 'Try new features before anyone else.' },
]

const asks = [
  'Plan your weekend trips in Postcard',
  'Post two itineraries a month',
  'Write a guide to your city',
  'Bring your friends along',
  'Share your trips on Instagram or TikTok',
  'Tell us what works and what doesn’t',
]

export default function AmbassadorsPage() {
  return <article className="mx-auto max-w-2xl px-4 py-8 text-ink">
    <p className="type-label">Spring 2027 applications open</p>
    <h1 className="type-display mt-2">Your semester abroad. Worth sharing.</h1>
    <p className="mt-4 type-body">Become a founding Postcard Abroad Ambassador. You’re already traveling every weekend with your friends: Postcard turns those trips into guides worth sharing.</p>
    <div className="mt-6 flex flex-wrap items-center gap-3">
      <a href={APPLY_URL} target="_blank" rel="noopener noreferrer" className="btn btn-primary">Apply now</a>
      <span className="type-meta">No minimum follower count.</span>
    </div>

    <section className="mt-10">
      <h2 className="type-title mb-3">Why join</h2>
      <ul className="space-y-3">{perks.map(({ icon: Icon, title, text }) => <li key={title} className="panel flex gap-3 p-4">
        <Icon size={18} className="mt-0.5 shrink-0 text-link" aria-hidden />
        <div><p className="font-semibold">{title}</p><p className="type-body text-ink-soft">{text}</p></div>
      </li>)}</ul>
    </section>

    <section className="mt-10">
      <h2 className="type-title mb-3">What ambassadors do</h2>
      <div className="panel-hint p-4">
        <ul className="type-body list-disc space-y-1.5 pl-5">{asks.map(ask => <li key={ask}>{ask}</li>)}</ul>
        <p className="type-meta mt-3 flex items-center gap-1.5"><BookOpen size={14} aria-hidden /> A small founding group, January to May 2027.</p>
      </div>
    </section>

    <section className="mt-10 text-center">
      <h2 className="type-title">Studying abroad this spring?</h2>
      <p className="type-body mt-2 text-ink-soft">Applications take a few minutes.</p>
      <a href={APPLY_URL} target="_blank" rel="noopener noreferrer" className="btn btn-primary mt-4">Apply to be an ambassador</a>
    </section>

    <footer className="mt-12 border-t border-line-soft pt-4 text-sm text-muted">
      <Link href="/about" className="underline">About Postcard</Link> · <Link href="/privacy" className="underline">Privacy Policy</Link> · <a href={`mailto:${SUPPORT_EMAIL}`} className="underline">{SUPPORT_EMAIL}</a>
    </footer>
  </article>
}
