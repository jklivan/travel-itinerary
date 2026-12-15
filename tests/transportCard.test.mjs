import test from 'node:test'
import assert from 'node:assert/strict'
import { transportInfo } from '../src/lib/transportCard.ts'

test('a flight named with its number and route shows the airline, number and route', () => {
  assert.deepEqual(transportInfo('Japan Airlines JL 6 Haneda to JFK'), { kind: 'plane', label: 'Flight', title: 'Japan Airlines · JL 6', from: 'Haneda', to: 'JFK' })
  assert.deepEqual(transportInfo('Flight BA117 from LHR to JFK'), { kind: 'plane', label: 'Flight', title: 'BA 117', from: 'LHR', to: 'JFK' })
})

test('transfers say Private transfer when they are, and keep the rest of the name', () => {
  assert.deepEqual(transportInfo('Private transfer to Haneda Airport'), { kind: 'car', label: 'Private transfer', title: 'Transfer to Haneda Airport' })
  assert.deepEqual(transportInfo('Taxi to the hotel'), { kind: 'car', label: 'Transfer', title: 'Taxi to the hotel' })
})

test('trains, ferries and anything else', () => {
  assert.equal(transportInfo('Shinkansen to Kyoto').kind, 'train')
  assert.equal(transportInfo('Ferry to Capri').label, 'Ferry')
  assert.deepEqual(transportInfo('Walk along the river'), { kind: 'car', label: 'Getting around', title: 'Walk along the river' })
  assert.equal(transportInfo('Delta flight to Paris').from, undefined)
})
