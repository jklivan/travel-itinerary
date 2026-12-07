'use client'

import { useEffect } from 'react'

// Tells Postcard which trips in the feed someone actually saw: a card at least half on screen for a second
// (api/feed-events), sent in small batches. The For You feed then mixes in trips they haven't seen and lets ones they keep
// scrolling past sink (lib/feedRanking).
export default function FeedSeen() {
  useEffect(() => {
    const sent = new Set<string>(), queued = new Set<string>(), timers = new Map<string, ReturnType<typeof setTimeout>>()
    let flushTimer: ReturnType<typeof setTimeout> | null = null
    const flush = () => {
      flushTimer = null
      const ids = [...queued]; queued.clear()
      if (ids.length) void fetch('/api/feed-events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'seen', ids }), keepalive: true }).catch(() => {})
    }
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.feedTrip
        if (!id || sent.has(id)) continue
        if (entry.isIntersecting) timers.set(id, setTimeout(() => { sent.add(id); queued.add(id); flushTimer ??= setTimeout(flush, 3000) }, 1000))
        else { clearTimeout(timers.get(id)); timers.delete(id) }
      }
    }, { threshold: 0.5 })
    document.querySelectorAll<HTMLElement>('[data-feed-trip]').forEach(card => observer.observe(card))
    return () => { observer.disconnect(); timers.forEach(clearTimeout); if (flushTimer) clearTimeout(flushTimer); flush() }
  }, [])
  return null
}
