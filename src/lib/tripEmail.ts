import { sendEmail } from '@/lib/email'

// Trip updates by email (Josh 12/28): for everyone on a trip who doesn't get them by text, since an iPhone that never
// turned on banners only shows notifications quietly in Notification Center, where they go unseen (Elyssa, Meredith
// and Marisa had 15 between them and opened none). The same words as the notification, a button to the trip, and
// how to get them by text instead or turn them off (the same Trip updates switch in Settings).
const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// Somewhere to send it: not the app's own test addresses.
export const emailable = (email: string | null | undefined): email is string => !!email && email.includes('@') && !email.endsWith('@postcardtravel.app')

export async function sendTripEmail(to: string, message: { title: string; body: string; url: string }, origin: string) {
  const url = message.url.startsWith('/') ? `${origin}${message.url}` : message.url
  const settings = `${origin}/settings`
  // Linking their phone (Settings → Text Postcard, through the short /text link) switches these to texts.
  const byText = `${origin}/text`
  const paragraphs = message.body.split(/\n{2,}/).map(part => part.trim()).filter(Boolean)
  const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Helvetica Neue',Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#1f3354;background:#f7f3ec">
  <p style="margin:0 0 4px;font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#6b7285">Postcard</p>
  <h1 style="margin:0 0 16px;font-family:Georgia,serif;font-weight:400;font-size:24px">${escape(message.title)}</h1>
  ${paragraphs.map(part => `<p style="margin:0 0 12px;font-size:15px;line-height:1.5">${escape(part).replace(/\n/g, '<br>')}</p>`).join('\n  ')}
  <p style="margin:20px 0"><a href="${escape(url)}" style="display:inline-block;background:#1f3354;color:#fff;text-decoration:none;padding:10px 20px;border-radius:999px;font-size:14px">Open your trip</a></p>
  <p style="margin:24px 0 0;font-size:13px"><a href="${escape(byText)}" style="color:#3f5a80">Get these by text instead →</a></p>
  <p style="margin:12px 0 0;font-size:12px;color:#6b7285">You’re getting this because you’re on this trip in Postcard. <a href="${escape(settings)}" style="color:#3f5a80">Turn off trip updates</a></p>
</div>`
  const text = `${message.title}\n\n${message.body}\n\nOpen your trip: ${url}\n\nGet these by text instead: ${byText}\nTurn off trip updates: ${settings}`
  return sendEmail({ to, subject: message.title, text, html })
}
