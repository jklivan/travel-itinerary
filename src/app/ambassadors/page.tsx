import type { Metadata } from 'next'
import Link from 'next/link'
import { Map, Gift, Sparkles, Plane, BookOpen, Briefcase, Check } from 'lucide-react'
import { SUPPORT_EMAIL } from '@/lib/support'

export const metadata: Metadata = {
  title: 'Postcard Abroad Ambassadors',
  description: 'Your semester abroad. Worth sharing. Become a founding Postcard Abroad Ambassador: applications for Spring 2027 are open.',
}

// The study-abroad ambassador program's application page (#287, Jen's copy, 12/16; matched to her email to schools, 12/17), for anyone, signed in or not.
// No portal yet: Apply goes to Jen's Google Form.
const APPLY_URL = 'https://docs.google.com/forms/d/e/1FAIpQLSf32zX9DjHVzJOxB78Eb6uXpA_g_fDFy4C0_NmIsIsEqvZ1Dg/viewform'

const perks: { icon: typeof Map; title: string; text: string }[] = [
  { icon: Briefcase, title: 'Real startup experience', text: 'Hands-on marketing, community building and product development: work you can talk about in interviews.' },
  { icon: Sparkles, title: 'Work directly with the founder', text: 'A direct line to the people building Postcard. Your feedback shapes what we make next.' },
  { icon: Map, title: 'Document your semester', text: 'Turn your weekend trips into guides you keep, and that other students can follow.' },
  { icon: Gift, title: 'Earn rewards', text: 'Get rewarded for the guides you post and the friends you bring to Postcard.' },
  { icon: Plane, title: 'Early access', text: 'Try new features before anyone else.' },
]

const asks = [
  'Use Postcard to plan and document your trips',
  'Post two itineraries a month',
  'Write a guide to the city you’re studying in',
  'Introduce Postcard to the students around you',
  'Share your trips on Instagram or TikTok',
  'Tell us what works and what doesn’t',
]

// How ambassadors are chosen (Jen's email to study-abroad offices, 12/17: "a small group of entrepreneurial,
// travel-loving students").
const lookingFor = [
  'You’re studying abroad in spring 2027',
  'You love to travel, and you’re the one who plans the trip',
  'You’re entrepreneurial: curious about startups, marketing or product',
  'You like sharing what you find, with friends or online (no minimum follower count)',
]
const steps = [
  { title: 'Apply', text: 'A short form about you, where you’re studying and how you travel. It takes a few minutes.' },
  { title: 'Meet the founder', text: 'If it looks like a fit, a quick video call to get to know you.' },
  { title: 'Get started', text: 'We pick a small founding group across different cities and get you set up before you go.' },
]

export default function AmbassadorsPage() {
  return <article className="mx-auto max-w-2xl px-4 py-8 text-ink">
    <p className="type-label">Spring 2027 applications open</p>
    <h1 className="type-display mt-2">Your semester abroad. Worth sharing.</h1>
    <p className="mt-4 type-body">Become a founding Postcard Abroad Ambassador. We’re looking for a small group of entrepreneurial, travel-loving students studying abroad this spring to document their travels, create destination guides, bring Postcard to their friends, and help shape the product.</p>
    <p className="mt-3 type-body text-ink-soft">Postcard is a social travel app for planning trips, saving your favourite places and sharing recommendations with friends.</p>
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

    <section className="mt-10">
      <h2 className="type-title mb-3">Who we’re looking for</h2>
      <ul className="type-body space-y-2">{lookingFor.map(item => <li key={item} className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0 text-link" aria-hidden />{item}</li>)}</ul>
    </section>

    <section className="mt-10">
      <h2 className="type-title mb-3">How we pick</h2>
      <ol className="space-y-3">{steps.map((step, index) => <li key={step.title} className="panel flex gap-3 p-4">
        <span className="type-card shrink-0 text-link">{index + 1}</span>
        <div><p className="font-semibold">{step.title}</p><p className="type-body text-ink-soft">{step.text}</p></div>
      </li>)}</ol>
      <p className="type-meta mt-3">We review applications as they come in, so apply before you leave in January.</p>
    </section>

    <section className="mt-10 text-center">
      <h2 className="type-title">Studying abroad this spring?</h2>
      <p className="type-body mt-2 text-ink-soft">Applications take a few minutes. Spots are limited.</p>
      <a href={APPLY_URL} target="_blank" rel="noopener noreferrer" className="btn btn-primary mt-4">Apply to be an ambassador</a>
    </section>

    <footer className="mt-12 border-t border-line-soft pt-4 text-sm text-muted">
      <Link href="/about" className="underline">About Postcard</Link> · <Link href="/privacy" className="underline">Privacy Policy</Link> · <a href={`mailto:${SUPPORT_EMAIL}`} className="underline">{SUPPORT_EMAIL}</a>
    </footer>
  </article>
}
