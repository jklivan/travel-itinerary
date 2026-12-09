import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import GoogleMapsImport from './GoogleMapsImport'

// Import from Google Maps: saved lists, starred places and reviews (a Google Takeout download) become private trips.
export default async function GoogleMapsImportPage() {
  if (!(await auth())?.user?.id) redirect('/login?callbackUrl=%2Fplan%2Fgoogle-maps')
  return <div className="page-wrap">
    <header className="page-header">
      <h1 className="page-title">Import from Google Maps</h1>
      <p className="page-subtitle">Your saved lists, starred places and reviews become private trips, with your notes and stars.</p>
    </header>
    <GoogleMapsImport />
  </div>
}
