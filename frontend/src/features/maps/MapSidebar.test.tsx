import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithProviders } from '../../test/helpers'
import { MapSidebar, SIDEBAR_COLLAPSED_KEY } from './MapSidebar'

const GROUPS = [
  {
    id: 'g1',
    name: 'Political',
    color: '#c94f4f',
    fill: 'band' as const,
    hidden_from_public: false,
  },
  { id: 'g2', name: 'Trade', color: null, fill: 'none' as const, hidden_from_public: true },
]

function renderSidebar(props: Partial<React.ComponentProps<typeof MapSidebar>> = {}) {
  const onToolChange = vi.fn()
  const onToggleGroup = vi.fn()
  const utils = renderWithProviders(
    <MapSidebar
      worldId="w1"
      mapId="m1"
      tool="select"
      onToolChange={onToolChange}
      groups={GROUPS}
      groupIdsOnMap={new Set(['g1'])}
      ungroupedCount={2}
      hiddenGroupIds={new Set()}
      onToggleGroup={onToggleGroup}
      {...props}
    />,
  )
  return { onToolChange, onToggleGroup, ...utils }
}

describe('MapSidebar', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('[]', { status: 200 }))))
  })

  it('is hidden below the sidebar breakpoint — editing chrome is desktop-only', () => {
    renderSidebar()
    const aside = screen.getByRole('complementary', { name: /map tools/i })
    expect(aside.className).toContain('hidden')
    expect(aside.className).toContain('lg:flex')
  })

  it('takes its own room, so it covers nothing on the map', () => {
    renderSidebar()
    const aside = screen.getByRole('complementary', { name: /map tools/i })
    expect(aside.className).not.toMatch(/absolute|fixed/)
    expect(aside.className).toContain('shrink-0')
  })

  it('shows all five tools with the active one pressed', () => {
    renderSidebar({ tool: 'region' })
    for (const name of [/select/i, /pin/i, /region/i, /line/i, /text/i]) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument()
    }
    expect(screen.getByRole('button', { name: /region/i })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /select/i })).toHaveAttribute('aria-pressed', 'false')
  })

  it('switches tools on click', () => {
    const { onToolChange } = renderSidebar()
    fireEvent.click(screen.getByRole('button', { name: /region/i }))
    expect(onToolChange).toHaveBeenCalledWith('region')
  })

  it('binds V P R L T', () => {
    const { onToolChange } = renderSidebar()
    for (const [key, tool] of [
      ['v', 'select'],
      ['p', 'pin'],
      ['r', 'region'],
      ['l', 'path'],
      ['t', 'label'],
    ]) {
      fireEvent.keyDown(window, { key })
      expect(onToolChange).toHaveBeenLastCalledWith(tool)
    }
  })

  it('ignores shortcuts while typing, so naming a region does not switch tools', () => {
    const { onToolChange } = renderSidebar()
    const input = document.createElement('input')
    document.body.appendChild(input)
    input.focus()
    fireEvent.keyDown(input, { key: 'r' })
    expect(onToolChange).not.toHaveBeenCalled()
  })

  it('ignores tool shortcuts while a listbox or dialog is open', async () => {
    const { onToolChange } = renderSidebar()

    const combobox = document.createElement('button')
    combobox.setAttribute('role', 'combobox')
    document.body.appendChild(combobox)
    combobox.focus()
    fireEvent.keyDown(combobox, { key: 'p' })
    expect(onToolChange).not.toHaveBeenCalled()

    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    const inner = document.createElement('button')
    dialog.appendChild(inner)
    document.body.appendChild(dialog)
    inner.focus()
    fireEvent.keyDown(inner, { key: 'r' })
    expect(onToolChange).not.toHaveBeenCalled()
  })

  it('still switches tools from the canvas', () => {
    const { onToolChange } = renderSidebar()
    fireEvent.keyDown(window, { key: 'r' })
    expect(onToolChange).toHaveBeenCalledWith('region')
  })

  it('collapses to an icon rail and remembers it', () => {
    const { unmount } = renderSidebar()
    expect(screen.getByText('Groups')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /collapse/i }))
    expect(screen.queryByText('Groups')).not.toBeInTheDocument()
    expect(localStorage.getItem(SIDEBAR_COLLAPSED_KEY)).toBe('true')
    // tools stay reachable on the rail
    expect(screen.getByRole('button', { name: /region/i })).toBeInTheDocument()
    unmount()
    renderSidebar()
    expect(screen.queryByText('Groups')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /expand/i }))
    expect(screen.getByText('Groups')).toBeInTheDocument()
  })

  it('renders the inspector slot only when something is selected', () => {
    renderSidebar()
    expect(screen.queryByText('Selected')).not.toBeInTheDocument()
    render(<div />) // reset
    renderSidebar({ inspector: <p>inspector goes here</p> })
    expect(screen.getByText('inspector goes here')).toBeInTheDocument()
    expect(screen.getByText('Selected')).toBeInTheDocument()
  })
})
