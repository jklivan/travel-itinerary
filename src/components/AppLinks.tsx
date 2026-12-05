'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { Capacitor } from '@capacitor/core'

const OUR_HOSTS = ['www.postcardtravel.app', 'postcardtravel.app', 'travel-itinerary-gules.vercel.app', 'postcard-travel-preview.vercel.app']

// In the iPhone app: a postcardtravel.app link tapped elsewhere (an email, a text) opens the app (Universal Links,
// app/api/aasa); this takes it to that page. Also when the link is what started the app: then it loads the page in
// full, since a quick switch while the first page was still loading was sometimes dropped (the feed showed instead,
// #249), and remembers the link so loading again doesn't repeat it.
export default function AppLinks() {
  const router = useRouter()
  useEffect(() => {
    if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('App')) return
    let remove: (() => void) | null = null, live = true
    const pathOf = (url: string | undefined) => {
      try { const link = new URL(url ?? ''); return OUR_HOSTS.includes(link.hostname) ? `${link.pathname}${link.search}${link.hash}` : null } catch { return null }
    }
    const open = (url: string | undefined) => { const path = pathOf(url); if (path) router.push(path) }
    void import('@capacitor/app').then(async ({ App }) => {
      const launch = await App.getLaunchUrl().catch(() => null)
      const launchPath = pathOf(launch?.url)
      if (live && launchPath) {
        const handled = (() => { try { return sessionStorage.getItem('postcard-launch-link') } catch { return null } })()
        if (handled !== launch!.url) {
          try { sessionStorage.setItem('postcard-launch-link', launch!.url) } catch { /* private mode: the page check below stops a repeat */ }
          if (`${location.pathname}${location.search}${location.hash}` !== launchPath) { location.assign(launchPath); return }
        }
      }
      const handle = await App.addListener('appUrlOpen', event => open(event.url))
      if (live) remove = () => void handle.remove(); else void handle.remove()
    })
    return () => { live = false; remove?.() }
  }, [router])
  return null
}
