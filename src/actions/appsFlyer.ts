'use server'

// AppsFlyer's Dev Key for the app (components/AppsFlyerSetup): set in Vercel as APPSFLYER_DEV_KEY. It's built into
// every copy of an app anyway, so handing it to the app is fine; until it's set, AppsFlyer stays off.
export async function appsFlyerKey() {
  return process.env.APPSFLYER_DEV_KEY?.trim() || null
}
