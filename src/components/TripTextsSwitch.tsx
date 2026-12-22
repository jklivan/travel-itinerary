'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { switchTripTexts } from '@/actions/tripTexts'

// Settings → Trip texts: whether Postcard texts them during a trip (lib/tripTexts).
export default function TripTextsSwitch({ on }: { on: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  return <button type="button" aria-pressed={on} disabled={busy} onClick={async () => {
    setBusy(true)
    try { const result = await switchTripTexts(!on); if (!result.error) router.refresh() } finally { setBusy(false) }
  }} className="chip shrink-0">{busy ? 'Saving…' : on ? 'On' : 'Off'}</button>
}
