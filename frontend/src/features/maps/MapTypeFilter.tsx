import { Chip } from '../../components/ui'

export function MapTypeFilter({
  types,
  active,
  onToggle,
}: {
  types: { id: string; name: string }[]
  active: Set<string>
  onToggle(id: string): void
}) {
  if (types.length === 0) return null
  return (
    <div className="absolute right-4 top-4 z-20 flex max-w-[50%] flex-wrap justify-end gap-1">
      {types.map((t) => (
        <Chip key={t.id} selected={active.size === 0 || active.has(t.id)} onClick={() => onToggle(t.id)}>
          {t.name}
        </Chip>
      ))}
    </div>
  )
}
