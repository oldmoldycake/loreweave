import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  getWorldQueryKey,
  listWorldsQueryKey,
  updateWorldMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import type { WorldOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import {
  Button,
  Card,
  ErrorText,
  Input,
  Label,
  SectionRule,
  Textarea,
  useToast,
} from '../../components/ui'
import { requiredError } from '../forms/validation'

/** Name and description, for owners and editors. */
export default function WorldDetailsSection({ world }: { world: WorldOut }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [name, setName] = useState(world.name)
  const [description, setDescription] = useState(world.description)
  const [nameError, setNameError] = useState<string | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)

  const update = useMutation({
    ...updateWorldMutation(),
    onSuccess: (data) => {
      queryClient.setQueryData(getWorldQueryKey({ path: { world_id: world.id } }), data)
      void queryClient.invalidateQueries({ queryKey: listWorldsQueryKey() })
      setName(data.name)
      setDescription(data.description)
      toast.success('World saved')
    },
  })
  const changes = {
    ...(name.trim() !== world.name && { name: name.trim() }),
    ...(description.trim() !== world.description && { description: description.trim() }),
  }

  return (
    <section className="space-y-3" aria-label="name and description">
      <SectionRule>Name and description</SectionRule>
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
            update.mutate({ path: { world_id: world.id }, body: changes })
          }}
        >
          <div>
            <Label htmlFor="world-name">Name</Label>
            <Input
              id="world-name"
              ref={nameRef}
              required
              maxLength={200}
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
            <Textarea
              id="world-description"
              rows={3}
              maxLength={10_000}
              placeholder="A short pitch for this world"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          {world.published && (
            <p className="text-sm text-ink-muted">
              The public link stays the same when you change the name.
            </p>
          )}
          <ErrorText>
            {update.isError ? errorDetail(update.error, 'Could not save the world') : null}
          </ErrorText>
          <Button
            type="submit"
            disabled={update.isPending || Object.keys(changes).length === 0}
          >
            {update.isPending ? 'Saving…' : 'Save'}
          </Button>
        </form>
      </Card>
    </section>
  )
}
