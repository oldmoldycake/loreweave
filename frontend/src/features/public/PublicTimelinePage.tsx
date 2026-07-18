import { usePublicWorld } from './publicWorld'

// Placeholder — Task 9 fills in the public timeline page.
export default function PublicTimelinePage() {
  const world = usePublicWorld()
  return <div className="mx-auto max-w-4xl px-4 py-8 text-ink">{world.name}</div>
}
