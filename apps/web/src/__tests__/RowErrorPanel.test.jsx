import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RowErrorPanel } from '../App.jsx'

const TABLE_DATA = {
  rows: [
    { Description: 'STARBUCKS' },
    { Description: 'AMAZON' },
    { Description: 'TARGET' },
  ],
}

describe('RowErrorPanel', () => {
  it('renders nothing when there are no errors', () => {
    const owners = [
      { status: 'done', owner: 'Alex' },
      { status: 'done', owner: 'Sam' },
    ]
    const { container } = render(
      <RowErrorPanel owners={owners} tableData={TABLE_DATA} />
    )
    expect(container.firstChild).toBeNull()
  })

  it('shows error count in the toggle button', () => {
    const owners = [
      { status: 'error', error: 'Timeout' },
      { status: 'done', owner: 'Alex' },
      { status: 'error', error: 'Network error' },
    ]
    render(<RowErrorPanel owners={owners} tableData={TABLE_DATA} />)
    expect(screen.getByText(/2 rows failed/)).toBeInTheDocument()
  })

  it('uses singular "row" for a single error', () => {
    const owners = [{ status: 'error', error: 'Timeout' }]
    render(<RowErrorPanel owners={owners} tableData={TABLE_DATA} />)
    expect(screen.getByText(/1 row failed/)).toBeInTheDocument()
  })

  it('is collapsed by default — error list not visible', () => {
    const owners = [{ status: 'error', error: 'Timeout' }]
    render(<RowErrorPanel owners={owners} tableData={TABLE_DATA} />)
    expect(screen.queryByText('Timeout')).not.toBeInTheDocument()
  })

  it('expands on click to show error details', async () => {
    const owners = [{ status: 'error', error: 'Timeout' }]
    render(<RowErrorPanel owners={owners} tableData={TABLE_DATA} />)
    await userEvent.click(screen.getByRole('button'))
    expect(screen.getByText('Timeout')).toBeInTheDocument()
  })

  it('shows the row description when expanded', async () => {
    const owners = [{ status: 'error', error: 'Timeout' }]
    render(<RowErrorPanel owners={owners} tableData={TABLE_DATA} />)
    await userEvent.click(screen.getByRole('button'))
    expect(screen.getByText('STARBUCKS')).toBeInTheDocument()
  })

  it('shows the row number (1-indexed from row 2) when expanded', async () => {
    const owners = [
      { status: 'done', owner: 'Alex' },
      { status: 'error', error: 'Timeout' },
    ]
    render(<RowErrorPanel owners={owners} tableData={TABLE_DATA} />)
    await userEvent.click(screen.getByRole('button'))
    expect(screen.getByText('Row 3')).toBeInTheDocument()
  })

  it('collapses again on second click', async () => {
    const owners = [{ status: 'error', error: 'Timeout' }]
    render(<RowErrorPanel owners={owners} tableData={TABLE_DATA} />)
    await userEvent.click(screen.getByRole('button'))
    await userEvent.click(screen.getByRole('button'))
    expect(screen.queryByText('Timeout')).not.toBeInTheDocument()
  })

  it('shows fallback "Unknown error" when error message is missing', async () => {
    const owners = [{ status: 'error' }]
    render(<RowErrorPanel owners={owners} tableData={TABLE_DATA} />)
    await userEvent.click(screen.getByRole('button'))
    expect(screen.getByText('Unknown error')).toBeInTheDocument()
  })
})
