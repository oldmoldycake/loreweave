import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { listWorldsOptions } from '../../api/generated/@tanstack/react-query.gen'

/** Shown atop the public site when the signed-in viewer is a member of the
 * world they're browsing — a way back to the editor. `/api/worlds`
 * doubles as both the auth check and the membership check: anonymous
 * visitors get a 401 here, and retrying it can't turn into a 200, so
 * `retry: false` and no error UI — same silent-fail reasoning as useMe()
 * and PublicLayout's own world query. */
export default function MemberBanner({ worldSlug }: { worldSlug: string }) {
  const worlds = useQuery({ ...listWorldsOptions(), retry: false })
  const world = worlds.data?.find((w) => w.slug === worldSlug)

  if (!world) return null

  return (
    <p className="shrink-0 border-b border-hairline bg-primary/10 px-4 py-2 text-center text-sm text-ink [@media(max-height:479px)]:py-1">
      {"You're viewing the public version — "}
      <Link
        to={`/worlds/${world.id}/entities`}
        className="font-medium text-primary hover:underline"
      >
        Open in editor
      </Link>
    </p>
  )
}
