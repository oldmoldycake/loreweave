import { useRef, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { changePasswordMutation } from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { Button, ErrorText, useToast } from '../../components/ui'
import { PasswordField } from '../auth/PasswordField'
import { passwordError, requiredError } from '../forms/validation'

export default function ChangePasswordForm({ email }: { email: string }) {
  const toast = useToast()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [errors, setErrors] = useState<{ current?: string | null; next?: string | null }>({})
  const currentRef = useRef<HTMLInputElement>(null)
  const nextRef = useRef<HTMLInputElement>(null)
  const change = useMutation({
    ...changePasswordMutation(),
    onSuccess: () => {
      setCurrent('')
      setNext('')
      toast.success('Password changed')
    },
  })

  return (
    <form
      className="max-w-sm space-y-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        const found = {
          current: requiredError('Current password', current),
          next: passwordError(next),
        }
        setErrors(found)
        if (found.current) {
          currentRef.current?.focus()
          return
        }
        if (found.next) {
          nextRef.current?.focus()
          return
        }
        change.mutate({ body: { current_password: current, new_password: next } })
      }}
    >
      {/* Tells password managers which saved login to update. */}
      <input type="text" autoComplete="username" value={email} readOnly hidden />
      <PasswordField
        id="current-password"
        label="Current password"
        ref={currentRef}
        value={current}
        onChange={(value) => {
          setCurrent(value)
          setErrors((p) => ({ ...p, current: null }))
        }}
        error={errors.current}
      />
      <PasswordField
        id="new-password"
        label="New password"
        isNew
        ref={nextRef}
        value={next}
        onChange={(value) => {
          setNext(value)
          setErrors((p) => ({ ...p, next: null }))
        }}
        error={errors.next}
      />
      <p className="text-sm text-ink-muted">This logs you out on all your other devices.</p>
      <ErrorText>{change.isError ? errorDetail(change.error) : null}</ErrorText>
      <Button type="submit" disabled={change.isPending}>
        {change.isPending ? 'Saving…' : 'Change password'}
      </Button>
    </form>
  )
}
