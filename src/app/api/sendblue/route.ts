import { after } from 'next/server'
import { fromSendblue } from '@/lib/sendblue'
import { handleText, type IncomingText } from '@/lib/textPostcard'

// Sendblue tells Postcard about each text to its number (the "receive" webhook). Only calls carrying the webhook's secret
// are accepted; the text is answered after replying, since the planner or an import can take a minute or two.
export const maxDuration = 300

export async function POST(request: Request) {
  if (!fromSendblue(request.headers)) {
    // Which headers came (names only), to see where Sendblue puts the secret if it's ever somewhere unexpected.
    console.warn('[text] webhook without the secret; headers:', [...request.headers.keys()].join(', '))
    return new Response('Unauthorized', { status: 401 })
  }
  const event = await request.json().catch(() => null) as IncomingText | null
  if (event && typeof event === 'object') {
    const origin = new URL(request.url).origin
    after(() => handleText(event, origin).catch(error => console.error('[text] failed', error instanceof Error ? error.message : error)))
  }
  return new Response(null, { status: 200 })
}
