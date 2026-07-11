import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router'
import { loginMutation } from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { Button, Card, ErrorText, Input, Label } from '../../components/ui'

export default function LoginPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')

  const login = useMutation({
    ...loginMutation(),
    onSuccess: async () => {
      await queryClient.invalidateQueries()
      navigate('/')
    },
  })

  return (
    <div className="flex min-h-screen items-center justify-center bg-stone-50 px-4">
      <Card className="w-full max-w-sm">
        <h1 className="mb-1 text-xl font-semibold text-stone-900">Loreweave</h1>
        <p className="mb-6 text-sm text-stone-500">Log in to your worlds</p>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            login.mutate({ body: { email, password } })
          }}
        >
          <div>
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <ErrorText>{login.isError ? errorDetail(login.error) : null}</ErrorText>
          <Button type="submit" className="w-full" disabled={login.isPending}>
            {login.isPending ? 'Logging in…' : 'Log in'}
          </Button>
        </form>
        <p className="mt-4 text-center text-sm text-stone-500">
          New here?{' '}
          <Link className="font-medium text-indigo-600 hover:underline" to="/register">
            Create an account
          </Link>
        </p>
      </Card>
    </div>
  )
}
