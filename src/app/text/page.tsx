import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import { TEXT_POSTCARD_SETTINGS } from '@/lib/saveTripReturn'

// postcardtravel.app/text, the short link for emails and posts about texting Postcard: straight to Text Postcard in
// Settings (signing in first if needed). On an iPhone with the app, it opens in the app like any Postcard link.
export default async function TextPostcardLink() {
  if (!(await auth())?.user?.id) redirect(`/login?next=${encodeURIComponent(TEXT_POSTCARD_SETTINGS)}`)
  redirect(TEXT_POSTCARD_SETTINGS)
}
