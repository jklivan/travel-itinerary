'use server'

import { randomInt } from 'node:crypto'
import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'
import { revalidatePath } from 'next/cache'

// Settings → Text Postcard: a short code to text to Postcard's number, which links the phone it's sent from (lib/textPostcard),
// and unlinking it again.
export async function startPhoneLink() {
  const userId = (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = String(randomInt(100000, 1000000))
    const taken = await prisma.user.findFirst({ where: { phoneLinkCode: code }, select: { id: true } })
    if (taken) continue
    await prisma.user.update({ where: { id: userId }, data: { phoneLinkCode: code, phoneLinkCodeExpires: new Date(Date.now() + 30 * 60_000) } })
    return { code }
  }
  return { error: 'Please try again.' }
}

export async function unlinkPhone() {
  const userId = (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  await prisma.user.update({ where: { id: userId }, data: { phone: null, phoneVerifiedAt: null, phoneLinkCode: null, phoneLinkCodeExpires: null } })
  revalidatePath('/settings')
  return {}
}

// Whether the number is linked yet (the Settings box checks while it waits for the text).
export async function linkedPhone() {
  const userId = (await auth())?.user?.id
  if (!userId) return null
  return (await prisma.user.findUnique({ where: { id: userId }, select: { phone: true } }))?.phone ?? null
}
