import { describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { GraphFilters } from './GraphFilters'

const REL = (key: string, label: string) =>
  ({ id: key, key, forward_label: label, inverse_label: label, is_directional: false, is_builtin: true }) as never
const ETYPE = (id: string, name: string) =>
  ({ id, key: id, name, color: '#3e5ba9', icon: '', is_builtin: true }) as never

describe('GraphFilters', () => {
  it('opens the popover and toggles a relationship type', async () => {
    const toggleRelType = vi.fn()
    render(
      <GraphFilters mode="root" depth={1} setDepth={vi.fn()}
        relTypes={[REL('ally-of', 'ally of')]} activeKeys={null} toggleRelType={toggleRelType}
        entityTypes={[ETYPE('t1', 'Character')]} hiddenEntityTypes={new Set()} toggleEntityType={vi.fn()} />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Filters' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'ally of' }))
    expect(toggleRelType).toHaveBeenCalledWith('ally-of')
  })

  it('depth select and relationship types render only in root mode; badge ignores rel filter in overview', async () => {
    render(
      <GraphFilters mode="overview" depth={1} setDepth={vi.fn()}
        relTypes={[REL('ally-of', 'ally of')]}
        activeKeys={new Set(['x'])} toggleRelType={vi.fn()}
        entityTypes={[]} hiddenEntityTypes={new Set(['t2'])} toggleEntityType={vi.fn()} />,
    )
    // Overview mode's rel-type selection isn't applied to the query it fetches
    // (only root mode filters by type), so it's a dead control there and must
    // not count toward the badge — only the hidden-entity-type filter does.
    expect(screen.getByText('1')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Filters/ }))
    expect(screen.queryByText('Depth')).not.toBeInTheDocument()
    expect(screen.queryByText('Relationship types')).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'ally of' })).not.toBeInTheDocument()
    expect(screen.getByText('Entity types')).toBeInTheDocument()
  })

  it('closes popover on outside pointerdown and stays open on inside click', async () => {
    render(
      <GraphFilters mode="root" depth={1} setDepth={vi.fn()}
        relTypes={[REL('ally-of', 'ally of')]} activeKeys={null} toggleRelType={vi.fn()}
        entityTypes={[ETYPE('t1', 'Character')]} hiddenEntityTypes={new Set()} toggleEntityType={vi.fn()} />,
    )
    // Open popover
    await userEvent.click(screen.getByRole('button', { name: 'Filters' }))
    expect(screen.getByText('Entity types')).toBeInTheDocument()

    // Click outside (document.body) should close
    fireEvent.pointerDown(document.body)
    expect(screen.queryByText('Entity types')).not.toBeInTheDocument()

    // Reopen
    await userEvent.click(screen.getByRole('button', { name: 'Filters' }))
    expect(screen.getByText('Entity types')).toBeInTheDocument()

    // Click inside popover (on the checkbox) should NOT close
    const checkboxes = screen.getAllByRole('checkbox')
    fireEvent.pointerDown(checkboxes[1]) // Entity type checkbox
    expect(screen.getByText('Entity types')).toBeInTheDocument()
  })
})
