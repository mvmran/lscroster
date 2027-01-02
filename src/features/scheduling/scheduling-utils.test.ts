import { describe, expect, it } from 'vitest'
import {
  overlappingBlockout, timesOverlap } from './scheduling-utils'

describe('timesOverlap', () => {
  it('flags a service with no end time that starts when a ranged one does', () => {
    expect(timesOverlap('10:00:00', null, '10:00:00', '12:00:00')).toBe(true)
    expect(timesOverlap('10:00:00', '12:00:00', '10:00:00', null)).toBe(true)
  })

  it('flags a point inside a range, but not at or after its end', () => {
    expect(timesOverlap('11:00:00', null, '10:00:00', '12:00:00')).toBe(true)
    expect(timesOverlap('12:00:00', null, '10:00:00', '12:00:00')).toBe(false)
    expect(timesOverlap('09:00:00', null, '10:00:00', '12:00:00')).toBe(false)
  })

  it('compares two points by start, and ranges as half-open', () => {
    expect(timesOverlap('10:00:00', null, '10:00:00', null)).toBe(true)
    expect(timesOverlap('09:00:00', null, '18:00:00', null)).toBe(false)
    expect(timesOverlap('09:00:00', '10:00:00', '10:00:00', '11:00:00')).toBe(false)
    expect(timesOverlap('09:00:00', '10:30:00', '10:00:00', '11:00:00')).toBe(true)
  })

  it('warns when a start time is unknown', () => {
    expect(timesOverlap(null, null, '10:00:00', null)).toBe(true)
  })
})

describe('overlappingBlockout', () => {
  const b = (person_id: string, start_date: string, end_date: string) => ({
    person_id, start_date, end_date,
  })
  const list = [b('p', '2027-04-03', '2027-04-05'), b('q', '2027-04-10', '2027-04-10')]
  const clash = (start: string, end: string) => !!overlappingBlockout(list, 'p', start, end)

  it('counts a shared day, either end included', () => {
    expect(clash('2027-04-03', '2027-04-05')).toBe(true)
    expect(clash('2027-04-05', '2027-04-08')).toBe(true)
    expect(clash('2027-04-01', '2027-04-03')).toBe(true)
    expect(clash('2027-04-04', '2027-04-04')).toBe(true)
    expect(clash('2027-04-01', '2027-04-30')).toBe(true)
  })

  it('leaves the days beside it, and other people’s, alone', () => {
    expect(clash('2027-04-06', '2027-04-07')).toBe(false)
    expect(clash('2027-04-01', '2027-04-02')).toBe(false)
    expect(clash('2027-04-10', '2027-04-10')).toBe(false)
  })
})
