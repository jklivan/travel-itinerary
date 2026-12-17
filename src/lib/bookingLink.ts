import { placeDetails, searchPlaces } from '@/lib/planner/google'

// A restaurant's (or tour's) booking page, for a reminder's link (lib/planner/tools/reminders), so the text can be
// tapped straight through to book (Josh, 12/16). The place is found on Google; its own website (only that site is ever
// fetched, never an address someone sends) is the booking page when it's on a booking service, else the booking link
// on its home page. Last resort: the place on Google Maps, which has Reserve a table for many restaurants.
const BOOKING_HOSTS = /(^|\.)(opentable\.[a-z.]+|resy\.com|exploretock\.com|tock\.com|sevenrooms\.com|thefork\.[a-z.]+|bookatable\.[a-z.]+|quandoo\.[a-z.]+|tablecheck\.com|covermanager\.com|tablein\.com|eveve\.com|resdiary\.com|formitable\.com|zenchef\.com|libro\.ca)$/i

export const isBookingHost = (url: URL) => BOOKING_HOSTS.test(url.hostname) || (/(^|\.)yelp\.com$/i.test(url.hostname) && url.pathname.startsWith('/reservations'))

export async function findBookingLink(name: string, city: string): Promise<{ url: string; via: 'booking site' | 'Google Maps' } | null> {
  const query = [name, city].filter(Boolean).join(', ').slice(0, 200)
  if (!query.trim()) return null
  try {
    const [found] = await searchPlaces(query, undefined, 1, AbortSignal.timeout(6000))
    if (!found) return null
    const details = await placeDetails(found.id, AbortSignal.timeout(6000))
    const onSite = details.website ? await bookingOn(details.website, details.name || name) : null
    if (onSite) return { url: onSite, via: 'booking site' }
    return details.mapsUrl?.startsWith('https://') ? { url: details.mapsUrl, via: 'Google Maps' } : null
  } catch { return null }
}

// The website itself when it's a booking page, else a booking-service address on its home page: in a link, a button or
// a booking widget's script (any address in the page counts), with the place's name in it: with several, the one
// naming it most.
async function bookingOn(site: string, name: string) {
  let home: URL
  try { home = new URL(site) } catch { return null }
  if (!/^https?:$/.test(home.protocol)) return null
  if (isBookingHost(home)) return home.toString().replace(/^http:/, 'https:')
  if (/(^|\.)(instagram|facebook|tiktok|yelp|tripadvisor)\.com$/i.test(home.hostname)) return null
  const response = await fetch(home, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Postcard/1.0)', Accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(5000) }).catch(() => null)
  if (!response?.ok || !/text\/html/i.test(response.headers.get('content-type') ?? '')) return null
  const html = (await response.text().catch(() => '')).slice(0, 1_000_000)
    // Addresses as written in the page's code: escaped characters back to themselves, so "&quot;" or "#038;" doesn't end up in the link.
    .replace(/&quot;|&#0?34;|&#x22;/gi, '"').replace(/&amp;|&#0?38;|&#x26;/gi, '&').replace(/#038;/g, '&').replace(/\\\//g, '/')
  const words = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter(word => word.length > 2 && !['the', 'and', 'restaurant', 'bar'].includes(word))
  const found: { url: string; score: number; where: number }[] = []
  for (const match of html.matchAll(/https?:\/\/[^"'\s<>)\\]+/gi)) {
    const [address] = match
    let url: URL
    try { url = new URL(address) } catch { continue }
    if (!isBookingHost(url)) continue
    // A booking address left with an old date or party size ("?date=2021-08-31&seats=2") opens on that day: drop them.
    for (const stale of ['date', 'seats', 'party_size', 'covers', 'datetime', 'time']) url.searchParams.delete(stale)
    // And the website's tracking tags.
    for (const tag of [...url.searchParams.keys()]) if (/^(utm_|ot_|fbclid|gclid)/i.test(tag)) url.searchParams.delete(tag)
    url.hash = ''
    const path = decodeURIComponent(url.pathname + url.search).toLowerCase()
    const named = words.filter(word => path.includes(word)).length
    // Where it sits on the page: the Reserve button's link beats an address only in the page's hidden data (Sam's had an
    // old Resy page in its search-engine data and Tock on its Make a Reservation button: Jen, 12/17, "wrong link").
    const before = html.slice(Math.max(0, match.index - 300), match.index), around = html.slice(Math.max(0, match.index - 300), match.index + address.length + 300)
    const where = (/href\s*=\s*["']?$/i.test(before) ? 2 : 0) + (/reserv|book a table|book now|make a booking/i.test(around.replace(/<[^>]+>/g, ' ')) ? 1 : 0) - (/"sameAs"|"url"\s*:|application\/ld\+json/i.test(before) ? 2 : 0)
    found.push({ url: url.toString().replace(/^http:/, 'https:'), score: named, where })
  }
  // Only an address with the place's name in it: a hotel or ranch site's other booking (its sleigh-ride dinner, its spa)
  // is worse than none, and then Google Maps (with its Reserve a table) is sent instead.
  return found.filter(link => link.score > 0).sort((a, b) => b.score - a.score || b.where - a.where)[0]?.url ?? null
}
