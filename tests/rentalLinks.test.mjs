import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rentalLinks, rentalLabel, cleanRentalSearch } from '../src/lib/rentalLinks.ts'

test('Airbnb and Vrbo searches carry the place, dates and guests', () => {
  const links = rentalLinks({ place: 'Stratton, VT', start: '2027-01-15', end: '2027-01-18', adults: 2, childAges: [8, 11, 1] })
  assert.equal(links.airbnb, 'https://www.airbnb.com/s/homes?query=Stratton%2C+VT&checkin=2027-01-15&checkout=2027-01-18&adults=2&children=2&infants=1')
  assert.equal(links.vrbo, 'https://www.vrbo.com/search?destination=Stratton%2C+VT&startDate=2027-01-15&endDate=2027-01-18&adults=2&children=1_8%2C1_11%2C1_1')
  assert.equal(rentalLabel({ place: 'Stratton, VT', start: '2027-01-15', end: '2027-01-18', adults: 2, childAges: [8, 11] }), 'Stratton, VT · Jan 15–Jan 18 · 2 adults, 2 kids')
})

test('without dates, and with bad input from the AI', () => {
  assert.equal(rentalLinks({ place: 'Lisbon', start: '', end: '', adults: 2, childAges: [] }).airbnb, 'https://www.airbnb.com/s/homes?query=Lisbon&adults=2')
  assert.equal(cleanRentalSearch({ place: '  ' }), null)
  assert.deepEqual(cleanRentalSearch({ place: 'Rome', start: 'June', end: '2027-06-10', adults: 0, childAges: [5, 40, 'x'] }), { place: 'Rome', start: '', end: '2027-06-10', adults: 2, childAges: [5] })
})
