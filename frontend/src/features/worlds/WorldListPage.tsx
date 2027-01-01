import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router'
import { IconPlus, IconUpload, IconWorld } from '@tabler/icons-react'
import {
  createWorldMutation,
  listWorldsOptions,
  listWorldsQueryKey,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import {
  Button,
  Card,
  Dialog,
  EmptyState,
  ErrorText,
  Input,
  Label,
  SkeletonCards,
} from '../../components/ui'
import ImportWorldDialog from './ImportWorldDialog'
import { formatRelativeTime } from './relativeTime'
import { worldCoverThumbUrl } from './urls'
import { requiredError } from '../forms/validation'

export default function WorldListPage() {
  const worlds = useQuery(listWorldsOptions())
  const [creating, setCreating] = useState(false)
  const [importing, setImporting] = useState(false)
  const actions = (
    <div className="flex flex-wrap items-center justify-center gap-2">
      <Button variant="ghost" icon={IconUpload} onClick={() => setImporting(true)}>
        Import world
      </Button>
      <Button icon={IconPlus} onClick={() => setCreating(true)}>
        New world
      </Button>
    </div>
  )

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-10">
      <section>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h1 className="font-display text-2xl font-semibold text-ink">Your worlds</h1>
          {worlds.isSuccess && worlds.data.length > 0 && actions}
        </div>
        {worlds.isPending && <SkeletonCards count={4} />}
        {worlds.isError && <ErrorText>{errorDetail(worlds.error)}</ErrorText>}
        {worlds.isSuccess &&
          (worlds.data.length === 0 ? (
            <EmptyState icon={IconWorld} action={actions}>
              No worlds yet — create one to start weaving.
            </EmptyState>
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2">
              {worlds.data.map((world) => {
                const edited = formatRelativeTime(world.last_entity_edit)
                return (
                  <li key={world.id}>
                    <Link to={`/worlds/${world.id}`} className="block h-full">
                      <Card className="h-full transition-colors hover:border-primary/50">
                        {/* Cover strip: only once the worker has a thumb.
                            No cover (or still pending/failed) keeps the card
                            exactly as T3.1 built it — no gray placeholder. */}
                        {world.cover_status === 'ready' && (
                          <img
                            src={worldCoverThumbUrl(world.id, world.cover_version)}
                            alt=""
                            className="mb-3 aspect-video w-full rounded object-cover"
                          />
                        )}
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

      <CreateWorldDialog open={creating} onOpenChange={setCreating} />
      <ImportWorldDialog open={importing} onOpenChange={setImporting} />
    </div>
  )
}

function CreateWorldDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [nameError, setNameError] = useState<string | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)

  const closeAndReset = () => {
    onOpenChange(false)
    setName('')
    setDescription('')
    setNameError(null)
    createWorld.reset()
  }

  const createWorld = useMutation({
    ...createWorldMutation(),
    onSuccess: async (world) => {
      await queryClient.invalidateQueries({ queryKey: listWorldsQueryKey() })
      closeAndReset()
      navigate(`/worlds/${world.id}`)
    },
  })

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => (next ? onOpenChange(true) : closeAndReset())}
      title="Create world"
    >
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
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={closeAndReset}>
            Cancel
          </Button>
          <Button type="submit" disabled={createWorld.isPending}>
            {createWorld.isPending ? 'Creating…' : 'Create world'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
