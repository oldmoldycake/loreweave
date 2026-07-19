import { useMemo } from 'react'
import Markdown, { defaultUrlTransform } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { getEntityLinksOptions } from '../../api/generated/@tanstack/react-query.gen'
import type { EntityRef } from '../../api/generated/types.gen'
import { preprocessWikilinks, wikilinkName } from './wikilinkText'

// react-markdown's default URL sanitizer only allows a fixed protocol
// allowlist (http(s), irc(s), mailto, xmpp) and blanks anything else — our
// internal `wikilink:` pseudo-protocol would otherwise be stripped to "".
// Pass it through untouched; defer to the default sanitizer for real links.
const urlTransform = (url: string) =>
  wikilinkName(url) !== null ? url : defaultUrlTransform(url)

export default function WikiLinkMarkdown({
  worldId,
  entityId,
  resolveLink,
  children,
}: {
  worldId?: string
  entityId?: string
  /** Public-page seam: resolves a wikilink name from an already-fetched
   * payload (e.g. PublicEntityOut.links) instead of the private per-entity
   * links query below. Returns an href, or null to render plain text — the
   * public surface never invites creating an entity, so null gets no
   * dangling-link styling either. When provided, worldId/entityId and the
   * private query are unused; default (private-page) behavior is
   * unchanged when it's omitted. */
  resolveLink?: (name: string) => string | null
  children: string
}) {
  const links = useQuery({
    ...getEntityLinksOptions({
      path: { world_id: worldId ?? '', entity_id: entityId ?? '' },
    }),
    enabled: !resolveLink && !!worldId && !!entityId,
  })
  // Prose spellings match resolved entries case-insensitively (the server
  // resolves that way and stores the target's current name). Normalize
  // first so visually-identical names typed with different Unicode
  // composition (e.g. NFC vs. NFD accents from different input sources)
  // still compare equal.
  const foldName = (name: string) => name.normalize('NFC').toLowerCase()
  const resolvedByName = useMemo(
    () =>
      new Map<string, EntityRef>(
        (links.data?.resolved ?? []).map((r) => [foldName(r.name), r.entity]),
      ),
    [links.data],
  )
  // Create-offers are a promise the target doesn't exist — only make that
  // promise for names the server has actually confirmed unresolved. Names
  // in neither list (e.g. the target was renamed since this prose was
  // written — the links API reports the CURRENT name) are unknown, not
  // confirmed-missing, so they fall through to plain text below.
  const unresolvedNames = useMemo(
    () => new Set((links.data?.unresolved ?? []).map(foldName)),
    [links.data],
  )

  return (
    <Markdown
      remarkPlugins={[remarkGfm]}
      urlTransform={urlTransform}
      components={{
        // `node` is react-markdown's internal hast node injected into
        // component props — discard it so it doesn't leak into the DOM
        // as node="[object Object]" when the rest are spread through.
        a: ({ href, children: linkChildren, node: _node, ...rest }) => {
          const name = href ? wikilinkName(href) : null
          if (name === null) return (
            <a href={href} {...rest}>
              {linkChildren}
            </a>
          )
          if (resolveLink) {
            const target = resolveLink(name)
            if (target) {
              return (
                <Link
                  to={target}
                  className="font-medium text-primary underline decoration-dashed decoration-primary/40 underline-offset-2 hover:decoration-primary"
                >
                  {linkChildren}
                </Link>
              )
            }
            return <span>{linkChildren}</span>
          }
          // Resolved vs. unresolved styling shares the same display text, so
          // rendering a guess before the links query settles would flash the
          // wrong state (and race consumers awaiting the final href). Hold
          // off on the anchor — but not the rest of the body — until we know.
          // Same for a failed fetch: with no data, everything would fall
          // through to "unknown", and we must not treat unknown as
          // confirmed-missing (see unresolvedNames above).
          if (links.isPending || links.isError) return <>{linkChildren}</>
          const entity = resolvedByName.get(foldName(name))
          if (entity) {
            return (
              <Link
                to={`/worlds/${worldId}/entities/${entity.id}`}
                className="font-medium text-primary underline decoration-dashed decoration-primary/40 underline-offset-2 hover:decoration-primary"
              >
                {linkChildren}
              </Link>
            )
          }
          if (unresolvedNames.has(foldName(name))) {
            return (
              <Link
                to={`/worlds/${worldId}/entities/new?name=${encodeURIComponent(name)}`}
                className="font-medium text-danger underline decoration-dashed decoration-1 decoration-danger/60 underline-offset-2"
                title={`"${name}" doesn't exist yet — click to create it`}
              >
                {linkChildren}
              </Link>
            )
          }
          return <>{linkChildren}</>
        },
      }}
    >
      {preprocessWikilinks(children)}
    </Markdown>
  )
}
