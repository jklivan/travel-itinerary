// A transport place, read from its name for its compact card (components/TransportSummary, Jen's #285): what kind it
// is (Flight, Train, Private transfer…), a shorter title, and for a flight or train named "… JL 6 Haneda to JFK", the
// route. Nothing is stored; a name that doesn't fit just shows as it is under "Getting around".
export type TransportKind = 'plane' | 'train' | 'boat' | 'bus' | 'car'
export type TransportInfo = { kind: TransportKind; label: string; title: string; from?: string; to?: string }

// A flight or train number: two letters (or a letter and a digit), then up to four digits ("JL 6", "BA117", "U2 4512").
const NUMBER = /\b([A-Z]{2}|[A-Z]\d|\d[A-Z])\s?(\d{1,4})\b/

export function transportInfo(name: string): TransportInfo {
  const text = name.trim()
  const kind: TransportKind = /\b(flights?|airlines?|airways|air|fly|flying)\b/i.test(text) || NUMBER.test(text) && !/\b(train|rail|bus|ferry)\b/i.test(text) ? 'plane'
    : /\b(trains?|rail|railways?|shinkansen|amtrak|eurostar|tgv|metro|subway)\b/i.test(text) ? 'train'
    : /\b(ferry|ferries|boat|cruise|water ?taxi)\b/i.test(text) ? 'boat'
    : /\b(bus|coach)\b/i.test(text) ? 'bus' : 'car'
  if (kind === 'plane' || kind === 'train') {
    const number = text.match(NUMBER)
    if (number?.index !== undefined) {
      const carrier = text.slice(0, number.index).replace(/\b(flight|train)\b/gi, '').replace(/[\s,·-]+$/, '').trim()
      const route = text.slice(number.index + number[0].length).replace(/^[\s,·:-]+/, '').replace(/^from\s+/i, '')
      const [from, to] = route.split(/\s+(?:to|→|->)\s+/i)
      return { kind, label: kind === 'plane' ? 'Flight' : 'Train', title: [carrier, `${number[1]} ${number[2]}`].filter(Boolean).join(' · '),
        ...(from && to ? { from: from.trim(), to: to.trim() } : {}) }
    }
    return { kind, label: kind === 'plane' ? 'Flight' : 'Train', title: text }
  }
  if (kind === 'car' && /^private\s+/i.test(text)) {
    const rest = text.replace(/^private\s+/i, '')
    return { kind, label: 'Private transfer', title: rest.charAt(0).toUpperCase() + rest.slice(1) }
  }
  const label = kind === 'boat' ? 'Ferry' : kind === 'bus' ? 'Bus' : /\b(transfers?|taxi|car|uber|lyft|shuttle|driver|drive)\b/i.test(text) ? 'Transfer' : 'Getting around'
  return { kind, label, title: text }
}
