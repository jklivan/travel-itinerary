'use server'

import { randomInt } from 'node:crypto'
import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'
import { revalidatePath } from 'next/cache'
import { headers } from 'next/headers'
import { POSTCARD_NUMBER, displayPhone, registerWebhook, textingAllowed } from '@/lib/sendblue'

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

// The Text Postcard pop-up (components/TextPostcardPrompt): Postcard's number when they could link a phone and haven't
// (texting is open to them); null otherwise. preview: the admin sees it anyway (?tip=text), to check how it looks.
export async function textPromptInfo(preview = false) {
  const userId = (await auth())?.user?.id
  if (!userId) return null
  const me = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, phone: true } })
  if (!me) return null
  const admin = preview === true && me.email.toLowerCase() === (process.env.ADMIN_EMAIL ?? '').toLowerCase()
  if (!admin && (me.phone || !textingAllowed(me.email))) return null
  return { number: POSTCARD_NUMBER, label: displayPhone(POSTCARD_NUMBER) }
}

// Whether the number is linked yet (the Settings box checks while it waits for the text).
export async function linkedPhone() {
  const userId = (await auth())?.user?.id
  if (!userId) return null
  return (await prisma.user.findUnique({ where: { id: userId }, select: { phone: true } }))?.phone ?? null
}

// For Josh (ADMIN_EMAIL): point Sendblue's incoming-text webhook at this site (the preview, or the live site once pushed).
export async function connectTexting() {
  const session = await auth()
  if (!session?.user?.email || session.user.email.toLowerCase() !== (process.env.ADMIN_EMAIL ?? '').toLowerCase()) return { error: 'Not allowed.' }
  const list = await headers()
  const host = list.get('x-forwarded-host') ?? list.get('host')
  if (!host) return { error: 'Couldn’t tell this site’s address.' }
  const result = await registerWebhook(`https://${host}/api/sendblue`)
  return result === 'failed' ? { error: 'Sendblue said no. Check the API key and secret in Vercel.' } : { result, host }
}
