'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { Bookmark, Car, ChevronRight, Folder, MapPin, MountainSnow, Palmtree, Plus, Plane, Users, Utensils, Wine } from 'lucide-react'
import { deleteSavedFolder, saveFolder } from '@/actions/savedFolders'
import { sizedPhoto } from '@/lib/photoSizing'

type FolderSummary = { id: string; name: string; count: number; photo: string | null }

// A folder's icon, guessed from its name.
function folderIcon(name: string) {
  const text = name.toLowerCase()
  if (/couple|romantic|honeymoon|date/.test(text)) return Wine
  if (/family|kid/.test(text)) return Users
  if (/ski|snow|mountain/.test(text)) return MountainSnow
  if (/beach|island|tropical/.test(text)) return Palmtree
  if (/road|drive|car/.test(text)) return Car
  if (/food|eat|restaurant/.test(text)) return Utensils
  if (/local|nearby|excursion|weekend/.test(text)) return MapPin
  if (/abroad|europe|international|flight/.test(text)) return Plane
  return Folder
}

// A polaroid of a trip photo (or the folder's icon when there's none).
function Polaroid({ photo, Icon, className = '' }: { photo: string | null; Icon: typeof Folder; className?: string }) {
  return <span className={`photo-polaroid shrink-0 ${className}`}>
    <span className="photo-polaroid-image grid place-items-center text-brown">
      {photo
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={sizedPhoto(photo, 640)} alt="" className="absolute inset-0" />
        : <Icon size={22} strokeWidth={1.5} />}
    </span>
  </span>
}

// A folder row: a polaroid from one of its trips, the name, and how many trips (like Continue planning on Plan).
function Row({ href, name, count, photo, Icon }: { href: string; name: string; count: number; photo: string | null; Icon: typeof Folder }) {
  return <Link href={href} className="flex items-center gap-4 border-b border-line-soft py-3 last:border-b-0">
    <Polaroid photo={photo} Icon={Icon} className="w-20" />
    <span className="min-w-0 flex-1">
      <span className="type-card block normal-case tracking-normal [overflow-wrap:anywhere]">{name}</span>
      <span className="type-meta mt-0.5 block">{count} {count === 1 ? 'trip' : 'trips'}</span>
    </span>
    <ChevronRight size={18} className="shrink-0 text-link" />
  </Link>
}

// The main Saved page: Saved with New folder beside it, All saved as a card with two of its photos fanned, then
// each folder as a row.
export default function SavedFolderGrid({ folders, total, allPhotos }: { folders: FolderSummary[]; total: number; allPhotos: string[] }) {
  const router = useRouter()
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [pending, startTransition] = useTransition()

  return <>
    {/* Under My Trips' title and tabs (components/TripsTabs). */}
    <div className="mb-4 flex items-center justify-between gap-3">
      <p className="page-subtitle mt-0">Trips you’ve saved from friends and others.</p>
      {!creating && <button type="button" disabled={pending} onClick={() => { setCreating(true); setName(''); setError('') }} className="btn btn-outline btn-sm shrink-0"><Plus size={16} />New folder</button>}
    </div>
    {creating && <form className="panel mb-5 p-4" onSubmit={event => {
      event.preventDefault(); setError('')
      startTransition(async () => {
        try {
          const result = await saveFolder(name)
          if (result.error) { setError(result.error); return }
          setCreating(false); router.refresh()
        } catch { setError('Could not create your folder. Please try again.') }
      })
    }}>
      <label className="block text-sm text-ink-soft">New folder name
        <input autoFocus required maxLength={80} value={name} onChange={event => setName(event.target.value)} placeholder="Ski trips" disabled={pending} className="field mt-2" />
      </label>
      <div className="mt-3 flex gap-3 text-sm">
        <button disabled={pending} className="btn btn-primary">{pending ? 'Creating…' : 'Create folder'}</button>
        <button type="button" disabled={pending} onClick={() => setCreating(false)}>Cancel</button>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
    </form>}
    <Link href="/saved?folder=all" className="panel flex items-center gap-3 bg-transparent p-5">
      <span className="min-w-0 flex-1"><span className="type-title block normal-case tracking-normal">All saved</span><span className="mt-1 block text-sm text-muted">{total} {total === 1 ? 'trip' : 'trips'}</span></span>
      <span aria-hidden="true" className="flex shrink-0 items-center py-2 pr-1">
        {allPhotos.length ? allPhotos.slice(0, 2).map((photo, index) => <Polaroid key={photo} photo={photo} Icon={Bookmark} className={`w-20 ${index ? '-ml-5 rotate-6 translate-y-2' : '-rotate-3'}`} />)
          : <Polaroid photo={null} Icon={Bookmark} className="w-20" />}
      </span>
      <ChevronRight size={18} className="shrink-0 text-link" />
    </Link>
    {folders.length > 0 && <nav aria-label="Saved folders" className="mt-4">
      {folders.map(folder => <Row key={folder.id} href={`/saved?folder=${encodeURIComponent(folder.id)}`} name={folder.name} count={folder.count} photo={folder.photo} Icon={folderIcon(folder.name)} />)}
    </nav>}
  </>
}

// Inside a folder: rename or delete it.
export function SavedFolderActions({ folder }: { folder: { id: string; name: string } }) {
  const router = useRouter()
  const [mode, setMode] = useState<'rename' | 'delete' | null>(null)
  const [name, setName] = useState(folder.name)
  const [error, setError] = useState('')
  const [pending, startTransition] = useTransition()
  return <div className="mb-5">
    {!mode && <div className="flex gap-4 text-xs text-brown">
      <button type="button" onClick={() => { setMode('rename'); setName(folder.name); setError('') }}>Rename folder</button>
      <button type="button" onClick={() => { setMode('delete'); setError('') }}>Delete folder</button>
    </div>}
    {mode === 'rename' && <form className="panel p-4" onSubmit={event => {
      event.preventDefault(); setError('')
      startTransition(async () => {
        try {
          const result = await saveFolder(name, folder.id)
          if (result.error) { setError(result.error); return }
          setMode(null); router.refresh()
        } catch { setError('Could not rename your folder. Please try again.') }
      })
    }}>
      <label className="block text-sm text-ink-soft">Folder name
        <input autoFocus required maxLength={80} value={name} onChange={event => setName(event.target.value)} disabled={pending} className="field mt-2" />
      </label>
      <div className="mt-3 flex gap-3 text-sm">
        <button disabled={pending} className="btn btn-primary">{pending ? 'Saving…' : 'Save name'}</button>
        <button type="button" disabled={pending} onClick={() => setMode(null)}>Cancel</button>
      </div>
    </form>}
    {mode === 'delete' && <div className="panel p-4 text-sm text-ink-soft">
      <p>Delete “{folder.name}”? Its trips will stay in All saved.</p>
      <div className="mt-3 flex gap-3">
        <button type="button" disabled={pending} className="btn btn-danger btn-sm" onClick={() => {
          setError('')
          startTransition(async () => {
            try {
              const result = await deleteSavedFolder(folder.id)
              if (result.error) { setError(result.error); return }
              router.push('/saved')
            } catch { setError('Could not delete this folder. Please try again.') }
          })
        }}>{pending ? 'Deleting…' : 'Delete folder'}</button>
        <button type="button" disabled={pending} onClick={() => setMode(null)}>Cancel</button>
      </div>
    </div>}
    {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
  </div>
}
