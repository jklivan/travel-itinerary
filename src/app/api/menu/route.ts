import { NextRequest } from 'next/server'

// A restaurant's menu, for the Menu button (components/MenuLink): the menu page linked from its own website (as Google
// lists it, so only that site is ever fetched, never an address someone sends), and whether Google says it serves
// vegetarian food. Cached for a week: menus and websites rarely move.
const API_KEY = process.env.GOOGLE_PLACES_API_KEY ?? process.env.GOOGLE_PLACES_API
const MENU = /\b(menus?|carte|la carte|speisekarte|men[uú]|food|dinner|lunch|brunch|drinks)\b/i
const CACHE = { 'Cache-Control': 'public, s-maxage=604800, stale-while-revalidate=86400' }

export async function GET(request: NextRequest) {
  const place = request.nextUrl.searchParams.get('place')?.trim() ?? ''
  if (!API_KEY || !/^[\w-]{10,300}$/.test(place)) return Response.json({ menu: null, vegetarian: null })
  const details = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(place)}`, { headers: { 'X-Goog-Api-Key': API_KEY, 'X-Goog-FieldMask': 'websiteUri,servesVegetarianFood' }, signal: AbortSignal.timeout(5000) })
    .then(response => response.ok ? response.json() as Promise<{ websiteUri?: string; servesVegetarianFood?: boolean }> : null).catch(() => null)
  const vegetarian = typeof details?.servesVegetarianFood === 'boolean' ? details.servesVegetarianFood : null
  return Response.json({ menu: details?.websiteUri ? await menuOn(details.websiteUri) : null, vegetarian }, { headers: CACHE })
}

// The best "menu" link on the site's home page: one whose words or address say menu (a PDF counts), on the same site
// or a menu host. The home page itself when its address already says menu.
async function menuOn(site: string) {
  let home: URL
  try { home = new URL(site) } catch { return null }
  if (!/^https?:$/.test(home.protocol) || /(^|\.)(instagram|facebook|tiktok|opentable|resy|yelp|tripadvisor)\.com$/i.test(home.hostname)) return null
  if (/menu/i.test(home.pathname)) return home.toString()
  const response = await fetch(home, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Postcard/1.0)', Accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(5000) }).catch(() => null)
  if (!response?.ok || !/text\/html/i.test(response.headers.get('content-type') ?? '')) return null
  const html = (await response.text().catch(() => '')).slice(0, 1_000_000)
  const links = [...html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]{0,300}?)<\/a>/gi)].flatMap(([, href, inner]) => {
    let url: URL
    try { url = new URL(href, response.url) } catch { return [] }
    if (!/^https?:$/.test(url.protocol)) return []
    const words = inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
    const score = (/\bmenus?\b|carte|speisekarte|men[uú]/i.test(words) ? 4 : MENU.test(words) ? 1 : 0) + (/menu/i.test(url.pathname) ? 3 : 0) + (/\.pdf$/i.test(url.pathname) ? 1 : 0)
      + (url.hostname === new URL(response.url).hostname || /(toasttab|squarespace|bentobox|popmenu|menufy|singleplatform|getbento)\./i.test(url.hostname) ? 1 : -2)
    return score >= 4 ? [{ url: url.toString(), score }] : []
  })
  return links.sort((a, b) => b.score - a.score)[0]?.url ?? null
}
