'use server'

import { revalidatePath } from 'next/cache'
import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'

// Settings → Trip texts: on or off (lib/tripTexts).
export async function switchTripTexts(on: boolean) {
  const userId = (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  try { await prisma.user.update({ where: { id: userId }, data: { tripTexts: on === true } }) } catch { return { error: 'Could not save. Please try again.' } }
  revalidatePath('/settings')
  return {}
}
