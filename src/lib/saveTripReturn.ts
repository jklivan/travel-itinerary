// Only accept an itinerary ID, never an arbitrary redirect URL.
export function saveTripId(value: unknown): string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value) ? value : ''
}

// After signing in, back to an assistant's "Connect … to Postcard?" page or Text Postcard in Settings; only those,
// never another address.
export const TEXT_POSTCARD_SETTINGS = '/settings#text-postcard'
export function oauthReturn(value: unknown): string {
  // Also Text Postcard in Settings, for the postcardtravel.app/text link (app/text).
  if (value === TEXT_POSTCARD_SETTINGS) return value
  return typeof value === 'string' && value.length <= 4000 && value.startsWith('/oauth/authorize?') && !/[\\\s]/.test(value) ? value : ''
}
