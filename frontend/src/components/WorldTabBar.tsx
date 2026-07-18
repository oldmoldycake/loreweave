import { useQuery } from '@tanstack/react-query'
import { Link, NavLink, useMatch } from 'react-router'
import { Menu } from '@base-ui/react/menu'
import { IconChevronDown } from '@tabler/icons-react'
import {
  getWorldOptions,
  listWorldsOptions,
} from '../api/generated/@tanstack/react-query.gen'

const TABS = [
  { path: 'entities', label: 'Entities' },
  { path: 'timeline', label: 'Timeline' },
  { path: 'graph', label: 'Graph' },
  { path: 'types', label: 'Types' },
  { path: 'settings', label: 'Members' },
] as const

const MENU_ITEM =
  'block w-full cursor-pointer px-3 py-1.5 text-left text-sm text-ink outline-none select-none data-[highlighted]:bg-primary/10 data-[highlighted]:text-primary'

export default function WorldTabBar() {
  const match = useMatch('/worlds/:worldId/*')
  const worldId = match?.params.worldId
  const world = useQuery({
    ...getWorldOptions({ path: { world_id: worldId! } }),
    enabled: !!worldId,
  })
  const worlds = useQuery({ ...listWorldsOptions(), enabled: !!worldId })

  if (!worldId) return null

  return (
    <nav aria-label="World sections" className="shrink-0 border-b border-hairline bg-surface">
      <div className="mx-auto flex max-w-4xl items-center gap-5 overflow-x-auto px-4">
        <Menu.Root>
          <Menu.Trigger className="flex shrink-0 cursor-pointer items-center gap-1 rounded py-2.5 font-display text-sm font-semibold text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary">
            <span className="max-w-40 truncate">{world.data?.name ?? '…'}</span>
            <IconChevronDown size={14} aria-hidden className="text-ink-faint" />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner sideOffset={4} className="z-50 outline-none">
              <Menu.Popup className="min-w-48 rounded border border-hairline bg-surface py-1 shadow-lg transition-[opacity,transform] duration-150 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0 motion-reduce:transition-none">
                {(worlds.data ?? []).map((w) => (
                  <Menu.Item
                    key={w.id}
                    className={MENU_ITEM}
                    render={<Link to={`/worlds/${w.id}`} />}
                  >
                    {w.name}
                  </Menu.Item>
                ))}
                <Menu.Separator className="my-1 h-px bg-hairline" />
                <Menu.Item className={MENU_ITEM} render={<Link to="/" />}>
                  All worlds
                </Menu.Item>
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
        {TABS.map((tab) => (
          <NavLink
            key={tab.path}
            to={`/worlds/${worldId}/${tab.path}`}
            className={({ isActive }) =>
              `shrink-0 border-b-2 py-2.5 font-display text-sm transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${
                isActive
                  ? 'border-dashed border-primary font-medium text-ink'
                  : 'border-transparent text-ink-muted hover:text-ink'
              }`
            }
          >
            {tab.label}
          </NavLink>
        ))}
      </div>
    </nav>
  )
}
