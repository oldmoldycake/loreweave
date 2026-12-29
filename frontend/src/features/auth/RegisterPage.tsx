import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router'
import {
  getAuthConfigOptions,
  registerMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { BrandMark, Button, Card, ErrorText, Input, Label } from '../../components/ui'
import { invitationIn, safeNext } from './nextParam'
import { PASSWORD_HINT, emailError, passwordError, requiredError } from '../forms/validation'

export default function RegisterPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [searchParams] = useSearchParams()
  const next = safeNext(searchParams.get('next'))
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [fieldErrors, setFieldErrors] = useState<{
    displayName?: string | null
    email?: string | null
    password?: string | null
  }>({})
  const nameRef = useRef<HTMLInputElement>(null)
  const emailRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)

  const config = useQuery(getAuthConfigOptions())
  const showPasswordForm = config.data?.password_auth !== false
  const signUp = config.data?.sign_up ?? 'open'
  const invitation = invitationIn(next)

  const register = useMutation({
    ...registerMutation(),
    onSuccess: async () => {
      await queryClient.invalidateQueries()
      navigate(next)
    },
  })

  const loginHref = next !== '/' ? `/login?next=${encodeURIComponent(next)}` : '/login'

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-ground px-4">
      <BrandMark />
      <p className="mb-6 text-sm text-ink-muted">Weave your worlds.</p>
      <Card className="w-full max-w-sm">
        <h1 className="mb-1 font-display text-xl font-semibold text-ink">Create your account</h1>
        <p className="mb-6 text-sm text-ink-muted">Start weaving worlds</p>
        {showPasswordForm && signUp === 'off' ? (
          <p className="text-sm text-ink-muted">This server doesn't take new accounts.</p>
        ) : showPasswordForm && signUp === 'invited' && !invitation ? (
          <p className="text-sm text-ink-muted">
            You need an invitation to create an account here. Open the link you were sent, or ask
            someone with an account to invite you to their world.
          </p>
        ) : showPasswordForm ? (
          <form
            className="space-y-4"
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              const errors = {
                displayName: requiredError('Display name', displayName),
                email: emailError('Email', email),
                password: passwordError(password),
              }
              setFieldErrors(errors)
              if (errors.displayName) {
                nameRef.current?.focus()
                return
              }
              if (errors.email) {
                emailRef.current?.focus()
                return
              }
              if (errors.password) {
                passwordRef.current?.focus()
                return
              }
              register.mutate({
                body: { display_name: displayName, email, password, invitation },
              })
            }}
          >
            <div>
              <Label htmlFor="display_name">Display name</Label>
              <Input
                id="display_name"
                ref={nameRef}
                required
                maxLength={120}
                value={displayName}
                onChange={(e) => {
                  setDisplayName(e.target.value)
                  setFieldErrors((p) => ({ ...p, displayName: null }))
                }}
                error={!!fieldErrors.displayName}
                aria-describedby={fieldErrors.displayName ? 'display_name-error' : undefined}
              />
              <ErrorText id="display_name-error">{fieldErrors.displayName}</ErrorText>
            </div>
            <div>
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                ref={emailRef}
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value)
                  setFieldErrors((p) => ({ ...p, email: null }))
                }}
                error={!!fieldErrors.email}
                aria-describedby={fieldErrors.email ? 'email-error' : undefined}
              />
              <ErrorText id="email-error">{fieldErrors.email}</ErrorText>
            </div>
            <div>
              <Label htmlFor="password">Password</Label>
              <p id="password-hint" className="mb-1 text-xs text-ink-faint">
                {PASSWORD_HINT}
              </p>
              <Input
                id="password"
                ref={passwordRef}
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value)
                  setFieldErrors((p) => ({ ...p, password: null }))
                }}
                error={!!fieldErrors.password}
                aria-describedby={
                  fieldErrors.password ? 'password-hint password-error' : 'password-hint'
                }
              />
              <ErrorText id="password-error">{fieldErrors.password}</ErrorText>
            </div>
            <ErrorText>{register.isError ? errorDetail(register.error) : null}</ErrorText>
            <Button type="submit" className="w-full" disabled={register.isPending}>
              {register.isPending ? 'Creating…' : 'Create account'}
            </Button>
          </form>
        ) : (
          <p className="text-sm text-ink-muted">
            Registration uses your identity provider.{' '}
            <Link className="font-medium text-primary hover:underline" to={loginHref}>
              Log in
            </Link>{' '}
            to continue with SSO.
          </p>
        )}
        {showPasswordForm && (
          <p className="mt-4 border-t border-dashed border-hairline pt-4 text-center text-sm text-ink-muted">
            Already have an account?{' '}
            <Link className="font-medium text-primary hover:underline" to={loginHref}>
              Log in
            </Link>
          </p>
        )}
      </Card>
    </div>
  )
}
