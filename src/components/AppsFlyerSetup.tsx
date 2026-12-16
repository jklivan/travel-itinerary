'use client'

import { useEffect, useState } from 'react'
import CopyButton from '@/components/ui/CopyButton'
import { Capacitor } from '@capacitor/core'
import { appsFlyerKey } from '@/actions/appsFlyer'

// AppsFlyer in the iPhone and Android apps (#298): it records installs and opens, so Reddit and Meta ads can count the
// installs they bring (AppsFlyer sends them on). Off until APPSFLYER_DEV_KEY is set, and in app builds without the
// plugin. No "Allow tracking?" prompt (Josh, 12/16): iPhone installs reach the ads as Apple's anonymous totals.
const IOS_APP_ID = '6800008568'
let ready: Promise<boolean> | null = null

function start() {
  ready ??= (async () => {
    if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('AppsFlyerPlugin')) return false
    const devKey = await appsFlyerKey().catch(() => null)
    if (!devKey) return false
    const { AppsFlyer } = await import('appsflyer-capacitor-plugin')
    await AppsFlyer.init({ devKey, appId: Capacitor.getPlatform() === 'ios' ? IOS_APP_ID : null })
    await new Promise<void>(resolve => { void AppsFlyer.registerSessionReadyListener(() => { void AppsFlyer.start().finally(resolve) }) })
    return true
  })().catch(() => false)
  return ready
}

// An event for the ads to count (signing up, say). Nothing happens on the website or before AppsFlyer is set up.
export async function logAppsFlyerEvent(eventName: string, eventValues?: Record<string, unknown>) {
  if (!(await start())) return
  const { AppsFlyer } = await import('appsflyer-capacitor-plugin')
  await AppsFlyer.logEvent({ eventName, eventValues: eventValues ?? null }).catch(() => {})
}

// This phone's AppsFlyer ID (null on the website, before AppsFlyer is set up, or if it can't tell).
export async function appsFlyerId() {
  if (!(await start())) return null
  const { AppsFlyer } = await import('appsflyer-capacitor-plugin')
  return AppsFlyer.getAppsFlyerUID().catch(() => null)
}

// Settings, for the admin: this phone's codes for AppsFlyer's "Register your test device", which takes the iPhone's
// IDFV (the code iOS gives this app's maker; IDFA would need the tracking prompt, which Postcard doesn't show).
export function AppsFlyerTestId() {
  const [ids, setIds] = useState<{ idfv: string | null; appsFlyer: string | null } | null>(null)
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    void Promise.all([
      Capacitor.isPluginAvailable('Device') ? import('@capacitor/device').then(({ Device }) => Device.getId()).then(id => id.identifier || null).catch(() => null) : Promise.resolve(null),
      appsFlyerId(),
    ]).then(([idfv, appsFlyer]) => { if (idfv || appsFlyer) setIds({ idfv, appsFlyer }) })
  }, [])
  if (!ids) return null
  const row = (label: string, value: string) => <div className="mt-2">
    <p className="text-xs font-semibold text-ink-soft">{label}</p>
    <div className="flex items-center gap-2"><code className="min-w-0 flex-1 break-all text-sm text-ink">{value}</code><CopyButton text={value} label={`Copy ${label}`} /></div>
  </div>
  return <section className="panel mt-3 p-4" aria-label="AppsFlyer test device">
    <p className="field-label">AppsFlyer test device (this phone)</p>
    <p className="mt-1 text-xs text-muted">For AppsFlyer → Register your test device: choose IDFV and paste it. Only you see this.</p>
    {ids.idfv && row(Capacitor.getPlatform() === 'ios' ? 'IDFV' : 'Android ID', ids.idfv)}
    {ids.appsFlyer && row('AppsFlyer ID', ids.appsFlyer)}
  </section>
}

export default function AppsFlyerSetup() {
  useEffect(() => { void start() }, [])
  return null
}
