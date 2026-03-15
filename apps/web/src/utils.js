import ExcelJS from 'exceljs'

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

export const REQUIRED_FIELDS = [
  'Date',
  'Description',
  'Card_Member',
  'Amount',
  'Appears_On_Your_Statement_As',
  'Address',
  'City_State',
  'Zip_Code',
  'Country',
  'Reference',
  'Category',
]

export const STRING_FIELDS = new Set([
  'Description',
  'Card_Member',
  'Account_Number',
  'Extended_Details',
  'Appears_On_Your_Statement_As',
  'Address',
  'City_State',
  'Zip_Code',
  'Country',
  'Reference',
  'Category',
])

export function isValidDate(value) {
  if (value === null || value === undefined || value === '') return false
  if (value instanceof Date) return !isNaN(value.getTime())
  const d = new Date(value)
  return !isNaN(d.getTime())
}

export function isValidAmount(value) {
  if (value === null || value === undefined || value === '') return false
  return !isNaN(Number(value))
}

export function validateData({ headers, rows }) {
  const errors = []

  const missing = REQUIRED_FIELDS.filter((f) => !headers.includes(f))
  if (missing.length > 0) {
    errors.push(`Missing required column(s): ${missing.join(', ')}`)
    return errors
  }

  const rowErrors = []
  rows.forEach((row, i) => {
    const rowNum = i + 2
    if (!isValidDate(row['Date'])) {
      rowErrors.push(`Row ${rowNum}: "Date" is not a valid date (got "${row['Date']}")`)
    }
    if (!isValidAmount(row['Amount'])) {
      rowErrors.push(
        `Row ${rowNum}: "Amount" is not a valid number (got "${row['Amount']}")`
      )
    }
    for (const field of STRING_FIELDS) {
      const val = row[field]
      if (
        val !== undefined &&
        val !== null &&
        typeof val !== 'string' &&
        typeof val !== 'number'
      ) {
        rowErrors.push(`Row ${rowNum}: "${field}" has an unexpected type`)
      }
    }
  })

  errors.push(...rowErrors.slice(0, 10))
  if (rowErrors.length > 10) {
    errors.push(`...and ${rowErrors.length - 10} more row error(s)`)
  }

  return errors
}

// ---------------------------------------------------------------------------
// Normalization
// ---------------------------------------------------------------------------

export function normalizeKey(key) {
  return key.replace(/[\s/]+/g, '_')
}

export function normalizeData({ headers, rows }) {
  const normalizedHeaders = headers.map(normalizeKey)
  const normalizedRows = rows.map((row) =>
    Object.fromEntries(Object.entries(row).map(([k, v]) => [normalizeKey(k), v]))
  )
  return { headers: normalizedHeaders, rows: normalizedRows }
}

// ---------------------------------------------------------------------------
// File parsing
// ---------------------------------------------------------------------------

export function parseFile(file) {
  return new Promise((resolve, reject) => {
    const ext = file.name.split('.').pop().toLowerCase()

    if (ext === 'csv') {
      import('papaparse').then(({ default: Papa }) => {
        Papa.parse(file, {
          header: true,
          skipEmptyLines: true,
          complete: (result) =>
            resolve({ headers: result.meta.fields, rows: result.data }),
          error: reject,
        })
      })
    } else if (ext === 'xlsx' || ext === 'xls') {
      const reader = new FileReader()
      reader.onload = async (e) => {
        try {
          const workbook = new ExcelJS.Workbook()
          await workbook.xlsx.load(e.target.result)
          const sheet = workbook.worksheets[0]
          const headers = sheet
            .getRow(1)
            .values.slice(1)
            .map((v) => String(v ?? ''))
          const rows = []
          sheet.eachRow((row, rowNum) => {
            if (rowNum === 1) return
            const obj = {}
            headers.forEach((h, i) => {
              const cell = row.getCell(i + 1)
              const v = cell.value
              if (v === null || v === undefined) {
                obj[h] = ''
              } else if (typeof v === 'object' && 'result' in v) {
                obj[h] = v.result ?? '' // formula cell — use computed result
              } else if (typeof v === 'object' && 'richText' in v) {
                obj[h] = v.richText.map((r) => r.text).join('') // rich text
              } else {
                obj[h] = v
              }
            })
            rows.push(obj)
          })
          resolve({ headers, rows })
        } catch (err) {
          reject(err)
        }
      }
      reader.onerror = reject
      reader.readAsArrayBuffer(file)
    } else {
      reject(
        new Error('Unsupported file type. Please upload a .csv, .xlsx, or .xls file.')
      )
    }
  })
}

// ---------------------------------------------------------------------------
// Fetch with retry
// ---------------------------------------------------------------------------

export async function fetchWithRetry(url, options, maxRetries = 2) {
  let lastError
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(url, options)
      if (!response.ok) throw new Error(`Server error: ${response.status}`)
      return response
    } catch (err) {
      if (err.name === 'AbortError') throw err
      lastError = err
      if (attempt < maxRetries)
        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)))
    }
  }
  throw lastError
}

// ---------------------------------------------------------------------------
// Report / settlement calculations
// ---------------------------------------------------------------------------

export const OWNERS = ['Alex', 'Sam', 'Shared']

export function buildReport(tableData, owners) {
  if (!tableData) return null

  const totals = Object.fromEntries(OWNERS.map((o) => [o, { total: 0, rows: [] }]))

  tableData.rows.forEach((row, i) => {
    const owner = owners[i]?.owner
    if (!OWNERS.includes(owner)) return
    if (row.Description?.trim().toUpperCase() === 'MOBILE PAYMENT - THANK YOU') return
    const amount = Number(row.Amount)
    if (isNaN(amount)) return
    totals[owner].total += amount
    totals[owner].rows.push(row)
  })

  const personal = totals['Alex'].total + totals['Sam'].total
  const shared = totals['Shared'].total

  const settlement = ['Alex', 'Sam'].map((owner) => {
    const income = totals[owner].total
    const pct = personal > 0 ? income / personal : 0
    const owes = income + pct * shared
    return { owner, income, pct, owes }
  })

  return { ...totals, settlement }
}

export function computeSettlement(report, incomeOverrides) {
  if (!report) return []
  const alex = incomeOverrides['Alex'] ?? report['Alex'].total
  const sam = incomeOverrides['Sam'] ?? report['Sam'].total
  const shared = report['Shared'].total
  const personal = alex + sam
  return ['Alex', 'Sam'].map((owner) => {
    const income = owner === 'Alex' ? alex : sam
    const p = personal > 0 ? income / personal : 0
    const classifierSpend = report[owner].total
    const owes = classifierSpend + p * shared
    return { owner, income, pct: p, owes }
  })
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

export const fmt = (n) =>
  n.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
export const pct = (n) => (n * 100).toFixed(2) + '%'

// ---------------------------------------------------------------------------
// Session persistence
// ---------------------------------------------------------------------------

const STORAGE_KEY = 'payment-classifier-session'

export function loadSession() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const { fileName, tableData, owners } = JSON.parse(raw)
    const restoredOwners = owners.map((o) =>
      o.status === 'pending'
        ? { status: 'error', error: 'Classification interrupted — re-upload to retry.' }
        : o
    )
    return { fileName, tableData, owners: restoredOwners }
  } catch {
    return null
  }
}

export function saveSession(fileName, tableData, owners) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ fileName, tableData, owners }))
  } catch {
    // Storage quota exceeded — silently ignore
  }
}

export { STORAGE_KEY }
