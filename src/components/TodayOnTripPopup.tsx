'use client'

import { useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { todayTrips } from '@/actions/todayOnTrip'
import { SEEN_DAY, TodayCard, markSeen, pickToday, seenKey, type Today } from '@/components/TodayOnTrip'

// Today's card pops up the first time the app is opened each day on a trip, whatever page it opens on (Jen, 12/26: it
// only showed if she went to the feed, and the app often reopens on My Trips). Also when the app comes back from the
// background, as reopening it on a phone usually does. The feed has its own (with the line that stays at its top), so
// this leaves the feed's first load to it, and the trip's own page, which already opens on today.
const HIDDEN = /^\/(welcome|login|signup|register|join|settings|reset-password|onboarding|forgot-password|oauth|admin)(\/|$)/

export default function TodayOnTripPopup() {
  const { status } = useSession()
  const [today, setToday] = useState<Today | null>(null)
  useEffect(() => {
    if (status !== 'authenticated') return
    let live = true
    let first = true
    const check = () => {
      if (document.visibilityState !== 'visible') return
      const path = window.location.pathname
      const onFeedLoad = first && path === '/'
      first = false
      if (onFeedLoad || HIDDEN.test(path) || localStorage.getItem(SEEN_DAY) === new Date().toLocaleDateString('en-CA')) return
      void todayTrips().then(trips => {
        const found = live ? pickToday(trips) : null
        if (!found || localStorage.getItem(seenKey(found)) === '1') return
        // Already looking at that trip (it opens on today).
        if (window.location.pathname === found.trip.href) return
        markSeen(found)
        setToday(found)
      }).catch(() => {})
    }
    check()
    document.addEventListener('visibilitychange', check)
    return () => { live = false; document.removeEventListener('visibilitychange', check) }
  }, [status])
  return today ? <TodayCard today={today} onClose={() => setToday(null)} /> : null
}
