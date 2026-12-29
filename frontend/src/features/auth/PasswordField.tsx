import type { Ref } from 'react'
import { ErrorText, Input, Label } from '../../components/ui'
import { PASSWORD_HINT } from '../forms/validation'

/** A labelled password input. `isNew` adds the length hint and lets password
 * managers suggest one. */
export function PasswordField({
  id,
  label,
  value,
  onChange,
  error,
  isNew = false,
  ref,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  error?: string | null
  isNew?: boolean
  ref?: Ref<HTMLInputElement>
}) {
  const describedBy = [isNew && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ')
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      {isNew && (
        <p id={`${id}-hint`} className="mb-1 text-xs text-ink-faint">
          {PASSWORD_HINT}
        </p>
      )}
      <Input
        id={id}
        ref={ref}
        type="password"
        autoComplete={isNew ? 'new-password' : 'current-password'}
        required
        maxLength={128}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        error={!!error}
        aria-describedby={describedBy || undefined}
      />
      <ErrorText id={`${id}-error`}>{error}</ErrorText>
    </div>
  )
}
