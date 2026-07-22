import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  getEntityQueryKey,
  listTagsQueryKey,
  setEntityTagsMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import type { TagOut } from '../../api/generated/types.gen'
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
  const [draft, setDraft] = useState('')

  const setTags = useMutation({
    ...setEntityTagsMutation(),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: getEntityQueryKey({ path: { world_id: worldId, entity_id: entityId } }),
        }),
        queryClient.invalidateQueries({
          queryKey: listTagsQueryKey({ path: { world_id: worldId } }),
        }),
      ])
    },
  })

  const put = (names: string[]) =>
    setTags.mutate({ path: { world_id: worldId, entity_id: entityId }, body: { names } })

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-1.5">
        {currentTags.map((t) => (
          <Chip
            key={t.id}
            className="gap-1"
            disabled={setTags.isPending}
            removeLabel={`remove ${t.name}`}
            onRemove={() => put(currentTags.filter((x) => x.id !== t.id).map((x) => x.name))}
          >
            #{t.name}
          </Chip>
        ))}
        <input
          className="w-28 rounded-full border border-dashed border-hairline px-2 py-0.5 text-xs text-ink placeholder:text-ink-faint focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
          placeholder="add tag…"
          value={draft}
          disabled={setTags.isPending}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && draft.trim() && !setTags.isPending) {
              e.preventDefault()
              put([...currentTags.map((t) => t.name), draft.trim().toLowerCase()])
              setDraft('')
            }
          }}
        />
      </div>
      <ErrorText>{setTags.isError ? errorDetail(setTags.error, 'Could not update tags') : null}</ErrorText>
    </div>
  )
}
