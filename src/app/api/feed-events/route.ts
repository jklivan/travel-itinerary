import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'

// The feed telling Postcard which trips it showed someone ("seen", lib/feedRanking) or they shared ("share"). A trip
// seen again within six hours isn't counted twice.
export async function POST(request: Request) {
  const userId = (await auth())?.user?.id
  if (!userId) return new Response(null, { status: 204 })
  const body = await request.json().catch(() => null) as { kind?: unknown; ids?: unknown } | null
  const kind = body?.kind === 'seen' || body?.kind === 'share' ? body.kind : null
  const ids = Array.isArray(body?.ids) ? [...new Set(body.ids.filter((id): id is string => typeof id === 'string' && id.length <= 40))].slice(0, 50) : []
  if (!kind || !ids.length) return new Response(null, { status: 204 })
  const recent = kind === 'seen' ? new Set((await prisma.feedEvent.findMany({ where: { userId, kind, itineraryId: { in: ids }, createdAt: { gt: new Date(Date.now() - 6 * 3_600_000) } }, select: { itineraryId: true } })).map(event => event.itineraryId)) : new Set<string | null>()
  const fresh = ids.filter(id => !recent.has(id))
  const exists = new Set((await prisma.itinerary.findMany({ where: { id: { in: fresh } }, select: { id: true } })).map(trip => trip.id))
  const rows = fresh.filter(id => exists.has(id)).map(itineraryId => ({ userId, itineraryId, kind }))
  if (rows.length) await prisma.feedEvent.createMany({ data: rows })
  return new Response(null, { status: 204 })
}
