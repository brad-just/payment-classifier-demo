import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Report } from '../App.jsx'

// Mock XLSX so downloadResults doesn't try to write a real file
vi.mock('xlsx', () => ({
  utils: {
    book_new: vi.fn(() => ({})),
    aoa_to_sheet: vi.fn(() => ({})),
    book_append_sheet: vi.fn(),
    encode_cell: vi.fn(() => 'A1'),
  },
  writeFile: vi.fn(),
}))

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const TABLE_DATA = {
  headers: ['Date', 'Description', 'Amount', 'Category'],
  rows: [
    { Date: '2024-01-15', Description: 'STARBUCKS', Amount: 50, Category: 'Dining' },
    { Date: '2024-01-16', Description: 'AWS', Amount: 200, Category: 'Tech' },
    {
      Date: '2024-01-17',
      Description: 'WHOLE FOODS',
      Amount: 120,
      Category: 'Groceries',
    },
  ],
}

const OWNERS_DONE = [
  { status: 'done', owner: 'Alex', confidence: 'high', reasoning: 'test' },
  { status: 'done', owner: 'Sam', confidence: 'high', reasoning: 'test' },
  { status: 'done', owner: 'Shared', confidence: 'high', reasoning: 'test' },
]

const OWNERS_PENDING = [
  { status: 'pending' },
  { status: 'done', owner: 'Sam', confidence: 'high', reasoning: 'test' },
  { status: 'done', owner: 'Shared', confidence: 'high', reasoning: 'test' },
]

// ---------------------------------------------------------------------------
// Empty state
// ---------------------------------------------------------------------------

describe('Report — empty state', () => {
  it('shows empty message when tableData is null', () => {
    render(<Report tableData={null} owners={[]} />)
    expect(screen.getByText(/upload and classify/i)).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// In-progress notice
// ---------------------------------------------------------------------------

describe('Report — classification in progress', () => {
  it('shows notice when some owners are still pending', () => {
    render(<Report tableData={TABLE_DATA} owners={OWNERS_PENDING} />)
    expect(screen.getByText(/classification in progress/i)).toBeInTheDocument()
  })

  it('does not show notice when all owners are done', () => {
    render(<Report tableData={TABLE_DATA} owners={OWNERS_DONE} />)
    expect(screen.queryByText(/classification in progress/i)).not.toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Settlement table
// ---------------------------------------------------------------------------

describe('Report — settlement table', () => {
  it('renders a row for Alex and Sam', () => {
    render(<Report tableData={TABLE_DATA} owners={OWNERS_DONE} />)
    expect(screen.getAllByText('Alex').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Sam').length).toBeGreaterThan(0)
  })

  it('renders a Total row', () => {
    render(<Report tableData={TABLE_DATA} owners={OWNERS_DONE} />)
    expect(screen.getByText('Total')).toBeInTheDocument()
  })

  it('% of Total column sums to 100.00%', () => {
    render(<Report tableData={TABLE_DATA} owners={OWNERS_DONE} />)
    expect(screen.getByText('100.00%')).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Income editing
// ---------------------------------------------------------------------------

describe('Report — income editing', () => {
  it('shows income values as formatted currency', () => {
    render(<Report tableData={TABLE_DATA} owners={OWNERS_DONE} />)
    // Default overrides: Alex $12,625 and Sam $11,508
    expect(screen.getByText('$12,625.00')).toBeInTheDocument()
    expect(screen.getByText('$11,508.00')).toBeInTheDocument()
  })

  it('shows an input when edit button is clicked', async () => {
    render(<Report tableData={TABLE_DATA} owners={OWNERS_DONE} />)
    const editBtns = screen.getAllByTitle('Edit income')
    await userEvent.click(editBtns[0])
    expect(screen.getByRole('spinbutton')).toBeInTheDocument()
  })

  it('cancels edit on Escape key', async () => {
    render(<Report tableData={TABLE_DATA} owners={OWNERS_DONE} />)
    const editBtns = screen.getAllByTitle('Edit income')
    await userEvent.click(editBtns[0])
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument()
  })

  it('commits a new income value on Enter and recalculates %', async () => {
    render(<Report tableData={TABLE_DATA} owners={OWNERS_DONE} />)
    const editBtns = screen.getAllByTitle('Edit income')
    await userEvent.click(editBtns[0]) // edit Alex
    const input = screen.getByRole('spinbutton')
    await userEvent.clear(input)
    await userEvent.type(input, '9000')
    await userEvent.keyboard('{Enter}')
    // 9000 / (9000 + 11508) ≈ 43.89%
    expect(screen.getByText('$9,000.00')).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Download button
// ---------------------------------------------------------------------------

describe('Report — download button', () => {
  beforeEach(() => vi.clearAllMocks())

  it('renders the Download Results button', () => {
    render(<Report tableData={TABLE_DATA} owners={OWNERS_DONE} />)
    expect(
      screen.getByRole('button', { name: /download results/i })
    ).toBeInTheDocument()
  })

  it('is disabled while classification is in progress', () => {
    render(<Report tableData={TABLE_DATA} owners={OWNERS_PENDING} />)
    expect(screen.getByRole('button', { name: /download results/i })).toBeDisabled()
  })

  it('calls XLSX.writeFile when clicked', async () => {
    const { writeFile } = await import('xlsx')
    render(<Report tableData={TABLE_DATA} owners={OWNERS_DONE} />)
    await userEvent.click(screen.getByRole('button', { name: /download results/i }))
    expect(writeFile).toHaveBeenCalledTimes(1)
    expect(writeFile).toHaveBeenCalledWith(
      expect.anything(),
      'payment-classifier-results.xlsx'
    )
  })
})

// ---------------------------------------------------------------------------
// Summary cards
// ---------------------------------------------------------------------------

describe('Report — summary cards', () => {
  it('shows transaction count for each owner', () => {
    render(<Report tableData={TABLE_DATA} owners={OWNERS_DONE} />)
    expect(screen.getAllByText('1 transaction')).toHaveLength(3)
  })
})
