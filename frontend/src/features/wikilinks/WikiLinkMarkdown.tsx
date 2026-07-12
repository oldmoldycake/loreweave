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
  children,
}: {
  worldId: string
  entityId: string
  children: string
}) {
  const links = useQuery(
    getEntityLinksOptions({ path: { world_id: worldId, entity_id: entityId } }),
  )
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
          // Resolved vs. unresolved styling shares the same display text, so
          // rendering a guess before the links query settles would flash the
          // wrong state (and race consumers awaiting the final href). Hold
          // off on the anchor — but not the rest of the body — until we know.
          if (links.isPending) return <>{linkChildren}</>
          const entity = resolvedByName.get(foldName(name))
          if (entity) {
            return (
              <Link
                to={`/worlds/${worldId}/entities/${entity.id}`}
                className="font-medium text-indigo-700 no-underline hover:underline"
              >
                {linkChildren}
              </Link>
            )
          }
          return (
            <Link
              to={`/worlds/${worldId}/entities/new?name=${encodeURIComponent(name)}`}
              className="border-b border-dashed border-red-400 font-medium text-red-700 no-underline"
              title={`"${name}" doesn't exist yet — click to create it`}
            >
              {linkChildren}
            </Link>
          )
        },
      }}
    >
      {preprocessWikilinks(children)}
    </Markdown>
  )
}
