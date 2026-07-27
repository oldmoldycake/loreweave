import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import { GroupTree } from './GroupTree'

const GROUPS = [
  {
    id: 'g1',
    name: 'Political',
    color: '#c94f4f',
    fill: 'band' as const,
    hidden_from_public: false,
  },
  { id: 'g2', name: 'Trade', color: null, fill: 'none' as const, hidden_from_public: false },
  { id: 'g3', name: 'GM only', color: null, fill: 'band' as const, hidden_from_public: true },
]

/** The generated client calls `fetch(new Request(...))` — one argument, not a
 * (url, init) pair — so assertions read the Request, as everywhere else in the
 * suite (see BatchBar.test.tsx). */
function lastRequest(method: string): Request | undefined {
  return (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls
    .map((c) => c[0])
    .findLast((arg): arg is Request => arg instanceof Request && arg.method === method)
}

function renderTree(props: Partial<React.ComponentProps<typeof GroupTree>> = {}) {
  const onToggleGroup = vi.fn()
  const utils = renderWithProviders(
    <GroupTree
      worldId="w1"
      mapId="m1"
      groups={GROUPS}
      groupIdsOnMap={new Set(['g1', 'g3'])}
      ungroupedCount={2}
      hiddenGroupIds={new Set()}
      onToggleGroup={onToggleGroup}
      {...props}
    />,
  )
  return { onToggleGroup, ...utils }
}

describe('GroupTree', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(jsonResponse({}))),
    )
  })

  it('lists only the groups that have features on THIS map', () => {
    renderTree()
    expect(screen.getByText('Political')).toBeInTheDocument()
    expect(screen.getByText('GM only')).toBeInTheDocument()
    // defined in the world but unused here — a nested city map should not
    // inherit every legend entry the overworld uses
    expect(screen.queryByText('Trade')).not.toBeInTheDocument()
  })

  it('shows an Ungrouped bucket only when something is ungrouped', () => {
    renderTree()
    expect(screen.getByText('Ungrouped')).toBeInTheDocument()
    renderTree({ ungroupedCount: 0 })
    expect(screen.getAllByText('Ungrouped')).toHaveLength(1) // still just the first render's
  })

  it('marks a group that is hidden from the public', () => {
    renderTree()
    expect(screen.getByLabelText(/GM only is hidden from the public/i)).toBeInTheDocument()
  })

  it('toggles local visibility without touching the server', () => {
    const { onToggleGroup } = renderTree()
    fireEvent.click(screen.getByRole('button', { name: /hide Political/i }))
    expect(onToggleGroup).toHaveBeenCalledWith('g1')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('reflects a hidden group in the toggle label', () => {
    renderTree({ hiddenGroupIds: new Set(['g1']) })
    expect(screen.getByRole('button', { name: /show Political/i })).toBeInTheDocument()
  })

  it('creates a group', async () => {
    renderTree()
    fireEvent.click(screen.getByRole('button', { name: /new group/i }))
    fireEvent.change(screen.getByLabelText(/group name/i), { target: { value: 'Religions' } })
    fireEvent.click(screen.getByRole('button', { name: /^add$/i }))
    await waitFor(() => expect(lastRequest('POST')).toBeDefined())
    const post = lastRequest('POST')!
    expect(post.url).toContain('/worlds/w1/map-groups')
    expect(await post.clone().json()).toMatchObject({ name: 'Religions', fill: 'band' })
  })

  it('renames a group and changes its fill', async () => {
    renderTree()
    fireEvent.click(screen.getByRole('button', { name: /edit Political/i }))
    fireEvent.change(screen.getByLabelText(/group name/i), { target: { value: 'Polities' } })
    fireEvent.click(screen.getByRole('button', { name: /flat/i }))
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    await waitFor(() => expect(lastRequest('PATCH')).toBeDefined())
    const patch = lastRequest('PATCH')!
    expect(patch.url).toContain('/map-groups/g1')
    expect(await patch.clone().json()).toMatchObject({ name: 'Polities', fill: 'flat' })
  })

  it('warns that deleting a group ungroups rather than deletes its features', async () => {
    renderTree()
    fireEvent.click(screen.getByRole('button', { name: /edit Political/i }))
    fireEvent.click(screen.getByRole('button', { name: /^delete$/i }))
    expect(screen.getByText(/features stay on the map/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^delete group$/i }))
    await waitFor(() => expect(lastRequest('DELETE')).toBeDefined())
    expect(lastRequest('DELETE')!.url).toContain('/map-groups/g1')
  })
})
