'use client'

import { useEffect } from 'react'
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

export default function AppsFlyerSetup() {
  useEffect(() => { void start() }, [])
  return null
}
