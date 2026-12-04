'use server'

import { auth } from '@/auth'
import { copyUsersBatch } from '@/lib/emailList'

// Admin: add accounts to Postcard's email list in Resend, a batch at a time (lib/emailList). Live site only: the Resend
// key is set for Production.
export async function copyUsersToEmailList(after?: string) {
  const email = (await auth())?.user?.email
  if (!email || email.toLowerCase() !== (process.env.ADMIN_EMAIL ?? '').toLowerCase()) return { error: 'Not allowed.' }
  if (!process.env.RESEND_API_KEY) return { error: 'Resend isn’t set up on this site (its key is on the live site only).' }
  try { return await copyUsersBatch(typeof after === 'string' ? after : undefined) }
  catch (error) { return { error: error instanceof Error ? error.message : 'Resend didn’t answer. Try again.' } }
}
