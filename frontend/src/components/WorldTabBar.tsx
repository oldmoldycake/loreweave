import { useEffect, useRef, useState } from 'react'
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
  { path: 'maps', label: 'Maps' },
  { path: 'types', label: 'Types' },
  { path: 'settings', label: 'Settings' },
] as const

const EDGE_FADE = '[mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)]'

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

  const stripRef = useRef<HTMLDivElement>(null)
  const [overflowing, setOverflowing] = useState(false)

  // Resize-aware overflow check: the fade should only dim the trailing edge
  // when tabs actually clip off-screen, never on a wide viewport where the
  // last tab already fits. ResizeObserver catches viewport/layout changes;
  // the window `resize` fallback covers environments without it (e.g. the
  // jsdom test env), and the data deps re-check once the world name/list
  // finish loading and the strip's content settles.
  useEffect(() => {
    const el = stripRef.current
    if (!el) return
    const checkOverflow = () => setOverflowing(el.scrollWidth > el.clientWidth)
    checkOverflow()
    window.addEventListener('resize', checkOverflow)
    let observer: ResizeObserver | undefined
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(checkOverflow)
      observer.observe(el)
    }
    return () => {
      window.removeEventListener('resize', checkOverflow)
      observer?.disconnect()
    }
  }, [world.data, worlds.data])

  if (!worldId) return null

  return (
    <nav aria-label="World sections" className="shrink-0 border-b border-hairline bg-surface">
      <div
        ref={stripRef}
        className={`mx-auto flex max-w-4xl items-center gap-5 overflow-x-auto snap-x snap-proximity px-4 ${overflowing ? EDGE_FADE : ''}`}
      >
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
              `shrink-0 snap-start border-b-2 py-2.5 font-display text-sm transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${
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
