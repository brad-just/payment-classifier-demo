import { useState, useCallback, useRef, useEffect } from 'react'
import ExcelJS from 'exceljs'
import './App.css'
import {
  OWNERS,
  STORAGE_KEY,
  buildReport,
  computeSettlement,
  fetchWithRetry,
  fmt,
  loadSession,
  normalizeData,
  parseFile,
  pct,
  saveSession,
  validateData,
} from './utils.js'

export function OwnerBadge({ entry }) {
  if (entry.status === 'pending') {
    return <span className="owner-spinner" aria-label="Classifying…" />
  }
  if (entry.status === 'error') {
    return (
      <span className="owner-badge owner-error" title={entry.error}>
        Error
      </span>
    )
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

export function RowErrorPanel({ owners, tableData }) {
  const [open, setOpen] = useState(false)
  const rowErrors = owners
    .map((o, i) => (o.status === 'error' ? { index: i, error: o.error } : null))
    .filter(Boolean)

  if (rowErrors.length === 0) return null

  return (
    <div className="row-error-panel">
      <button className="row-error-toggle" onClick={() => setOpen((v) => !v)}>
        <span className="row-error-count">
          {rowErrors.length} row{rowErrors.length > 1 ? 's' : ''} failed to classify
        </span>
        <span className="row-error-chevron">{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <ul className="row-error-list">
          {rowErrors.map(({ index, error }) => (
            <li key={index}>
              <span className="row-error-label">Row {index + 2}</span>
              {tableData?.rows[index]?.Description && (
                <span className="row-error-desc">
                  {tableData.rows[index].Description}
                </span>
              )}
              <span className="row-error-msg">{error ?? 'Unknown error'}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function Report({ tableData, owners }) {
  const [incomeOverrides, setIncomeOverrides] = useState({
    Alex: 12625,
    Sam: 11508,
  })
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

  const downloadResults = async () => {
    const workbook = new ExcelJS.Workbook()

    // Sheet 1: all classified rows with Owner column first
    const s1Headers = ['Owner', ...tableData.headers]
    const s1Rows = tableData.rows.map((row, i) => {
      const owner = owners[i]?.status === 'done' ? owners[i].owner : ''
      return [owner, ...tableData.headers.map((h) => row[h] ?? '')]
    })
    const sheet1 = workbook.addWorksheet('Classified Results')
    sheet1.addRows([s1Headers, ...s1Rows])
    s1Headers.forEach((h, i) => {
      sheet1.getColumn(i + 1).width = h === 'Owner' || h === 'Description' ? 24 : 16
    })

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

    const sheet2 = workbook.addWorksheet('Summary')
    sheet2.addRows(s2)

    // Format specific cells by row to avoid column bleed-over.
    // ExcelJS uses 1-indexed rows/cols; s2 array row 0 = sheet row 1.
    // Totals table data: sheet rows 2–4, col 2 = Total amount
    ;[2, 3, 4].forEach((r) => {
      const cell = sheet2.getCell(r, 2)
      if (typeof cell.value === 'number') cell.numFmt = '"$"#,##0.00'
    })
    // Settlement table data: sheet rows 7–9 (header at row 6), cols 2=Income, 4=Owes, 3=Pct
    ;[7, 8, 9].forEach((r) => {
      ;[2, 4].forEach((c) => {
        const cell = sheet2.getCell(r, c)
        if (typeof cell.value === 'number') cell.numFmt = '"$"#,##0.00'
      })
      const pctCell = sheet2.getCell(r, 3)
      if (typeof pctCell.value === 'number') pctCell.numFmt = '0.00%'
    })
    ;[14, 14, 12, 14].forEach((w, i) => {
      sheet2.getColumn(i + 1).width = w
    })

    const buffer = await workbook.xlsx.writeBuffer()
    const blob = new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'payment-classifier-results.xlsx'
    a.click()
    URL.revokeObjectURL(url)
  }

  if (!tableData) {
    return (
      <p className="report-empty">
        Upload and classify a spreadsheet to see the report.
      </p>
    )
  }

  return (
    <div className="report">
      <div className="report-toolbar">
        {pending && (
          <p className="report-notice">
            Classification in progress — totals will update as rows complete.
          </p>
        )}
        <button
          className="btn btn-download"
          onClick={downloadResults}
          disabled={pending}
        >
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
                  <td>
                    <span className={`owner-badge owner-${owner.toLowerCase()}`}>
                      {owner}
                    </span>
                  </td>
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
                          <span
                            className="income-override-badge"
                            title="Manually overridden"
                          >
                            ✎
                          </span>
                        )}
                        <button
                          className="income-edit-btn"
                          onClick={() => startEditIncome(owner, income)}
                          title="Edit income"
                        >
                          <svg
                            viewBox="0 0 16 16"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.5"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              d="M11.5 2.5l2 2-8 8H3.5v-2l8-8z"
                            />
                          </svg>
                        </button>
                      </span>
                    )}
                  </td>
                  <td>{pct(p)}</td>
                  <td>
                    <strong>{fmt(owes)}</strong>
                  </td>
                </tr>
              ))}
              <tr className="settlement-total-row">
                <td>
                  <strong>Total</strong>
                </td>
                <td>
                  <strong>{fmt(settlement.reduce((s, r) => s + r.income, 0))}</strong>
                </td>
                <td>
                  <strong>{pct(settlement.reduce((s, r) => s + r.pct, 0))}</strong>
                </td>
                <td>
                  <strong>{fmt(settlement.reduce((s, r) => s + r.owes, 0))}</strong>
                </td>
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
              $
              {report[owner].total.toLocaleString('en-US', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
            </div>
            <div className="report-card-count">
              {report[owner].rows.length} transaction
              {report[owner].rows.length !== 1 ? 's' : ''}
            </div>
          </div>
        ))}
      </div>
      <div className="report-breakdown">
        {OWNERS.map(
          (owner) =>
            report[owner].rows.length > 0 && (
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
                          <td>
                            $
                            {Number(row.Amount).toLocaleString('en-US', {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </td>
                          <td>{row.Category}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )
        )}
      </div>
    </div>
  )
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

    await Promise.all(
      rows.map(async (row, index) => {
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
      })
    )
  }, [])

  const handleFile = useCallback(
    async (file) => {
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
    },
    [classifyRows]
  )

  const handleInsert = useCallback(async () => {
    if (!tableData) return
    setInsertState('loading')
    const rows = tableData.rows
      .map((row, i) =>
        owners[i]?.status === 'done' ? { row, owner: owners[i].owner } : null
      )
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
      next[index] = {
        ...next[index],
        owner: newOwner,
        status: 'done',
        manualOverride: true,
      }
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
          <button
            className={tab === 'classifier' ? 'active' : ''}
            onClick={() => setTab('classifier')}
          >
            Classifier
          </button>
          <button
            className={tab === 'report' ? 'active' : ''}
            onClick={() => setTab('report')}
          >
            Report
          </button>
        </nav>
      </header>

      {tab === 'report' && <Report tableData={tableData} owners={owners} />}

      {tab === 'classifier' && (
        <>
          <div
            className={`drop-zone ${dragging ? 'dragging' : ''}`}
            onDragOver={(e) => {
              e.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
          >
            <svg
              className="upload-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5"
              />
            </svg>
            <p>Drag &amp; drop your file here, or</p>
            <label className="btn">
              Browse file
              <input
                type="file"
                accept=".csv,.xlsx,.xls"
                onChange={onInputChange}
                hidden
              />
            </label>
            <p className="hint">.csv, .xlsx, .xls supported</p>
          </div>

          {error && <div className="error">{error}</div>}

          {validationErrors.length > 0 && (
            <div className="error validation-errors">
              <strong>Validation failed</strong>
              <ul>
                {validationErrors.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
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
                <span className="row-count">
                  {tableData.rows.length} rows &middot; {tableData.headers.length}{' '}
                  columns
                </span>
                <span className="insert-actions">
                  {insertState === 'loading' ? (
                    <span className="insert-status">Inserting…</span>
                  ) : insertState?.error ? (
                    <span className="insert-status insert-status-error">
                      {insertState.error}
                    </span>
                  ) : insertState ? (
                    <span className="insert-status insert-status-ok">
                      {insertState.inserted} inserted, {insertState.skipped} skipped
                    </span>
                  ) : null}
                  <button
                    className="btn btn-insert"
                    onClick={handleInsert}
                    disabled={
                      insertState === 'loading' ||
                      owners.every((o) => o?.status !== 'done')
                    }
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
                      {tableData.headers.map((h) => (
                        <th key={h}>{h}</th>
                      ))}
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
                                onKeyDown={(e) =>
                                  e.key === 'Escape' && setEditingIndex(null)
                                }
                                onChange={(e) => handleEditSave(i, e.target.value)}
                              >
                                <option>Alex</option>
                                <option>Sam</option>
                                <option>Shared</option>
                              </select>
                              <button
                                className="owner-edit-cancel"
                                onClick={() => setEditingIndex(null)}
                                title="Cancel"
                              >
                                ✕
                              </button>
                            </span>
                          ) : (
                            <span className="owner-cell">
                              {owners[i] ? (
                                <OwnerBadge entry={owners[i]} />
                              ) : (
                                <span className="owner-spinner" />
                              )}
                              {owners[i]?.status === 'done' && (
                                <button
                                  className="owner-edit-btn"
                                  onClick={() => setEditingIndex(i)}
                                  title="Override"
                                >
                                  <svg
                                    viewBox="0 0 16 16"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="1.5"
                                  >
                                    <path
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      d="M11.5 2.5l2 2-8 8H3.5v-2l8-8z"
                                    />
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
        </>
      )}
    </div>
  )
}
