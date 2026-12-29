import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router'
import {
  getAuthConfigOptions,
  loginMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { BrandMark, Button, Card, ErrorText, Input, Label, buttonClasses } from '../../components/ui'
import { invitationIn, safeNext } from './nextParam'
import { emailError, requiredError } from '../forms/validation'

export default function LoginPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [searchParams] = useSearchParams()
  const next = safeNext(searchParams.get('next'))
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [fieldErrors, setFieldErrors] = useState<{
    email?: string | null
    password?: string | null
  }>({})
  const emailRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)

  const config = useQuery(getAuthConfigOptions())
  const showPasswordForm = config.data?.password_auth !== false
  const oidc = config.data?.oidc
  const signUp = config.data?.sign_up ?? 'open'
  const canSignUp = signUp === 'open' || (signUp === 'invited' && invitationIn(next) !== null)

  const login = useMutation({
    ...loginMutation(),
    onSuccess: async () => {
      await queryClient.invalidateQueries()
      navigate(next)
    },
  })

  const ssoHref =
    next !== '/'
      ? `/api/auth/oidc/login?next=${encodeURIComponent(next)}`
      : '/api/auth/oidc/login'

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-ground px-4">
      <BrandMark />
      <p className="mb-6 text-sm text-ink-muted">Weave your worlds.</p>
      <Card className="w-full max-w-sm">
        <h1 className="mb-6 font-display text-xl font-semibold text-ink">Log in to your worlds</h1>
        {oidc?.enabled && (
          // Plain anchor: the OAuth redirect dance is a full-page
          // navigation, not an XHR.
          <a href={ssoHref} className={`${buttonClasses('primary', 'md')} mb-4 w-full`}>
            Continue with {oidc.provider_name}
          </a>
        )}
        {showPasswordForm && (
          <form
            className="space-y-4"
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              const errors = {
                email: emailError('Email', email),
                password: requiredError('Password', password),
              }
              setFieldErrors(errors)
              if (errors.email) {
                emailRef.current?.focus()
                return
              }
              if (errors.password) {
                passwordRef.current?.focus()
                return
              }
              login.mutate({ body: { email, password } })
            }}
          >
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
              <Input
                id="password"
                ref={passwordRef}
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value)
                  setFieldErrors((p) => ({ ...p, password: null }))
                }}
                error={!!fieldErrors.password}
                aria-describedby={fieldErrors.password ? 'password-error' : undefined}
              />
              <ErrorText id="password-error">{fieldErrors.password}</ErrorText>
              <Link
                className="mt-1 inline-block text-xs text-ink-muted hover:text-primary hover:underline"
                to="/forgot-password"
              >
                Forgot your password?
              </Link>
            </div>
            <ErrorText>{login.isError ? errorDetail(login.error) : null}</ErrorText>
            <Button type="submit" className="w-full" disabled={login.isPending}>
              {login.isPending ? 'Logging in…' : 'Log in'}
            </Button>
          </form>
        )}
        {showPasswordForm && canSignUp && (
          <p className="mt-4 border-t border-dashed border-hairline pt-4 text-center text-sm text-ink-muted">
            New here?{' '}
            <Link
              className="font-medium text-primary hover:underline"
              to={next !== '/' ? `/register?next=${encodeURIComponent(next)}` : '/register'}
            >
              Create an account
            </Link>
          </p>
        )}
      </Card>
    </div>
  )
}
