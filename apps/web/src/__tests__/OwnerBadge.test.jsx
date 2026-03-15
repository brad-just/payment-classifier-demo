import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { OwnerBadge } from '../App.jsx'

describe('OwnerBadge', () => {
  it('renders a spinner when status is pending', () => {
    const { container } = render(<OwnerBadge entry={{ status: 'pending' }} />)
    expect(container.querySelector('.owner-spinner')).toBeInTheDocument()
  })

  it('renders "Error" badge when status is error', () => {
    render(<OwnerBadge entry={{ status: 'error', error: 'Network failure' }} />)
    expect(screen.getByText('Error')).toBeInTheDocument()
  })

  it('shows error message in title attribute on error badge', () => {
    render(<OwnerBadge entry={{ status: 'error', error: 'Network failure' }} />)
    expect(screen.getByTitle('Network failure')).toBeInTheDocument()
  })

  it('renders the owner name when status is done', () => {
    render(
      <OwnerBadge
        entry={{
          status: 'done',
          owner: 'Alex',
          confidence: 'high',
          reasoning: 'Past rows match.',
        }}
      />
    )
    expect(screen.getByText('Alex')).toBeInTheDocument()
  })

  it('applies correct CSS class for Alex', () => {
    const { container } = render(
      <OwnerBadge
        entry={{ status: 'done', owner: 'Alex', confidence: 'high', reasoning: '' }}
      />
    )
    expect(container.querySelector('.owner-alex')).toBeInTheDocument()
  })

  it('applies correct CSS class for Sam', () => {
    const { container } = render(
      <OwnerBadge
        entry={{
          status: 'done',
          owner: 'Sam',
          confidence: 'medium',
          reasoning: '',
        }}
      />
    )
    expect(container.querySelector('.owner-sam')).toBeInTheDocument()
  })

  it('applies correct CSS class for Shared', () => {
    const { container } = render(
      <OwnerBadge
        entry={{ status: 'done', owner: 'Shared', confidence: 'low', reasoning: '' }}
      />
    )
    expect(container.querySelector('.owner-shared')).toBeInTheDocument()
  })

  it('includes confidence and reasoning in the title tooltip', () => {
    render(
      <OwnerBadge
        entry={{
          status: 'done',
          owner: 'Alex',
          confidence: 'high',
          reasoning: 'Matched past rows.',
        }}
      />
    )
    expect(
      screen.getByTitle('high confidence — Matched past rows.')
    ).toBeInTheDocument()
  })
})
