import { useId, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  createRelationshipTypeMutation,
  listRelationshipTypesQueryKey,
} from '../../api/generated/@tanstack/react-query.gen'
import type { RelationshipTypeOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import { Button, Checkbox, ErrorText, Input, Label, useToast } from '../../components/ui'
import { requiredError } from '../forms/validation'

export default function NewRelationshipTypeForm({
  worldId,
  onCreated,
}: {
  worldId: string
  onCreated?: (type: RelationshipTypeOut) => void
}) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const id = useId()
  const [forward, setForward] = useState('')
  const [inverse, setInverse] = useState('')
  const [symmetric, setSymmetric] = useState(false)
  const [errors, setErrors] = useState<{ forward?: string | null; inverse?: string | null }>({})
  const forwardRef = useRef<HTMLInputElement>(null)
  const inverseRef = useRef<HTMLInputElement>(null)
  const create = useMutation({
    ...createRelationshipTypeMutation(),
    onSuccess: (type) => {
      setForward('')
      setInverse('')
      setSymmetric(false)
      toast.success('Relationship type created')
      // In the list right away, so that it can be picked by `onCreated`.
      const queryKey = listRelationshipTypesQueryKey({ path: { world_id: worldId } })
      queryClient.setQueryData<RelationshipTypeOut[]>(queryKey, (types) => types && [...types, type])
      void queryClient.invalidateQueries({ queryKey })
      onCreated?.(type)
    },
  })

  const submit = () => {
    const found = {
      forward: requiredError('New relationship type', forward),
      inverse: symmetric || inverse.trim() ? null : 'How does it read from the other end?',
    }
    setErrors(found)
    if (found.forward) forwardRef.current?.focus()
    else if (found.inverse) inverseRef.current?.focus()
    else
      create.mutate({
        path: { world_id: worldId },
        body: {
          forward_label: forward.trim(),
          inverse_label: symmetric ? null : inverse.trim(),
          is_directional: !symmetric,
        },
      })
  }

  return (
    <form
      className="space-y-2"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <div className="flex flex-wrap items-start gap-2">
        <div className="grow basis-48">
          <Label htmlFor={`${id}-forward`}>New relationship type</Label>
          <Input
            id={`${id}-forward`}
            ref={forwardRef}
            required
            placeholder={symmetric ? 'e.g. neighbour of' : 'e.g. mentor of'}
            maxLength={100}
            value={forward}
            onChange={(e) => {
              setForward(e.target.value)
              setErrors({ ...errors, forward: null })
            }}
            error={!!errors.forward}
            aria-describedby={errors.forward ? `${id}-forward-error` : undefined}
          />
          <ErrorText id={`${id}-forward-error`}>{errors.forward}</ErrorText>
        </div>
        {!symmetric && (
          <div className="grow basis-48">
            <Label htmlFor={`${id}-inverse`}>From the other end</Label>
            <Input
              id={`${id}-inverse`}
              ref={inverseRef}
              required
              placeholder="e.g. pupil of"
              maxLength={100}
              value={inverse}
              onChange={(e) => {
                setInverse(e.target.value)
                setErrors({ ...errors, inverse: null })
              }}
              error={!!errors.inverse}
              aria-describedby={errors.inverse ? `${id}-inverse-error` : undefined}
            />
            <ErrorText id={`${id}-inverse-error`}>{errors.inverse}</ErrorText>
          </div>
        )}
      </div>
      <Checkbox
        label="Reads the same from both ends"
        checked={symmetric}
        onCheckedChange={setSymmetric}
      />
      <Button type="submit" disabled={create.isPending}>
        Create relationship type
      </Button>
      <ErrorText>
        {create.isError
          ? errorDetail(create.error, 'Could not create relationship type')
          : null}
      </ErrorText>
    </form>
  )
}
