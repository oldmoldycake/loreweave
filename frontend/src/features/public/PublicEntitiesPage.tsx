import { usePublicWorld } from './publicWorld'

// Placeholder — Task 8 fills in the public entities browser.
export default function PublicEntitiesPage() {
  const world = usePublicWorld()
  return <div className="mx-auto max-w-4xl px-4 py-8 text-ink">{world.name}</div>
}
