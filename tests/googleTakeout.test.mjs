import assert from 'node:assert/strict'
import { test } from 'node:test'
import { zipSync, strToU8 } from 'fflate'
import { readTakeoutFiles } from '../src/lib/googleTakeout.ts'

const csv = 'Title,Note,URL,Tags,Comment\n\n"Le Comptoir du Panthéon","Great, cheap lunch",https://www.google.com/maps/place/x,,\nShakespeare and Company,,https://www.google.com/maps/place/y,,"Go early"\n'
const reviews = JSON.stringify({ type: 'FeatureCollection', features: [
  { geometry: { coordinates: [2.35, 48.85] }, properties: { five_star_rating_published: 5, review_text_published: 'Best croissant', location: { name: 'Du Pain et des Idées', address: '34 Rue Yves Toudic, Paris' } } },
  { geometry: { coordinates: [0, 0] }, properties: { location: { name: 'Nowhere' } } },
] })

test('saved lists, starred places and reviews come out of a Takeout zip', () => {
  const zip = zipSync({ 'Takeout/Saved/Paris.csv': strToU8(csv), 'Takeout/Maps (your places)/Reviews.json': strToU8(reviews), 'Takeout/other.txt': strToU8('x') })
  const lists = readTakeoutFiles([{ name: 'takeout.zip', bytes: zip }])
  const paris = lists.find(list => list.name === 'Paris')
  assert.deepEqual(paris.places, [{ name: 'Le Comptoir du Panthéon', note: 'Great, cheap lunch' }, { name: 'Shakespeare and Company', note: 'Go early' }])
  const reviewed = lists.find(list => list.name === 'Places you reviewed')
  assert.deepEqual(reviewed.places[0], { name: 'Du Pain et des Idées', note: 'Best croissant', address: '34 Rue Yves Toudic, Paris', lat: 48.85, lng: 2.35, rating: 5 })
  assert.equal(reviewed.places[1].lat, undefined)
})

test('a CSV on its own, and files that are not lists, are handled', () => {
  assert.equal(readTakeoutFiles([{ name: 'Want to go.csv', bytes: strToU8(csv) }])[0].name, 'Want to go')
  assert.deepEqual(readTakeoutFiles([{ name: 'notes.csv', bytes: strToU8('a,b\n1,2') }]), [])
  assert.deepEqual(readTakeoutFiles([{ name: 'broken.zip', bytes: strToU8('not a zip') }]), [])
})
