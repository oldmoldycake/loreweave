import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router'
import {
  createWorldMutation,
  listWorldsOptions,
  listWorldsQueryKey,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { Button, Card, ErrorText, Input, Label } from '../../components/ui'

export default function WorldListPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const worlds = useQuery(listWorldsOptions())
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')

  const createWorld = useMutation({
    ...createWorldMutation(),
    onSuccess: async (world) => {
      await queryClient.invalidateQueries({ queryKey: listWorldsQueryKey() })
      navigate(`/worlds/${world.id}`)
    },
  })

  return (
    <div className="mx-auto max-w-3xl space-y-8 px-4 py-10">
      <section>
        <h1 className="mb-4 text-2xl font-semibold text-stone-900">Your worlds</h1>
        {worlds.isPending && <p className="text-sm text-stone-400">Loading…</p>}
        {worlds.isError && <ErrorText>{errorDetail(worlds.error)}</ErrorText>}
        {worlds.isSuccess &&
          (worlds.data.length === 0 ? (
            <p className="text-sm text-stone-500">
              No worlds yet — create your first one below.
            </p>
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2">
              {worlds.data.map((world) => (
                <li key={world.id}>
                  <Link to={`/worlds/${world.id}`} className="block h-full">
                    <Card className="h-full transition-colors hover:border-indigo-300">
                      <h2 className="font-medium text-stone-900">{world.name}</h2>
                      {world.description && (
                        <p className="mt-1 line-clamp-2 text-sm text-stone-500">
                          {world.description}
                        </p>
                      )}
                    </Card>
                  </Link>
                </li>
              ))}
            </ul>
          ))}
      </section>

      <section>
        <h2 className="mb-3 text-lg font-medium text-stone-900">Create a world</h2>
        <Card>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              createWorld.mutate({ body: { name, description } })
            }}
          >
            <div>
              <Label htmlFor="world-name">Name</Label>
              <Input
                id="world-name"
                required
                maxLength={200}
                placeholder="Middle Earth"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="world-description">Description (optional)</Label>
              <Input
                id="world-description"
                placeholder="A short pitch for this world"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
            <ErrorText>{createWorld.isError ? errorDetail(createWorld.error) : null}</ErrorText>
            <Button type="submit" disabled={createWorld.isPending}>
              {createWorld.isPending ? 'Creating…' : 'Create world'}
            </Button>
          </form>
        </Card>
      </section>
    </div>
  )
}
