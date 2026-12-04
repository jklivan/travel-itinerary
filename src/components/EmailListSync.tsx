'use client'

import { useState } from 'react'
import { copyUsersToEmailList } from '@/actions/emailList'

// Admin: copy every account's email into Resend's "Postcard users" segment, for Broadcasts. Runs in batches until done;
// safe to run again (people already there are left as they are, unsubscribes included).
export default function EmailListSync() {
  const [running, setRunning] = useState(false)
  const [status, setStatus] = useState('')
  async function run() {
    setRunning(true); setStatus('Copying…')
    let next: string | undefined, added = 0, skipped = 0, failed = 0
    try {
      do {
        const result = await copyUsersToEmailList(next)
        if ('error' in result) { setStatus(result.error ?? 'Something went wrong.'); return }
        added += result.added; skipped += result.skipped; failed += result.failed; next = result.next ?? undefined
        setStatus(`Copying… ${added} added so far`)
      } while (next)
      setStatus(`Done: ${added} people are on the list${skipped ? `, ${skipped} test or review accounts left off` : ''}${failed ? `, ${failed} failed (run it again to retry)` : ''}.`)
    } finally { setRunning(false) }
  }
  return <section className="panel mb-6 p-5">
    <h2 className="type-label text-ink">Email list</h2>
    <p className="mt-1 text-sm text-muted">Copies everyone’s email to Resend’s “Postcard users” segment, for Broadcasts. New sign-ups are added automatically.</p>
    <button type="button" disabled={running} onClick={() => void run()} className="btn btn-outline btn-sm mt-3">Copy users to Resend</button>
    {status && <p role="status" className="mt-2 text-sm text-ink">{status}</p>}
  </section>
}
