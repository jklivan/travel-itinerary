'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { answerTag } from '@/actions/tripMembers'

// Tagged on someone's trip (#212): Add to my trips (opens your own copy) or Not now.
export default function AnswerTag({ tripId }: { tripId: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState<'add' | 'no' | null>(null)
  const [error, setError] = useState('')
  async function answer(add: boolean) {
    setBusy(add ? 'add' : 'no'); setError('')
    try {
      const result = await answerTag(tripId, add)
      if (result.error) { setError(result.error); return }
      router.push(add && result.tripId ? `/plan/${result.tripId}` : '/trips')
    } catch { setError('Something went wrong. Please try again.') }
    finally { setBusy(null) }
  }
  return <div className="mt-5">
    <div className="flex justify-center gap-2">
      <button type="button" disabled={!!busy} onClick={() => void answer(true)} className="btn btn-primary">{busy === 'add' ? 'Adding…' : 'Add to my trips'}</button>
      <button type="button" disabled={!!busy} onClick={() => void answer(false)} className="btn btn-outline">Not now</button>
    </div>
    {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
  </div>
}
