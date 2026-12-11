// Searches on Airbnb and Vrbo for the AI planner's rental suggestions (api/testplan/chat → rentals): Postcard can't see
// their prices or availability (no public way to), so it opens their own search with the place, dates and guests filled
// in. Opened in the person's browser or the Airbnb or Vrbo app; they see live listings and prices there.
export type RentalSearch = { place: string; start: string; end: string; adults: number; childAges: number[] }

const day = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : ''

export function rentalLinks(search: RentalSearch) {
  const place = search.place.trim().slice(0, 120)
  const start = day(search.start), end = day(search.end) > start ? day(search.end) : ''
  const adults = Math.min(Math.max(Math.round(search.adults) || 2, 1), 16)
  const kids = search.childAges.filter(age => Number.isInteger(age) && age >= 0 && age <= 17).slice(0, 10)
  const airbnb = new URLSearchParams({ query: place, ...(start && end ? { checkin: start, checkout: end } : {}), adults: String(adults),
    ...(kids.filter(age => age >= 2).length ? { children: String(kids.filter(age => age >= 2).length) } : {}), ...(kids.filter(age => age < 2).length ? { infants: String(kids.filter(age => age < 2).length) } : {}) })
  // Vrbo takes each child's age, as room_age.
  const vrbo = new URLSearchParams({ destination: place, ...(start && end ? { startDate: start, endDate: end } : {}), adults: String(adults), ...(kids.length ? { children: kids.map(age => `1_${age}`).join(',') } : {}) })
  return { airbnb: `https://www.airbnb.com/s/homes?${airbnb}`, vrbo: `https://www.vrbo.com/search?${vrbo}` }
}

// "Jan 15–18, 2 adults, 2 kids": what the search is for, under the buttons.
export function rentalLabel(search: RentalSearch) {
  const date = (value: string) => new Date(`${value}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
  const start = day(search.start), end = day(search.end)
  const kids = search.childAges.length
  return [search.place, start && end ? `${date(start)}–${date(end)}` : 'any dates', `${search.adults} ${search.adults === 1 ? 'adult' : 'adults'}${kids ? `, ${kids} ${kids === 1 ? 'kid' : 'kids'}` : ''}`].join(' · ')
}

// The AI's rentals field, kept only when it names a place.
export function cleanRentalSearch(raw: unknown): RentalSearch | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Partial<RentalSearch>
  const place = typeof value.place === 'string' ? value.place.trim().slice(0, 120) : ''
  if (!place) return null
  return { place, start: typeof value.start === 'string' ? day(value.start) : '', end: typeof value.end === 'string' ? day(value.end) : '',
    adults: Number.isInteger(value.adults) && value.adults! >= 1 ? Math.min(value.adults!, 16) : 2,
    childAges: Array.isArray(value.childAges) ? value.childAges.filter((age): age is number => Number.isInteger(age) && age >= 0 && age <= 17).slice(0, 10) : [] }
}
