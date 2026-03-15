import { useState, useCallback, useRef, useEffect } from 'react'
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
  'Reference',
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


const OWNERS = ['Alex', 'Sam', 'Shared']

function buildReport(tableData, owners) {
  if (!tableData) return null

  const totals = Object.fromEntries(OWNERS.map((o) => [o, { total: 0, rows: [] }]))

  tableData.rows.forEach((row, i) => {
    const owner = owners[i]?.owner
    if (!OWNERS.includes(owner)) return
    if (row.Description?.trim().toUpperCase() === 'MOBILE PAYMENT - THANK YOU') return // Payments should not be included in the total
    const amount = Number(row.Amount)
    if (isNaN(amount)) return // Allowing negatives. Credits should be subtracted included in the total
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

const fmt = (n) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
const pct = (n) => (n * 100).toFixed(2) + '%'

function computeSettlement(report, incomeOverrides) {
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

function Report({ tableData, owners }) {
  const [incomeOverrides, setIncomeOverrides] = useState({ Alex: 12625, Sam: 11508 })

  const [editingIncome, setEditingIncome] = useState(null)
  const [incomeInputVal, setIncomeInputVal] = useState('')

  const pending = owners.some((o) => o?.status === 'pending')
  const report = buildReport(tableData, owners)
  const settlement = computeSettlement(report, incomeOverrides)

  const startEditIncome = (owner, currentIncome) => {
    setEditingIncome(owner)
    setIncomeInputVal(currentIncome.toFixed(2))
  }

  const commitEditIncome = (owner) => {
    const val = parseFloat(incomeInputVal)
    if (!isNaN(val) && val >= 0) {
      setIncomeOverrides((prev) => ({ ...prev, [owner]: val }))
    }
    setEditingIncome(null)
  }

  const downloadResults = () => {
    const wb = XLSX.utils.book_new()

    // Sheet 1: all classified rows with Owner column first
    const s1Headers = ['Owner', ...tableData.headers]
    const s1Rows = tableData.rows.map((row, i) => {
      const owner = owners[i]?.status === 'done' ? owners[i].owner : ''
      return [owner, ...tableData.headers.map((h) => row[h] ?? '')]
    })
    const sheet1 = XLSX.utils.aoa_to_sheet([s1Headers, ...s1Rows])
    sheet1['!cols'] = s1Headers.map((h) =>
      ({ wch: h === 'Owner' || h === 'Description' ? 24 : 16 })
    )
    XLSX.utils.book_append_sheet(wb, sheet1, 'Classified Results')

    // Sheet 2: Totals table + Settlement table
    const s2 = []

    s2.push(['Owner', 'Total', 'Transactions'])
    OWNERS.forEach((owner) => {
      s2.push([owner, report[owner].total, report[owner].rows.length])
    })

    s2.push([]) // blank separator row

    s2.push(['Owner', 'Income', '% of Total', 'Total Owes'])
    settlement.forEach(({ owner, income, pct: p, owes }) => {
      s2.push([owner, income, p, owes])
    })
    s2.push([
      'Total',
      settlement.reduce((sum, r) => sum + r.income, 0),
      settlement.reduce((sum, r) => sum + r.pct, 0),
      settlement.reduce((sum, r) => sum + r.owes, 0),
    ])

    const sheet2 = XLSX.utils.aoa_to_sheet(s2)

    // Format specific cells by row to avoid column bleed-over
    // Totals table: rows 1–3 (0-indexed), col 1 = Total amount
    ;[1, 2, 3].forEach((r) => {
      const addr = XLSX.utils.encode_cell({ r, c: 1 })
      if (sheet2[addr]?.t === 'n') sheet2[addr].z = '"$"#,##0.00'
    })
    // Settlement table: rows 6–8 (header at row 5, data at 6–7, total at 8), cols 1=Income, 2=Pct, 3=Owes
    ;[6, 7, 8].forEach((r) => {
      const currency = [1, 3]
      currency.forEach((c) => {
        const addr = XLSX.utils.encode_cell({ r, c })
        if (sheet2[addr]?.t === 'n') sheet2[addr].z = '"$"#,##0.00'
      })
      const pctAddr = XLSX.utils.encode_cell({ r, c: 2 })
      if (sheet2[pctAddr]?.t === 'n') sheet2[pctAddr].z = '0.00%'
    })
    sheet2['!cols'] = [{ wch: 14 }, { wch: 14 }, { wch: 12 }, { wch: 14 }]

    XLSX.utils.book_append_sheet(wb, sheet2, 'Summary')

    XLSX.writeFile(wb, 'payment-classifier-results.xlsx')
  }

  if (!tableData) {
    return <p className="report-empty">Upload and classify a spreadsheet to see the report.</p>
  }

  return (
    <div className="report">
      <div className="report-toolbar">
        {pending && <p className="report-notice">Classification in progress — totals will update as rows complete.</p>}
        <button className="btn btn-download" onClick={downloadResults} disabled={pending}>
          Download Results
        </button>
      </div>

      <div className="report-settlement">
        <h3>Settlement</h3>
        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Owner</th>
                <th>Income</th>
                <th>% of Total</th>
                <th>Total Owes</th>
              </tr>
            </thead>
            <tbody>
              {settlement.map(({ owner, income, pct: p, owes }) => (
                <tr key={owner}>
                  <td><span className={`owner-badge owner-${owner.toLowerCase()}`}>{owner}</span></td>
                  <td>
                    {editingIncome === owner ? (
                      <span className="income-edit-inline">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={incomeInputVal}
                          autoFocus
                          onChange={(e) => setIncomeInputVal(e.target.value)}
                          onBlur={() => commitEditIncome(owner)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitEditIncome(owner)
                            if (e.key === 'Escape') setEditingIncome(null)
                          }}
                        />
                      </span>
                    ) : (
                      <span className="income-cell">
                        {fmt(income)}
                        {incomeOverrides[owner] !== undefined && (
                          <span className="income-override-badge" title="Manually overridden">✎</span>
                        )}
                        <button
                          className="income-edit-btn"
                          onClick={() => startEditIncome(owner, income)}
                          title="Edit income"
                        >
                          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M11.5 2.5l2 2-8 8H3.5v-2l8-8z" />
                          </svg>
                        </button>
                      </span>
                    )}
                  </td>
                  <td>{pct(p)}</td>
                  <td><strong>{fmt(owes)}</strong></td>
                </tr>
              ))}
              <tr className="settlement-total-row">
                <td><strong>Total</strong></td>
                <td><strong>{fmt(settlement.reduce((s, r) => s + r.income, 0))}</strong></td>
                <td><strong>{pct(settlement.reduce((s, r) => s + r.pct, 0))}</strong></td>
                <td><strong>{fmt(settlement.reduce((s, r) => s + r.owes, 0))}</strong></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="report-cards">
        {OWNERS.map((owner) => (
          <div key={owner} className={`report-card report-card-${owner.toLowerCase()}`}>
            <div className="report-card-label">{owner}</div>
            <div className="report-card-total">
              ${report[owner].total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
            <div className="report-card-count">{report[owner].rows.length} transaction{report[owner].rows.length !== 1 ? 's' : ''}</div>
          </div>
        ))}
      </div>
      <div className="report-breakdown">
        {OWNERS.map((owner) => report[owner].rows.length > 0 && (
          <div key={owner} className="report-section">
            <h3>{owner}</h3>
            <div className="table-wrapper">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Description</th>
                    <th>Amount</th>
                    <th>Category</th>
                  </tr>
                </thead>
                <tbody>
                  {report[owner].rows.map((row, i) => (
                    <tr key={i}>
                      <td>{row.Date}</td>
                      <td>{row.Description}</td>
                      <td>${Number(row.Amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                      <td>{row.Category}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function RowErrorPanel({ owners, tableData }) {
  const [open, setOpen] = useState(false)
  const rowErrors = owners
    .map((o, i) => o.status === 'error' ? { index: i, error: o.error } : null)
    .filter(Boolean)

  if (rowErrors.length === 0) return null

  return (
    <div className="row-error-panel">
      <button className="row-error-toggle" onClick={() => setOpen((v) => !v)}>
        <span className="row-error-count">{rowErrors.length} row{rowErrors.length > 1 ? 's' : ''} failed to classify</span>
        <span className="row-error-chevron">{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <ul className="row-error-list">
          {rowErrors.map(({ index, error }) => (
            <li key={index}>
              <span className="row-error-label">Row {index + 2}</span>
              {tableData?.rows[index]?.Description && (
                <span className="row-error-desc">{tableData.rows[index].Description}</span>
              )}
              <span className="row-error-msg">{error ?? 'Unknown error'}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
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

const STORAGE_KEY = 'payment-classifier-session'

function loadSession() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const { fileName, tableData, owners } = JSON.parse(raw)
    // Any owner that was mid-flight when the page closed can't be resumed
    const restoredOwners = owners.map((o) =>
      o.status === 'pending' ? { status: 'error', error: 'Classification interrupted — re-upload to retry.' } : o
    )
    return { fileName, tableData, owners: restoredOwners }
  } catch {
    return null
  }
}

function saveSession(fileName, tableData, owners) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ fileName, tableData, owners }))
  } catch {
    // Storage quota exceeded — silently ignore
  }
}

export default function App() {
  const session = loadSession()
  const [tableData, setTableData] = useState(session?.tableData ?? null)
  const [fileName, setFileName] = useState(session?.fileName ?? null)
  const [error, setError] = useState(null)
  const [validationErrors, setValidationErrors] = useState([])
  const [dragging, setDragging] = useState(false)
  const [owners, setOwners] = useState(session?.owners ?? [])
  const [classificationError, setClassificationError] = useState(null)
  const [editingIndex, setEditingIndex] = useState(null)
  const [tab, setTab] = useState('classifier')
  const [insertState, setInsertState] = useState(null) // null | 'loading' | { inserted, skipped } | { error }
  const abortRef = useRef(null)

  // Persist session whenever table data or owners change
  useEffect(() => {
    if (tableData && fileName) saveSession(fileName, tableData, owners)
  }, [fileName, tableData, owners])

  const classifyRows = useCallback(async (rows) => {
    if (abortRef.current) abortRef.current.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setClassificationError(null)
    setOwners(rows.map(() => ({ status: 'pending' })))

    await Promise.all(rows.map(async (row, index) => {
      try {
        const response = await fetchWithRetry('/api/classify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rows: [row] }),
          signal: controller.signal,
        })
        const [result] = await response.json()
        setOwners((prev) => {
          const next = [...prev]
          next[index] = {
            status: 'done',
            owner: result.suggested_category,
            confidence: result.confidence,
            reasoning: result.reasoning,
          }
          return next
        })
      } catch (err) {
        if (err.name === 'AbortError') return
        setOwners((prev) => {
          const next = [...prev]
          next[index] = { status: 'error', error: err.message }
          return next
        })
      }
    }))
  }, [])

  const handleFile = useCallback(async (file) => {
    setError(null)
    setValidationErrors([])
    setClassificationError(null)
    setTableData(null)
    setOwners([])
    localStorage.removeItem(STORAGE_KEY)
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

  const handleInsert = useCallback(async () => {
    if (!tableData) return
    setInsertState('loading')
    const rows = tableData.rows
      .map((row, i) => owners[i]?.status === 'done' ? { row, owner: owners[i].owner } : null)
      .filter(Boolean)
    try {
      const response = await fetchWithRetry('/api/insert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows }),
      })
      const result = await response.json()
      setInsertState(result)
    } catch (err) {
      setInsertState({ error: err.message })
    }
  }, [tableData, owners])

  const handleEditSave = useCallback((index, newOwner) => {
    setOwners((prev) => {
      const next = [...prev]
      next[index] = { ...next[index], owner: newOwner, status: 'done', manualOverride: true }
      return next
    })
    setEditingIndex(null)
  }, [])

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
        <nav className="tabs">
          <button className={tab === 'classifier' ? 'active' : ''} onClick={() => setTab('classifier')}>Classifier</button>
          <button className={tab === 'report' ? 'active' : ''} onClick={() => setTab('report')}>Report</button>
        </nav>
      </header>

      {tab === 'report' && <Report tableData={tableData} owners={owners} />}

      {tab === 'classifier' && <>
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

        {classificationError && (
          <div className="error classification-error">
            <strong>Classification failed</strong>
            <p>{classificationError}</p>
          </div>
        )}

        {tableData && (
          <div className="results">
            <div className="results-header">
              <span className="file-name">{fileName}</span>
              <span className="row-count">{tableData.rows.length} rows &middot; {tableData.headers.length} columns</span>
              <span className="insert-actions">
                {insertState === 'loading' ? (
                  <span className="insert-status">Inserting…</span>
                ) : insertState?.error ? (
                  <span className="insert-status insert-status-error">{insertState.error}</span>
                ) : insertState ? (
                  <span className="insert-status insert-status-ok">{insertState.inserted} inserted, {insertState.skipped} skipped</span>
                ) : null}
                <button
                  className="btn btn-insert"
                  onClick={handleInsert}
                  disabled={insertState === 'loading' || owners.every((o) => o?.status !== 'done')}
                >
                  Insert to DB
                </button>
              </span>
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
                      {editingIndex === i ? (
                        <span className="owner-edit-inline">
                          <select
                            autoFocus
                            defaultValue={owners[i]?.owner ?? 'Shared'}
                            onKeyDown={(e) => e.key === 'Escape' && setEditingIndex(null)}
                            onChange={(e) => handleEditSave(i, e.target.value)}
                          >
                            <option>Alex</option>
                            <option>Sam</option>
                            <option>Shared</option>
                          </select>
                          <button className="owner-edit-cancel" onClick={() => setEditingIndex(null)} title="Cancel">✕</button>
                        </span>
                      ) : (
                        <span className="owner-cell">
                          {owners[i] ? <OwnerBadge entry={owners[i]} /> : <span className="owner-spinner" />}
                          {owners[i]?.status === 'done' && (
                            <button className="owner-edit-btn" onClick={() => setEditingIndex(i)} title="Override">
                              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M11.5 2.5l2 2-8 8H3.5v-2l8-8z" />
                              </svg>
                            </button>
                          )}
                        </span>
                      )}
                    </td>
                    {tableData.headers.map((h) => (
                      <td key={h}>{row[h] ?? ''}</td>
                    ))}
                  </tr>
                ))}
                </tbody>
              </table>
            </div>
            <RowErrorPanel owners={owners} tableData={tableData} />
          </div>
        )}
      </>}
    </div>
  )
}
