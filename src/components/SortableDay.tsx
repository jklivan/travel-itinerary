'use client'

import { createContext, useContext, useEffect, useRef, useState, useTransition, type KeyboardEventHandler, type MouseEventHandler, type ReactNode, type TouchEventHandler } from 'react'
import { useRouter } from 'next/navigation'
import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, closestCenter, getFirstCollision, pointerWithin, useDroppable, useSensor, useSensors, type CollisionDetection, type DragEndEvent, type DragOverEvent, type DragStartEvent } from '@dnd-kit/core'
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { movePlaceToDay, setDayOrder, undoPlaceMove, type PlaceDayBefore } from '@/actions/planning'

// A trip's days, day by day: press and hold a place to move it up or down its day, or onto another day (the page
// scrolls while you drag near its top or bottom tenth; the usual fifth scrolled away from a day you aimed for near the
// bottom of a phone). Moving to another day saves the day, and on a trip with dates the
// place's date, with an Undo for a slip.
type Days = Record<number, string[]>
// drop: where a place dragged from another day will land (that day, before its place at this position).
type Area = { lists: Days; dragging: string | null; drop: { day: number; at: number } | null; dragEnded: { current: number }; card: (id: string) => ReactNode }
const AreaContext = createContext<Area | null>(null)
const dayKey = (day: number) => `day:${day}`

// Which day a place or a day's drop area is in.
function dayOf(lists: Days, id: string): number | null {
  if (id.startsWith('day:')) return Number(id.slice(4))
  for (const [day, ids] of Object.entries(lists)) if (ids.includes(id)) return Number(day)
  return null
}

// days: each day's places in the order shown. name: a place's name (Undo note); label: a day's name ("Wed, Dec 23");
// overlay: a place's card on its own, shown in a day it was dragged into until the save lands.
export function DayDragArea({ tripId, days, name, label, overlay, children }: { tripId: string; days: Days; name: (id: string) => string; label: (day: number) => string; overlay: (id: string) => ReactNode; children: ReactNode }) {
  const router = useRouter()
  // The days as dragged, while a drag or its save is under way; otherwise the server's.
  const [live, setLive] = useState<Days | null>(null)
  const [dragging, setDragging] = useState<string | null>(null)
  const [drop, setDrop] = useState<{ day: number; at: number } | null>(null)
  const [note, setNote] = useState<{ id: string; text: string; before: PlaceDayBefore } | null>(null)
  const [error, setError] = useState('')
  const [, startTransition] = useTransition()
  const dragEnded = useRef(0)
  const from = useRef<number | null>(null)
  const lists = live ?? days
  // What the pointer is over: within a day that has places, the place nearest it; an empty day itself. Only the
  // pointer counts (the lifted card is far taller than the finger, and what it overlapped was the next day); in a gap
  // between days the last target stays.
  const lastOver = useRef<string | null>(null)
  const collision: CollisionDetection = args => {
    const over = getFirstCollision(pointerWithin(args), 'id')
    if (over === null) return lastOver.current ? [{ id: lastOver.current }] : []
    let id = String(over)
    if (id.startsWith('day:')) {
      const inDay = lists[Number(id.slice(4))] ?? []
      if (inDay.length) id = String(getFirstCollision(closestCenter({ ...args, droppableContainers: args.droppableContainers.filter(container => inDay.includes(String(container.id))) }), 'id') ?? id)
    }
    lastOver.current = id
    return [{ id }]
  }
  // The server's days changed (the save landed): show them.
  const serverKey = JSON.stringify(days)
  const [seen, setSeen] = useState(serverKey)
  if (seen !== serverKey) { setSeen(serverKey); if (!dragging) setLive(null) }
  // The Undo note goes after a few seconds.
  useEffect(() => { if (!note) return; const timer = setTimeout(() => setNote(null), 8000); return () => clearTimeout(timer) }, [note])
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { delay: 250, tolerance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 400, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  function onDragStart({ active }: DragStartEvent) {
    from.current = dayOf(days, String(active.id)); lastOver.current = String(active.id); setDragging(String(active.id)); setDrop(null); setError('')
  }
  // Over another day: a line shows where it will land; nothing moves until it's let go, so the page stays put under
  // the finger (moving it at once shrank the day it left by a whole card, and it landed a day too far).
  function onDragOver({ active, over }: DragOverEvent) {
    const id = String(active.id), overId = over ? String(over.id) : null
    const target = overId ? dayOf(days, overId) : null
    if (!over || !overId || overId === id || target === null || target === from.current) { setDrop(null); return }
    const into = days[target] ?? []
    const dragged = active.rect.current.translated
    const below = !!dragged && dragged.top > over.rect.top + over.rect.height / 2
    const at = overId.startsWith('day:') || !into.includes(overId) ? into.length : into.indexOf(overId) + (below ? 1 : 0)
    setDrop(current => current?.day === target && current.at === at ? current : { day: target, at })
  }
  function onDragEnd({ active, over }: DragEndEvent) {
    dragEnded.current = Date.now(); setDragging(null)
    const id = String(active.id), start = from.current, landing = drop
    setDrop(null)
    if (!over || start === null) return
    let day = start, list = days[start]
    if (landing && landing.day !== start) {
      day = landing.day
      const into = (days[day] ?? []).filter(other => other !== id)
      list = [...into.slice(0, landing.at), id, ...into.slice(landing.at)]
      setLive({ ...days, [start]: days[start].filter(other => other !== id), [day]: list })
    } else {
      const overId = String(over.id)
      if (overId.startsWith('day:') || overId === id || !list.includes(overId)) return
      list = arrayMove(list, list.indexOf(id), list.indexOf(overId))
      if (list.join() === days[start].join()) return
      setLive({ ...days, [start]: list })
    }
    startTransition(async () => {
      const result = day === start
        ? await setDayOrder(tripId, list).catch(() => ({ error: 'Could not reorder. Please try again.' }))
        : await movePlaceToDay(tripId, id, day, list).catch(() => ({ error: 'Could not move this place. Please try again.' }))
      if ('error' in result && result.error) { setError(result.error); setLive(null); return }
      const before = (result as { before?: PlaceDayBefore }).before
      if (day !== start && before) setNote({ id, text: `${name(id)} moved to ${label(day)}.`, before })
      router.refresh()
    })
  }
  function undo() {
    if (!note) return
    const { id, before } = note
    setNote(null)
    startTransition(async () => {
      const result = await undoPlaceMove(tripId, id, before).catch(() => ({ error: 'Could not undo. Please try again.' }))
      if ('error' in result && result.error) setError(result.error); else router.refresh()
    })
  }
  return <AreaContext.Provider value={{ lists, dragging, drop, dragEnded, card: overlay }}>
    <DndContext sensors={sensors} collisionDetection={collision} autoScroll={{ threshold: { x: 0, y: 0.1 } }} onDragStart={onDragStart} onDragOver={onDragOver} onDragEnd={onDragEnd} onDragCancel={() => { dragEnded.current = Date.now(); setDragging(null); setDrop(null) }}>
      {children}
      {/* Under the finger, just the place's name: the whole card is about a screen tall on a phone and hid the days
          below it. */}
      <DragOverlay>{dragging ? <div className="panel max-w-xs px-4 py-3 text-sm font-semibold text-ink shadow-pop">{name(dragging)}</div> : null}</DragOverlay>
    </DndContext>
    {(note || error) && <div role="status" className="panel-hint fixed inset-x-4 bottom-24 z-30 mx-auto flex max-w-md items-center justify-between gap-3 p-3 text-sm">
      <span className={error ? 'text-danger' : 'text-ink'}>{error || note?.text}</span>
      {note && !error && <button type="button" onClick={undo} className="min-h-9 shrink-0 font-semibold text-link underline">Undo</button>}
      {error && <button type="button" onClick={() => setError('')} className="min-h-9 shrink-0 text-link">OK</button>}
    </div>}
  </AreaContext.Provider>
}

function Row({ id, name, children }: { id: string; name: string; children: ReactNode }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id })
  const area = useContext(AreaContext)!
  // Press and hold anywhere on the card to pick it up (a quick tap, scroll or swipe still works as before). The
  // keyboard moves it with a button that only shows when it has focus. While it's picked up, a copy follows the finger
  // and this spot shows where it will land.
  return <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }}
    onMouseDown={listeners?.onMouseDown as MouseEventHandler | undefined} onTouchStart={listeners?.onTouchStart as TouchEventHandler | undefined}
    onClickCapture={event => { if (Date.now() - area.dragEnded.current < 400) { event.preventDefault(); event.stopPropagation() } }}
    className={`relative select-none [-webkit-touch-callout:none] [&_input]:select-text [&_textarea]:select-text ${isDragging ? 'opacity-40' : ''}`}>
    <button type="button" ref={setActivatorNodeRef} {...attributes} onKeyDown={listeners?.onKeyDown as KeyboardEventHandler | undefined} aria-label={`Move ${name}`} className="sr-only focus:not-sr-only focus:mb-2 focus:text-sm focus:text-link">Move {name}</button>
    {children}
  </div>
}

// One day's places, in a DayDragArea. empty: what an empty day shows (it still takes a place dropped on it).
export default function SortableDay<T extends { id: string; name: string }>({ day, places, render, empty }: { day: number; places: T[]; render: (place: T) => ReactNode; empty: ReactNode }) {
  const area = useContext(AreaContext)!
  const { setNodeRef } = useDroppable({ id: dayKey(day) })
  const byId = new Map(places.map(place => [place.id, place]))
  const ids = area.lists[day] ?? places.map(place => place.id)
  const line = area.drop?.day === day ? area.drop.at : null
  const marker = <div key="drop" aria-hidden="true" className="h-1 rounded-full bg-link" />
  return <SortableContext id={dayKey(day)} items={ids} strategy={verticalListSortingStrategy}>
    <div ref={setNodeRef} className={`min-h-12 rounded-2xl ${line !== null && !ids.length ? 'bg-mist p-2' : ''}`}>
      {ids.length ? <div className="mb-3 space-y-3">{ids.flatMap((id, index) => { const place = byId.get(id); const row = <Row key={id} id={id} name={place?.name ?? ''}>{place ? render(place) : area.card(id)}</Row>; return line === index ? [marker, row] : [row] })}{line !== null && line >= ids.length && marker}</div> : <>{empty}{line !== null && marker}</>}
    </div>
  </SortableContext>
}
