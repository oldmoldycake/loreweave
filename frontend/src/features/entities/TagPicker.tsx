import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  changeEntityTagsMutation,
  getEntityQueryKey,
  listTagsQueryKey,
} from '../../api/generated/@tanstack/react-query.gen'
import type { TagChanges, TagOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import { Chip, ErrorText } from '../../components/ui'

export default function TagPicker({
  worldId,
  entityId,
  currentTags,
}: {
  worldId: string
  entityId: string
  currentTags: TagOut[]
}) {
  const queryClient = useQueryClient()
  const field = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState('')
  const [removing, setRemoving] = useState<string[]>([])
  // By tag, as a later change that works must not hide what was refused.
  const [failures, setFailures] = useState<Record<string, string>>({})

  const forget = ({ add = [], remove = [] }: TagChanges) =>
    setFailures((failures) =>
      Object.fromEntries(
        Object.entries(failures).filter(([name]) => ![...add, ...remove].includes(name)),
      ),
    )

  // What these say is run for every change, also when the next one has started.
  const changeTags = useMutation({
    ...changeEntityTagsMutation(),
    // One after the other, in the order they were made: a tag that is removed
    // and typed again must not arrive the other way round. Those still waiting
    // are sent even if this picker is gone by then.
    scope: { id: `entity-tags-${entityId}` },
    onMutate: ({ body }) => {
      forget(body)
      setRemoving((names) => [...names, ...(body.remove ?? [])])
    },
    onSuccess: (_data, { body }) => forget(body),
    onError: (error, { body }) => {
      const [what, name] = body.add ? ['add', body.add[0]] : ['remove', body.remove![0]]
      const message = `Could not ${what} #${name}: ${errorDetail(error)}`
      setFailures((failures) => ({ ...failures, [name]: message }))
    },
    // The answer isn't put into the page: another change may have been made
    // since. Fetching again ends with what the server has after the last one.
    // Not returned: the next change waits for this answer, not for the fetching.
    onSettled: (_data, _error, { body }) => {
      void Promise.all([
        queryClient.invalidateQueries({
          queryKey: getEntityQueryKey({ path: { world_id: worldId, entity_id: entityId } }),
        }),
        queryClient.invalidateQueries({
          queryKey: listTagsQueryKey({ path: { world_id: worldId } }),
        }),
      ]).then(() =>
        setRemoving((names) => names.filter((name) => !body.remove?.includes(name))),
      )
    },
  })

  const send = (body: TagChanges) =>
    changeTags.mutate({ path: { world_id: worldId, entity_id: entityId }, body })

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-1.5">
        {currentTags.map((t) => (
          <Chip
            key={t.id}
            className="gap-1"
            disabled={removing.includes(t.name)}
            removeLabel={`remove ${t.name}`}
            onRemove={() => {
              send({ remove: [t.name] })
              // Its button is about to go.
              field.current?.focus()
            }}
          >
            #{t.name}
          </Chip>
        ))}
        <input
          ref={field}
          className="w-28 rounded-full border border-dashed border-hairline px-2 py-0.5 text-xs text-ink placeholder:text-ink-faint focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
          placeholder="add tag…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && draft.trim()) {
              e.preventDefault()
              send({ add: [draft.trim().toLowerCase()] })
              setDraft('')
            }
          }}
        />
      </div>
      {Object.entries(failures).map(([name, message]) => (
        <ErrorText key={name}>{message}</ErrorText>
      ))}
    </div>
  )
}
