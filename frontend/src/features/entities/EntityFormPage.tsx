import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router'
import {
  createEntityMutation,
  getEntityOptions,
  listEntitiesQueryKey,
  listEntityTypesOptions,
  updateEntityMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { Button, Card, ErrorText, Input, Label } from '../../components/ui'

export default function EntityFormPage({ mode }: { mode: 'create' | 'edit' }) {
  const { worldId, entityId } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const types = useQuery(listEntityTypesOptions({ path: { world_id: worldId! } }))
  const existing = useQuery({
    ...getEntityOptions({ path: { world_id: worldId!, entity_id: entityId ?? '' } }),
    enabled: mode === 'edit',
  })

  const [typeId, setTypeId] = useState('')
  const [name, setName] = useState('')
  const [summary, setSummary] = useState('')
  const [body, setBody] = useState('')
  const [devNotes, setDevNotes] = useState('')

  useEffect(() => {
    if (mode === 'edit' && existing.data) {
      setTypeId(existing.data.entity_type_id)
      setName(existing.data.name)
      setSummary(existing.data.summary)
      setBody(existing.data.body)
      setDevNotes(existing.data.dev_notes)
    }
  }, [mode, existing.data])

  useEffect(() => {
    if (mode === 'create' && !typeId && types.data?.length) setTypeId(types.data[0].id)
  }, [mode, typeId, types.data])

  const afterSave = async (id: string) => {
    await queryClient.invalidateQueries({
      queryKey: listEntitiesQueryKey({ path: { world_id: worldId! } }),
    })
    navigate(`/worlds/${worldId}/entities/${id}`)
  }
  const create = useMutation({ ...createEntityMutation(), onSuccess: (e) => afterSave(e.id) })
  const update = useMutation({ ...updateEntityMutation(), onSuccess: (e) => afterSave(e.id) })
  const active = mode === 'create' ? create : update

  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="mb-4 text-2xl font-semibold text-stone-900">
        {mode === 'create' ? 'New entity' : `Edit ${existing.data?.name ?? ''}`}
      </h1>
      <Card>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            const fields = { entity_type_id: typeId, name, summary, body, dev_notes: devNotes }
            if (mode === 'create') create.mutate({ path: { world_id: worldId! }, body: fields })
            else
              update.mutate({
                path: { world_id: worldId!, entity_id: entityId! },
                body: fields,
              })
          }}
        >
          {types.isError && (
            <ErrorText>Could not load entity types — try reloading.</ErrorText>
          )}
          <div>
            <Label htmlFor="type">Type</Label>
            <select
              id="type"
              className="w-full rounded-md border border-stone-300 px-3 py-2 text-sm"
              value={typeId}
              onChange={(e) => setTypeId(e.target.value)}
              required
            >
              {(types.data ?? []).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label htmlFor="name">Name</Label>
            <Input id="name" required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="summary">Summary</Label>
            <Input id="summary" maxLength={1000} value={summary} onChange={(e) => setSummary(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="body">Body (markdown)</Label>
            <textarea
              id="body"
              rows={12}
              className="w-full rounded-md border border-stone-300 px-3 py-2 font-mono text-sm"
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="dev_notes">Dev notes (private, non-canon)</Label>
            <textarea
              id="dev_notes"
              rows={4}
              className="w-full rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm"
              value={devNotes}
              onChange={(e) => setDevNotes(e.target.value)}
            />
          </div>
          <ErrorText>{active.isError ? errorDetail(active.error) : null}</ErrorText>
          <div className="flex gap-2">
            <Button type="submit" disabled={active.isPending || !types.data?.length}>
              {active.isPending ? 'Saving…' : 'Save'}
            </Button>
            <Button type="button" variant="ghost" onClick={() => navigate(-1)}>
              Cancel
            </Button>
          </div>
        </form>
      </Card>
    </div>
  )
}
