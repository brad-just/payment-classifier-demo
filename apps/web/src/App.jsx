import { useState, useCallback, useRef } from 'react'
import Papa from 'papaparse'
import * as XLSX from 'xlsx'
import './App.css'

const REQUIRED_FIELDS = [
  'Date',
  'Description',
  'Card_Member',
  'Amount',
  'Appears_On_Your_Statement_As',
  'Address',
  'City_State',
  'Zip_Code',
  'Country',
  'Category',
]

const STRING_FIELDS = new Set([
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

function isValidDate(value) {
  if (value === null || value === undefined || value === '') return false
  if (value instanceof Date) return !isNaN(value.getTime())
  const d = new Date(value)
  return !isNaN(d.getTime())
}

function isValidAmount(value) {
  if (value === null || value === undefined || value === '') return false
  return !isNaN(Number(value))
}

function validateData({ headers, rows }) {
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
      rowErrors.push(`Row ${rowNum}: "Amount" is not a valid number (got "${row['Amount']}")`)
    }
    for (const field of STRING_FIELDS) {
      const val = row[field]
      if (val !== undefined && val !== null && typeof val !== 'string' && typeof val !== 'number') {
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

function normalizeKey(key) {
  return key.replace(/[\s/]+/g, '_')
}

function normalizeData({ headers, rows }) {
  const normalizedHeaders = headers.map(normalizeKey)
  const normalizedRows = rows.map((row) =>
    Object.fromEntries(Object.entries(row).map(([k, v]) => [normalizeKey(k), v]))
  )
  return { headers: normalizedHeaders, rows: normalizedRows }
}

function parseFile(file) {
  return new Promise((resolve, reject) => {
    const ext = file.name.split('.').pop().toLowerCase()

    if (ext === 'csv') {
      Papa.parse(file, {
        header: true,
        skipEmptyLines: true,
        complete: (result) => resolve({ headers: result.meta.fields, rows: result.data }),
        error: reject,
      })
    } else if (ext === 'xlsx' || ext === 'xls') {
      const reader = new FileReader()
      reader.onload = (e) => {
        const workbook = XLSX.read(e.target.result, { type: 'array' })
        const sheet = workbook.Sheets[workbook.SheetNames[0]]
        const data = XLSX.utils.sheet_to_json(sheet, { defval: '' })
        const headers = data.length > 0 ? Object.keys(data[0]) : []
        resolve({ headers, rows: data })
      }
      reader.onerror = reject
      reader.readAsArrayBuffer(file)
    } else {
      reject(new Error('Unsupported file type. Please upload a .csv, .xlsx, or .xls file.'))
    }
  })
}

async function fetchWithRetry(url, options, maxRetries = 2) {
  let lastError
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(url, options)
      if (!response.ok) throw new Error(`Server error: ${response.status}`)
      return response
    } catch (err) {
      if (err.name === 'AbortError') throw err
      lastError = err
      if (attempt < maxRetries) await new Promise((r) => setTimeout(r, 500 * (attempt + 1)))
    }
  }
  throw lastError
}

// Parse a raw SSE buffer into discrete { event, data } objects
function parseSseChunk(buffer) {
  const events = []
  const blocks = buffer.split(/\n\n/)
  const remaining = blocks.pop() // last block may be incomplete
  for (const block of blocks) {
    const lines = block.split('\n')
    let event = 'message'
    let data = ''
    for (const line of lines) {
      if (line.startsWith('event: ')) event = line.slice(7)
      else if (line.startsWith('data: ')) data = line.slice(6)
    }
    if (data) events.push({ event, data })
  }
  return { events, remaining }
}

function OwnerBadge({ entry }) {
  if (entry.status === 'pending') {
    return <span className="owner-spinner" aria-label="Classifying…" />
  }
  if (entry.status === 'error') {
    return <span className="owner-badge owner-error" title={entry.error}>Error</span>
  }
  const owner = entry.owner
  return (
    <span
      className={`owner-badge owner-${owner.toLowerCase()}`}
      title={`${entry.confidence} confidence — ${entry.reasoning}`}
    >
      {owner}
    </span>
  )
}

export default function App() {
  const [tableData, setTableData] = useState(null)
  const [fileName, setFileName] = useState(null)
  const [error, setError] = useState(null)
  const [validationErrors, setValidationErrors] = useState([])
  const [dragging, setDragging] = useState(false)
  const [owners, setOwners] = useState([])
  const abortRef = useRef(null)

  const classifyRows = useCallback(async (rows) => {
    // Cancel any in-flight classification from a previous upload
    if (abortRef.current) abortRef.current.abort()
    const controller = new AbortController()
    abortRef.current = controller

    // Initialise all rows as pending
    setOwners(rows.map(() => ({ status: 'pending' })))

    try {
      const response = await fetchWithRetry('/api/classify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows }),
        signal: controller.signal,
      })

      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break

        buffer += decoder.decode(value, { stream: true })
        const { events, remaining } = parseSseChunk(buffer)
        buffer = remaining

        for (const { event, data } of events) {
          if (event === 'result') {
            const result = JSON.parse(data)
            setOwners((prev) => {
              const next = [...prev]
              next[result.row_index] = {
                status: 'done',
                owner: result.suggested_category,
                confidence: result.confidence,
                reasoning: result.reasoning,
              }
              return next
            })
          } else if (event === 'error') {
            const result = JSON.parse(data)
            setOwners((prev) => {
              const next = [...prev]
              next[result.row_index] = { status: 'error', error: result.error }
              return next
            })
          }
        }
      }
    } catch (err) {
      if (err.name !== 'AbortError') {
        setOwners((prev) => prev.map((o) => o.status === 'pending' ? { status: 'error', error: err.message } : o))
      }
    }
  }, [])

  const handleFile = useCallback(async (file) => {
    setError(null)
    setValidationErrors([])
    setTableData(null)
    setOwners([])
    try {
      const result = normalizeData(await parseFile(file))
      const errors = validateData(result)
      if (errors.length > 0) {
        setValidationErrors(errors)
        return
      }
      setFileName(file.name)
      setTableData(result)
      classifyRows(result.rows)
    } catch (err) {
      setError(err.message)
    }
  }, [classifyRows])

  const onInputChange = (e) => {
    if (e.target.files[0]) handleFile(e.target.files[0])
    e.target.value = ''
  }

  const onDrop = (e) => {
    e.preventDefault()
    setDragging(false)
    if (e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0])
  }

  return (
    <div className="app">
      <header>
        <h1>Payment Classifier</h1>
        <p>Upload a CSV or spreadsheet to view its contents</p>
      </header>

      <div
        className={`drop-zone ${dragging ? 'dragging' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <svg className="upload-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
        </svg>
        <p>Drag &amp; drop your file here, or</p>
        <label className="btn">
          Browse file
          <input type="file" accept=".csv,.xlsx,.xls" onChange={onInputChange} hidden />
        </label>
        <p className="hint">.csv, .xlsx, .xls supported</p>
      </div>

      {error && <div className="error">{error}</div>}

      {validationErrors.length > 0 && (
        <div className="error validation-errors">
          <strong>Validation failed</strong>
          <ul>
            {validationErrors.map((e, i) => <li key={i}>{e}</li>)}
          </ul>
        </div>
      )}

      {tableData && (
        <div className="results">
          <div className="results-header">
            <span className="file-name">{fileName}</span>
            <span className="row-count">{tableData.rows.length} rows &middot; {tableData.headers.length} columns</span>
          </div>
          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th className="owner-col">Owner</th>
                  {tableData.headers.map((h) => <th key={h}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {tableData.rows.map((row, i) => (
                  <tr key={i}>
                    <td className="owner-col">
                      {owners[i] ? <OwnerBadge entry={owners[i]} /> : <span className="owner-spinner" />}
                    </td>
                    {tableData.headers.map((h) => (
                      <td key={h}>{row[h] ?? ''}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
