import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { updateMeMutation } from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { Button, ErrorText, Input, Label, useToast } from '../../components/ui'
import { requiredError } from '../forms/validation'

export default function DisplayNameForm({ displayName }: { displayName: string }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [name, setName] = useState(displayName)
  const [fieldError, setFieldError] = useState<string | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const save = useMutation({
    ...updateMeMutation(),
    onSuccess: async (me) => {
      setName(me.display_name)
      toast.success('Name changed')
      // Member lists and entity histories show it too.
      await queryClient.invalidateQueries()
    },
  })

  return (
    <form
      className="max-w-sm space-y-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        const error = requiredError('Display name', name)
        setFieldError(error)
        if (error) {
          nameRef.current?.focus()
          return
        }
        save.mutate({ body: { display_name: name } })
      }}
    >
      <div>
        <Label htmlFor="display-name">Display name</Label>
        <p id="display-name-hint" className="mb-1 text-xs text-ink-faint">
          What other members of your worlds see.
        </p>
        <Input
          id="display-name"
          ref={nameRef}
          autoComplete="name"
          required
          maxLength={120}
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            setFieldError(null)
          }}
          error={!!fieldError}
          aria-describedby={
            fieldError ? 'display-name-hint display-name-error' : 'display-name-hint'
          }
        />
        <ErrorText id="display-name-error">{fieldError}</ErrorText>
      </div>
      <ErrorText>{save.isError ? errorDetail(save.error) : null}</ErrorText>
      <Button type="submit" disabled={save.isPending}>
        {save.isPending ? 'Saving…' : 'Change name'}
      </Button>
    </form>
  )
}
