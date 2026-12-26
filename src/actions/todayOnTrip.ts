'use server'

import { auth } from '@/auth'
import { tripsOnNow } from '@/lib/todayOnTrip'
import type { TodayTrip } from '@/lib/todayOnTrip'

// The trips the signed-in person may be on today, for today's card wherever the app opens (components/TodayOnTripPopup).
export async function todayTrips(): Promise<TodayTrip[]> {
  const userId = (await auth())?.user?.id
  if (!userId) return []
  return tripsOnNow(userId).catch(() => [])
}
