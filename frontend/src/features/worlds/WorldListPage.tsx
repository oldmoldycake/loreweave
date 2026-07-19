import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router'
import { IconWorld } from '@tabler/icons-react'
import {
  createWorldMutation,
  listWorldsOptions,
  listWorldsQueryKey,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { Button, Card, ErrorText, Input, Label, SkeletonCards } from '../../components/ui'
import { formatRelativeTime } from './relativeTime'
import { requiredError } from '../forms/validation'

export default function WorldListPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const worlds = useQuery(listWorldsOptions())
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [nameError, setNameError] = useState<string | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)

  const createWorld = useMutation({
    ...createWorldMutation(),
    onSuccess: async (world) => {
      await queryClient.invalidateQueries({ queryKey: listWorldsQueryKey() })
      navigate(`/worlds/${world.id}`)
    },
  })

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-10">
      <section>
        <h1 className="mb-4 font-display text-2xl font-semibold text-ink">Your worlds</h1>
        {worlds.isPending && <SkeletonCards count={4} />}
        {worlds.isError && <ErrorText>{errorDetail(worlds.error)}</ErrorText>}
        {worlds.isSuccess &&
          (worlds.data.length === 0 ? (
            <div className="rounded border border-dashed border-hairline px-6 py-10 text-center">
              <IconWorld size={28} aria-hidden className="mx-auto mb-2 text-ink-faint" />
              <p className="text-sm text-ink-muted">
                No worlds yet — name one below and start weaving.
              </p>
            </div>
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2">
              {worlds.data.map((world) => {
                const edited = formatRelativeTime(world.last_entity_edit)
                return (
                  <li key={world.id}>
                    <Link to={`/worlds/${world.id}`} className="block h-full">
                      <Card className="h-full transition-colors hover:border-primary/50">
                        <h2 className="font-display font-medium text-ink">{world.name}</h2>
                        {world.description && (
                          <p className="mt-1 line-clamp-2 text-sm text-ink-muted">
                            {world.description}
                          </p>
                        )}
                        <p className="mt-2 text-xs text-ink-faint">
                          {world.entity_count} {world.entity_count === 1 ? 'entity' : 'entities'}
                          {edited && ` · edited ${edited}`}
                        </p>
                      </Card>
                    </Link>
                  </li>
                )
              })}
            </ul>
          ))}
      </section>

      <section>
        <h2 className="mb-3 font-display text-lg font-medium text-ink">Create a world</h2>
        <Card>
          <form
            className="space-y-4"
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              const error = requiredError('Name', name)
              setNameError(error)
              if (error) {
                nameRef.current?.focus()
                return
              }
              createWorld.mutate({ body: { name, description } })
            }}
          >
            <div>
              <Label htmlFor="world-name">Name</Label>
              <Input
                id="world-name"
                ref={nameRef}
                required
                maxLength={200}
                placeholder="Middle Earth"
                value={name}
                onChange={(e) => {
                  setName(e.target.value)
                  setNameError(null)
                }}
                error={!!nameError}
                aria-describedby={nameError ? 'world-name-error' : undefined}
              />
              <ErrorText id="world-name-error">{nameError}</ErrorText>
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
