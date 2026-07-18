import { usePublicWorld } from './publicWorld'

// Placeholder — Task 8 fills in the public entity detail page.
export default function PublicEntityPage() {
  const world = usePublicWorld()
  return <div className="mx-auto max-w-4xl px-4 py-8 text-ink">{world.name}</div>
}
