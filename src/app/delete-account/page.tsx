import type { Metadata } from 'next'
import Link from 'next/link'
import { SUPPORT_EMAIL } from '@/lib/support'

export const metadata: Metadata = { title: 'Delete your account — Postcard Travel' }

// How to delete a Postcard Travel account and what happens to its data: the page Google Play's listing links to
// ("Delete account URL"), open to anyone signed out. Keep it in step with the privacy policy's "Keeping and deleting".
export default function DeleteAccountPage() {
  return <article className="mx-auto max-w-2xl px-4 py-8 text-ink">
    <h1 className="type-display">Delete your Postcard Travel account</h1>
    <p className="mt-5 text-base leading-relaxed">You can delete your Postcard Travel account and everything in it at any time, from the app or the website.</p>

    <section className="mt-7 text-base leading-relaxed">
      <h2 className="type-title mb-2">How to delete it</h2>
      <ol className="list-decimal space-y-1 pl-5">
        <li>Sign in to Postcard Travel in the app or at <Link href="/login" className="underline">postcardtravel.app</Link>.</li>
        <li>Tap the person icon at the top right to open your profile, then the gear icon (<strong>Settings</strong>).</li>
        <li>Scroll to the bottom and tap <strong>Delete account</strong>.</li>
        <li>Type <strong>DELETE</strong> to confirm. Your account is deleted straight away.</li>
      </ol>
      <p className="mt-3">Can’t sign in? Email <a href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('Delete my account')}`} className="underline">{SUPPORT_EMAIL}</a> from the email address on your account, and we’ll delete it within 7 days and confirm by email.</p>
    </section>

    <section className="mt-7 text-base leading-relaxed">
      <h2 className="type-title mb-2">Delete just some of your data</h2>
      <p>You don’t have to delete your account to remove things. Signed in, you can:</p>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        <li>Delete a trip (posted or private) with <strong>Delete trip</strong> at the end of it, or a single place with <strong>Delete</strong> under it.</li>
        <li>Remove a photo from a place or trip.</li>
        <li>Delete your comments and stories.</li>
        <li>Remove anything the AI planner remembers about how you travel, in <strong>Settings</strong>.</li>
      </ul>
      <p className="mt-3">These are deleted right away. For anything else, email <a href={`mailto:${SUPPORT_EMAIL}`} className="underline">{SUPPORT_EMAIL}</a> and we’ll delete it within 7 days.</p>
    </section>

    <section className="mt-7 text-base leading-relaxed">
      <h2 className="type-title mb-2">What’s deleted with your account</h2>
      <p>Everything in your account, right away: your profile, trips and plans (posted and private), places, ratings, notes and photos, comments, messages, stories, saved trips and folders, who you follow, and your AI planning chats and what the planner remembered about how you travel.</p>
    </section>

    <section className="mt-7 text-base leading-relaxed">
      <h2 className="type-title mb-2">What’s kept, and for how long</h2>
      <ul className="list-disc space-y-1 pl-5">
        <li>Copies of photos kept to load pages faster clear within a day.</li>
        <li>Our hosting providers’ backups roll over on their own within 30 days; deleted accounts are never restored from them.</li>
        <li>Nothing else is kept. Trips other people copied into their own plans stay theirs.</li>
      </ul>
      <p className="mt-3">More in our <Link href="/privacy" className="underline">Privacy Policy</Link>.</p>
    </section>
  </article>
}
