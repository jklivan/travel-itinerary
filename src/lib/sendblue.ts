import { createHmac, timingSafeEqual } from 'node:crypto'

// Texting through Sendblue (iMessage, falling back to RCS and SMS): Postcard's number, sending a text or the typing
// dots, and checking that a webhook call really came from Sendblue. Returns false (and logs why) when it can't send.
const API = 'https://api.sendblue.com/api'
export const POSTCARD_NUMBER = process.env.SENDBLUE_NUMBER ?? '+14123891214'

async function call(path: string, body: Record<string, unknown>, method = 'POST') {
  const key = process.env.SENDBLUE_API_KEY, secret = process.env.SENDBLUE_API_SECRET
  if (!key || !secret) { console.warn('[sendblue] SENDBLUE_API_KEY or SENDBLUE_API_SECRET is not set'); return false }
  try {
    const response = await fetch(`${API}/${path}`, {
      method,
      headers: { 'sb-api-key-id': key, 'sb-api-secret-key': secret, 'Content-Type': 'application/json' },
      ...(method === 'GET' ? {} : { body: JSON.stringify(path.startsWith('account/') ? body : { from_number: POSTCARD_NUMBER, ...body }) }),
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) { console.error('[sendblue] error', path, response.status, (await response.text()).slice(0, 300)); return false }
    return method === 'GET' ? await response.json().catch(() => null) as unknown : true
  } catch (error) { console.error('[sendblue] failed', path, error instanceof Error ? error.message : error); return false }
}

export const sendText = (number: string, content: string) => call('send-message', { number, content: content.slice(0, 3000) }).then(Boolean)
export const sendTyping = (number: string) => call('send-typing-indicator', { number }).then(Boolean)

// The secret Sendblue sends with each webhook call: SENDBLUE_WEBHOOK_SECRET if set, else one made from the API secret
// (so there's nothing more to set up). It's given to Sendblue when the webhook is registered (registerWebhook).
function webhookSecret() {
  if (process.env.SENDBLUE_WEBHOOK_SECRET) return process.env.SENDBLUE_WEBHOOK_SECRET
  const apiSecret = process.env.SENDBLUE_API_SECRET
  return apiSecret ? createHmac('sha256', apiSecret).update('postcard-webhook').digest('hex') : ''
}

// Points Sendblue's "receive" webhook (texts to Postcard's number) at this site only: Postcard's webhook on any other
// site (the preview, once the live site connects) is removed, or each text would be answered twice.
export async function registerWebhook(url: string) {
  const config = await call('account/webhooks', {}, 'GET')
  const urls: string[] = []
  const collect = (value: unknown): void => {
    if (typeof value === 'string' && /^https:\/\//.test(value)) urls.push(value)
    else if (Array.isArray(value)) value.forEach(collect)
    else if (value && typeof value === 'object') Object.values(value).forEach(collect)
  }
  collect(config)
  const others = [...new Set(urls.filter(other => other !== url && other.endsWith('/api/sendblue')))]
  if (others.length && !await call('account/webhooks', { webhooks: others, type: 'receive' }, 'DELETE')) return 'failed'
  if (urls.includes(url)) return others.length ? 'moved' : 'already'
  return await call('account/webhooks', { webhooks: [{ url, secret: webhookSecret() }], type: 'receive' }) ? (others.length ? 'moved' : 'added') : 'failed'
}

// The webhook's secret comes back in a request header. Sendblue's docs don't name the header, so any header carrying
// exactly the secret counts.
export function fromSendblue(headers: Headers) {
  const secret = webhookSecret()
  if (!secret || secret.length < 16) return false
  const expected = Buffer.from(secret)
  for (const [, value] of headers) {
    const given = Buffer.from(value.replace(/^Bearer\s+/i, ''))
    if (given.length === expected.length && timingSafeEqual(given, expected)) return true
  }
  return false
}

// A phone number as E.164 (+16175551234): US numbers may come without the +1.
export function e164(number: string) {
  const digits = number.replace(/[^\d+]/g, '')
  if (/^\+\d{8,15}$/.test(digits)) return digits
  if (/^\d{10}$/.test(digits)) return `+1${digits}`
  if (/^1\d{10}$/.test(digits)) return `+${digits}`
  return null
}

// Texting Postcard is for testers while it's on Sendblue's free plan (it only texts up to 10 verified numbers): ADMIN_EMAIL
// and the comma-separated TEXT_POSTCARD_TESTERS. With a number of its own, set TEXT_POSTCARD_OPEN=1 for everyone.
export function textingAllowed(email: string | null | undefined) {
  if (process.env.TEXT_POSTCARD_OPEN === '1') return true
  if (!email) return false
  const testers = [process.env.ADMIN_EMAIL ?? '', ...(process.env.TEXT_POSTCARD_TESTERS ?? '').split(',')].map(value => value.trim().toLowerCase()).filter(Boolean)
  return testers.includes(email.toLowerCase())
}

// (412) 389-1214 for a US number, else as it is.
export const displayPhone = (number: string) => /^\+1\d{10}$/.test(number) ? `(${number.slice(2, 5)}) ${number.slice(5, 8)}-${number.slice(8)}` : number
