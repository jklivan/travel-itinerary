import Link from 'next/link'
import { MessageCircle } from 'lucide-react'

// Plan with Postcard, at the top: the same planner works by text (lib/textPostcard). Linked: Postcard's number, to tap
// and text. Not linked yet: a link to Settings → Text Postcard. Left out when texting isn't open to them.
export type Texting = { linked: boolean; number: string; label: string }

export default function TextingNote({ texting, className = '' }: { texting: Texting; className?: string }) {
  return <p className={`panel-hint flex items-center gap-2 px-3 py-2 text-sm text-ink ${className}`}>
    <MessageCircle size={16} className="shrink-0 text-link" />
    {texting.linked
      ? <span>You can also text with us at <a href={`sms:${texting.number}`} className="whitespace-nowrap font-semibold text-link">{texting.label}</a></span>
      : <span>You can also plan by text. <Link href="/settings#text-postcard" className="whitespace-nowrap font-semibold text-link">Set it up →</Link></span>}
  </p>
}
