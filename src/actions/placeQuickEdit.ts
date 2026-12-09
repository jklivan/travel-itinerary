'use server'

import { auth } from '@/auth'
import { actingUserId } from '@/lib/actingUser'
import { prisma } from '@/lib/prisma'
import { eventPhotos } from '@/lib/eventPhotos'
import { revalidatePath } from 'next/cache'
import { canEdit } from '@/lib/tripAccess'
import { recommendationTags, type PlaceRecommendation } from '@/lib/placeRecommendation'
import { releaseLater } from '@/lib/photoCleanup'

type Edit = { kind: 'rating'; rating: number; recommendation?: PlaceRecommendation; notes?: string } | { kind: 'photos'; photos: string[]; expectedPhotos: string[] } | { kind: 'notes'; notes: string }

export async function updatePlace(itemId: string, edit: Edit) {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in to edit your trip.' }
  if (typeof itemId !== 'string' || !itemId || !edit || typeof edit !== 'object') return { error: 'Invalid place update.' }
  if (edit.kind === 'rating') {
    if (!Number.isInteger(edit.rating) || edit.rating < 0 || edit.rating > 5) return { error: 'Choose a rating from 1 to 5, or clear the rating.' }
    if (edit.recommendation !== undefined && !['none', 'must', 'avoid', 'option'].includes(edit.recommendation)) return { error: 'Invalid place update.' }
    if (edit.notes !== undefined && (typeof edit.notes !== 'string' || edit.notes.length > 8000)) return { error: 'Keep your notes under 8,000 characters.' }
  } else if (edit.kind === 'notes') {
    if (typeof edit.notes !== 'string' || edit.notes.length > 8000) return { error: 'Keep your notes under 8,000 characters.' }
  } else if (edit.kind === 'photos') {
    if (!Array.isArray(edit.photos) || !Array.isArray(edit.expectedPhotos)
      || ![...edit.photos, ...edit.expectedPhotos].every(url => typeof url === 'string' && url.length <= 4096 && (/^https?:\/\//i.test(url) || /^\/(?!\/)/.test(url)))) {
      return { error: 'Invalid photo update.' }
    }
  } else return { error: 'Invalid place update.' }
  try {
    const owned = { id: itemId, destination: { itinerary: canEdit(userId) } }
    const item = await prisma.destItem.findFirst({ where: owned, select: { photoUrl: true, photoUrls: true, tags: true, destination: { select: { itineraryId: true, itinerary: { select: { userId: true } } } } } })
    if (!item) return { error: 'This place is unavailable or you don’t own this trip.' }
    // Someone who joined a group trip: their stars and photos are their own (the place keeps the creator's).
    const creator = item.destination.itinerary?.userId
    if (creator && creator !== userId) {
      const take = await prisma.placeTake.findUnique({ where: { itemId_userId: { itemId, userId } }, select: { photoUrls: true } })
      if (edit.kind === 'photos' && JSON.stringify(eventPhotos(take?.photoUrls ?? [])) !== JSON.stringify(eventPhotos(edit.expectedPhotos))) {
        return { error: 'Photos changed elsewhere. Cancel and reopen the photo editor to load the latest photos.' }
      }
      const mine = edit.kind === 'rating' ? { rating: edit.rating || null, ...(edit.notes === undefined ? {} : { notes: edit.notes.trim() || null }) }
        : edit.kind === 'notes' ? { notes: edit.notes.trim() || null } : { photoUrls: eventPhotos(edit.photos) }
      await prisma.placeTake.upsert({ where: { itemId_userId: { itemId, userId } }, create: { itemId, userId, ...mine }, update: mine })
      // Photos they took off go once nothing else uses them (ones moved here from the pile are in use).
      if (edit.kind === 'photos') releaseLater(take?.photoUrls ?? [])
      // Must do / Avoid is about the plan, so it's shared.
      if (edit.kind === 'rating' && edit.recommendation !== undefined) await prisma.destItem.updateMany({ where: owned, data: { tags: recommendationTags(item.tags, edit.recommendation) } })
      revalidatePath(`/plan/${item.destination.itineraryId}`)
      return { success: true }
    }
    if (edit.kind === 'photos' && JSON.stringify(eventPhotos(item.photoUrls, item.photoUrl)) !== JSON.stringify(eventPhotos(edit.expectedPhotos))) {
      return { error: 'Photos changed elsewhere. Cancel and reopen the photo editor to load the latest photos.' }
    }
    const photos = edit.kind === 'photos' ? eventPhotos(edit.photos) : []
    const result = await prisma.destItem.updateMany({
      where: { ...owned, ...(edit.kind === 'photos' ? { photoUrls: { equals: item.photoUrls }, photoUrl: item.photoUrl } : {}) },
      data: edit.kind === 'notes' ? { notes: edit.notes.trim() || null }
        : edit.kind === 'rating' ? { rating: edit.rating || null, ...(edit.recommendation === undefined ? {} : { tags: recommendationTags(item.tags, edit.recommendation) }), ...(edit.notes === undefined ? {} : { notes: edit.notes.trim() || null }) } : { photoUrls: photos, photoUrl: photos[0] ?? null },
    })
    if (result.count !== 1) return { error: 'This place changed while saving. Reload and try again.' }
    if (edit.kind === 'photos') releaseLater([item.photoUrl, ...item.photoUrls])
    revalidatePath(`/plan/${item.destination.itineraryId}`)
    revalidatePath(`/itinerary/${item.destination.itineraryId}`)
    revalidatePath(`/user/${userId}`)
    revalidatePath('/')
    revalidatePath('/explore')
    return { success: true }
  } catch {
    return { error: 'Could not save. Your changes are still here; please try again.' }
  }
}
