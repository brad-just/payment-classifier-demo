import { describe, it, expect } from 'vitest'
import {
  isValidDate,
  isValidAmount,
  normalizeKey,
  normalizeData,
  validateData,
  buildReport,
  computeSettlement,
  fmt,
  pct,
  REQUIRED_FIELDS,
} from '../utils.js'

// ---------------------------------------------------------------------------
// isValidDate
// ---------------------------------------------------------------------------

describe('isValidDate', () => {
  it('accepts a valid ISO date string', () =>
    expect(isValidDate('2024-01-15')).toBe(true))
  it('accepts a US-format date string', () =>
    expect(isValidDate('01/15/2024')).toBe(true))
  it('accepts a Date object', () =>
    expect(isValidDate(new Date('2024-01-15'))).toBe(true))
  it('rejects an empty string', () => expect(isValidDate('')).toBe(false))
  it('rejects null', () => expect(isValidDate(null)).toBe(false))
  it('rejects undefined', () => expect(isValidDate(undefined)).toBe(false))
  it('rejects a non-date string', () => expect(isValidDate('not-a-date')).toBe(false))
  it('rejects an invalid Date object', () =>
    expect(isValidDate(new Date('invalid'))).toBe(false))
})

// ---------------------------------------------------------------------------
// isValidAmount
// ---------------------------------------------------------------------------

describe('isValidAmount', () => {
  it('accepts an integer', () => expect(isValidAmount(42)).toBe(true))
  it('accepts a float', () => expect(isValidAmount(3.14)).toBe(true))
  it('accepts a numeric string', () => expect(isValidAmount('12.50')).toBe(true))
  it('accepts zero', () => expect(isValidAmount(0)).toBe(true))
  it('accepts a negative number', () => expect(isValidAmount(-5)).toBe(true))
  it('rejects an empty string', () => expect(isValidAmount('')).toBe(false))
  it('rejects null', () => expect(isValidAmount(null)).toBe(false))
  it('rejects undefined', () => expect(isValidAmount(undefined)).toBe(false))
  it('rejects a non-numeric string', () => expect(isValidAmount('abc')).toBe(false))
})

// ---------------------------------------------------------------------------
// normalizeKey
// ---------------------------------------------------------------------------

describe('normalizeKey', () => {
  it('replaces spaces with underscores', () =>
    expect(normalizeKey('Card Member')).toBe('Card_Member'))
  it('replaces forward slashes with underscores', () =>
    expect(normalizeKey('City/State')).toBe('City_State'))
  it('collapses multiple consecutive spaces into a single underscore', () =>
    expect(normalizeKey('Zip  Code')).toBe('Zip_Code'))
  it('leaves already-normalized keys unchanged', () =>
    expect(normalizeKey('Card_Member')).toBe('Card_Member'))
  it('handles mixed spaces and slashes', () =>
    expect(normalizeKey('City / State')).toBe('City_State'))
})

// ---------------------------------------------------------------------------
// normalizeData
// ---------------------------------------------------------------------------

describe('normalizeData', () => {
  it('normalizes header keys', () => {
    const { headers } = normalizeData({
      headers: ['Card Member', 'City/State'],
      rows: [],
    })
    expect(headers).toEqual(['Card_Member', 'City_State'])
  })

  it('normalizes row keys', () => {
    const { rows } = normalizeData({
      headers: ['Card Member'],
      rows: [{ 'Card Member': 'Alex' }],
    })
    expect(rows[0]).toHaveProperty('Card_Member', 'Alex')
  })

  it('preserves row values unchanged', () => {
    const { rows } = normalizeData({
      headers: ['Amount'],
      rows: [{ Amount: 42.5 }],
    })
    expect(rows[0].Amount).toBe(42.5)
  })
})

// ---------------------------------------------------------------------------
// validateData
// ---------------------------------------------------------------------------

const VALID_HEADERS = [...REQUIRED_FIELDS]

const makeRow = (overrides = {}) => ({
  Date: '2024-01-15',
  Description: 'STARBUCKS',
  Card_Member: 'Alex Morgan',
  Amount: 5.75,
  Appears_On_Your_Statement_As: 'STARBUCKS',
  Address: '123 Main St',
  City_State: 'Seattle, WA',
  Zip_Code: '98101',
  Country: 'US',
  Reference: 'REF-001',
  Category: 'Dining',
  ...overrides,
})

describe('validateData', () => {
  it('returns no errors for valid data', () => {
    expect(validateData({ headers: VALID_HEADERS, rows: [makeRow()] })).toEqual([])
  })

  it('reports missing required columns', () => {
    const errors = validateData({ headers: ['Date', 'Description'], rows: [] })
    expect(errors[0]).toMatch(/Missing required column/)
  })

  it('reports invalid date', () => {
    const errors = validateData({
      headers: VALID_HEADERS,
      rows: [makeRow({ Date: 'bad-date' })],
    })
    expect(errors.some((e) => e.includes('"Date"'))).toBe(true)
  })

  it('reports invalid amount', () => {
    const errors = validateData({
      headers: VALID_HEADERS,
      rows: [makeRow({ Amount: 'abc' })],
    })
    expect(errors.some((e) => e.includes('"Amount"'))).toBe(true)
  })

  it('caps row errors at 10 with a summary line', () => {
    const rows = Array.from({ length: 15 }, () => makeRow({ Date: 'bad' }))
    const errors = validateData({ headers: VALID_HEADERS, rows })
    expect(errors.length).toBe(11) // 10 shown + 1 "...and N more"
    expect(errors[10]).toMatch(/more row error/)
  })

  it('returns early with missing-column error before checking rows', () => {
    const errors = validateData({ headers: ['Date'], rows: [makeRow({ Date: 'bad' })] })
    expect(errors.length).toBe(1)
    expect(errors[0]).toMatch(/Missing required column/)
  })
})

// ---------------------------------------------------------------------------
// buildReport
// ---------------------------------------------------------------------------

const makeTableData = (rows) => ({
  headers: ['Description', 'Amount', 'Category'],
  rows,
})
const makeOwners = (ownerList) => ownerList.map((owner) => ({ status: 'done', owner }))

describe('buildReport', () => {
  it('returns null when tableData is null', () => {
    expect(buildReport(null, [])).toBeNull()
  })

  it('sums amounts correctly per owner', () => {
    const report = buildReport(
      makeTableData([
        { Description: 'Coffee', Amount: 5, Category: 'Dining' },
        { Description: 'AWS', Amount: 100, Category: 'Tech' },
        { Description: 'Groceries', Amount: 50, Category: 'Food' },
      ]),
      makeOwners(['Alex', 'Sam', 'Shared'])
    )
    expect(report.Alex.total).toBeCloseTo(5)
    expect(report.Sam.total).toBeCloseTo(100)
    expect(report.Shared.total).toBeCloseTo(50)
  })

  it('excludes MOBILE PAYMENT rows', () => {
    const report = buildReport(
      makeTableData([
        { Description: 'MOBILE PAYMENT - THANK YOU', Amount: 200, Category: '' },
      ]),
      makeOwners(['Alex'])
    )
    expect(report.Alex.total).toBe(0)
    expect(report.Alex.rows).toHaveLength(0)
  })

  it('includes negative amounts (credits)', () => {
    const report = buildReport(
      makeTableData([{ Description: 'Refund', Amount: -20, Category: '' }]),
      makeOwners(['Alex'])
    )
    expect(report.Alex.total).toBeCloseTo(-20)
  })

  it('skips rows with unclassified owners', () => {
    const report = buildReport(
      makeTableData([{ Description: 'X', Amount: 10, Category: '' }]),
      [{ status: 'pending' }]
    )
    expect(report.Alex.total).toBe(0)
  })

  it('skips rows with error status', () => {
    const report = buildReport(
      makeTableData([{ Description: 'X', Amount: 10, Category: '' }]),
      [{ status: 'error' }]
    )
    expect(report.Alex.total).toBe(0)
  })

  it('includes settlement in the result', () => {
    const report = buildReport(makeTableData([]), makeOwners([]))
    expect(report).toHaveProperty('settlement')
    expect(Array.isArray(report.settlement)).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// computeSettlement
// ---------------------------------------------------------------------------

describe('computeSettlement', () => {
  it('returns empty array when report is null', () => {
    expect(computeSettlement(null, {})).toEqual([])
  })

  it('uses classifier totals when no overrides', () => {
    const report = {
      Alex: { total: 1000, rows: [] },
      Sam: { total: 1000, rows: [] },
      Shared: { total: 200, rows: [] },
    }
    const settlement = computeSettlement(report, {})
    expect(settlement[0].pct).toBeCloseTo(0.5)
    expect(settlement[1].pct).toBeCloseTo(0.5)
  })

  it('uses income overrides for pct calculation', () => {
    const report = {
      Alex: { total: 500, rows: [] },
      Sam: { total: 500, rows: [] },
      Shared: { total: 0, rows: [] },
    }
    const settlement = computeSettlement(report, { Alex: 750, Sam: 250 })
    expect(settlement[0].income).toBe(750)
    expect(settlement[0].pct).toBeCloseTo(0.75)
    expect(settlement[1].pct).toBeCloseTo(0.25)
  })

  it('pct values sum to 1.0', () => {
    const report = {
      Alex: { total: 600, rows: [] },
      Sam: { total: 400, rows: [] },
      Shared: { total: 100, rows: [] },
    }
    const settlement = computeSettlement(report, {})
    const total = settlement.reduce((s, r) => s + r.pct, 0)
    expect(total).toBeCloseTo(1.0)
  })

  it('owes uses classifier spend not income override', () => {
    const report = {
      Alex: { total: 500, rows: [] },
      Sam: { total: 500, rows: [] },
      Shared: { total: 200, rows: [] },
    }
    const settlement = computeSettlement(report, { Alex: 9000, Sam: 1000 })
    // Alex pct = 9000/10000 = 0.9; owes = 500 + 0.9 * 200 = 680
    expect(settlement[0].owes).toBeCloseTo(680)
  })

  it('handles zero personal spend without dividing by zero', () => {
    const report = {
      Alex: { total: 0, rows: [] },
      Sam: { total: 0, rows: [] },
      Shared: { total: 100, rows: [] },
    }
    const settlement = computeSettlement(report, {})
    expect(settlement[0].pct).toBe(0)
    expect(settlement[1].pct).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// fmt / pct
// ---------------------------------------------------------------------------

describe('fmt', () => {
  it('formats positive number as USD currency', () =>
    expect(fmt(1234.5)).toBe('$1,234.50'))
  it('formats zero', () => expect(fmt(0)).toBe('$0.00'))
  it('formats negative number', () => expect(fmt(-42)).toBe('-$42.00'))
})

describe('pct', () => {
  it('formats 0 as 0.00%', () => expect(pct(0)).toBe('0.00%'))
  it('formats 0.5 as 50.00%', () => expect(pct(0.5)).toBe('50.00%'))
  it('formats 1 as 100.00%', () => expect(pct(1)).toBe('100.00%'))
  it('formats fractional percentage', () => expect(pct(0.3333)).toBe('33.33%'))
})
