import { useEffect, useMemo, useState } from 'react'
import { Popover } from '@base-ui/react/popover'
import type { TablerIcon } from '@tabler/icons-react'
import { IconChevronDown } from '@tabler/icons-react'
import { Input } from '../../components/ui'
import { ICON_CATALOG } from './iconCatalog'

function toPascalCase(name: string): string {
  return name
    .split('-')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')
}

/**
 * Resolves a Tabler icon component for a `value` that isn't in ICON_CATALOG —
 * e.g. a legacy custom icon name typed into the old free-text input before
 * this picker existed. All ~6000 icons are fetched for it (over 2 MB), so the
 * import has to stay out of what every page loads: it names the icons folder
 * because the package's main file is also imported normally all over the app,
 * and importing that here would pull every icon into the first load. Returns
 * undefined while resolving, on a garbage name, or when `skip` is true (a
 * catalog hit).
 */
function useLegacyTablerIcon(name: string, skip: boolean): TablerIcon | undefined {
  const [icon, setIcon] = useState<TablerIcon>()

  useEffect(() => {
    if (skip || !name.trim()) {
      setIcon(undefined)
      return
    }
    let cancelled = false
    setIcon(undefined)
    const key = `Icon${toPascalCase(name)}`
    import('@tabler/icons-react/dist/esm/icons/index.mjs').then((icons: Record<string, TablerIcon>) => {
      if (cancelled) return
      setIcon(() => icons[key])
    })
    return () => {
      cancelled = true
    }
  }, [name, skip])

  return icon
}

export function IconPicker({
  value,
  onChange,
}: {
  value: string
  onChange: (name: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')

  const catalogMatch = useMemo(() => ICON_CATALOG.find((i) => i.name === value), [value])
  const legacyIcon = useLegacyTablerIcon(value, !!catalogMatch)
  const TriggerIcon = catalogMatch?.Icon ?? legacyIcon

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return ICON_CATALOG
    return ICON_CATALOG.filter((i) => i.name.includes(q))
  }, [query])

  function select(name: string) {
    onChange(name)
    setOpen(false)
    setQuery('')
  }

  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (!o) setQuery('')
      }}
    >
      <Popover.Trigger
        aria-label={`Icon: ${value}`}
        className="flex items-center gap-1.5 rounded border border-hairline bg-ground px-3 py-2 text-sm text-ink transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        {TriggerIcon && <TriggerIcon size={16} aria-hidden />}
        <span className="max-w-32 truncate">{value}</span>
        <IconChevronDown size={14} aria-hidden className="text-ink-faint" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={4} className="z-50 outline-none">
          <Popover.Popup className="w-72 rounded border border-hairline bg-surface p-3 shadow-lg transition-[opacity,transform] duration-150 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0 motion-reduce:transition-none">
            <Input
              aria-label="Search icons"
              placeholder="Search icons…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className="mt-2 grid max-h-64 grid-cols-6 gap-1 overflow-y-auto">
              {filtered.map(({ name, Icon }) => (
                <button
                  key={name}
                  type="button"
                  aria-label={`Use icon ${name}`}
                  aria-pressed={name === value}
                  onClick={() => select(name)}
                  className={`flex items-center justify-center rounded p-2 text-ink-muted transition-colors hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
                    name === value ? 'bg-primary/10 text-primary' : ''
                  }`}
                >
                  <Icon size={20} aria-hidden />
                </button>
              ))}
              {filtered.length === 0 && (
                <p className="col-span-6 py-4 text-center text-xs text-ink-faint">
                  No icons found
                </p>
              )}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
