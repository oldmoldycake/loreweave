import { useQuery } from '@tanstack/react-query'
import { getAuthConfigOptions } from '../../api/generated/@tanstack/react-query.gen'
import { Card, SectionRule } from '../../components/ui'
import { useMe } from '../auth/useAuth'
import ChangeEmailForm from './ChangeEmailForm'
import ChangePasswordForm from './ChangePasswordForm'
import DeleteAccountSection from './DeleteAccountSection'
import DisplayNameForm from './DisplayNameForm'

export default function AccountPage() {
  const me = useMe()
  const config = useQuery(getAuthConfigOptions())
  if (!me.data || config.isPending) return null
  const usesPassword = config.data?.password_auth !== false && me.data.has_password
  const provider = config.data?.oidc.provider_name ?? 'SSO'
  const emailChange = config.data?.email_change

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-10">
      <div>
        <h1 className="font-display text-2xl font-semibold text-ink">Your account</h1>
        <p className="mt-1 text-sm text-ink-muted">
          {me.data.display_name} · {me.data.email}
        </p>
      </div>
      <section className="space-y-3" aria-label="profile">
        <SectionRule>Profile</SectionRule>
        <Card>
          <DisplayNameForm displayName={me.data.display_name} />
        </Card>
      </section>
      <section className="space-y-3" aria-label="email">
        <SectionRule>Email</SectionRule>
        <Card>
          {!usesPassword ? (
            <p className="text-sm text-ink-muted">
              You sign in with {provider}, so your email can't be changed here.
            </p>
          ) : emailChange === 'off' ? (
            <p className="text-sm text-ink-muted">
              This server can't send emails to check a new address, so yours can't be changed here.
            </p>
          ) : (
            <ChangeEmailForm email={me.data.email} byLink={emailChange === 'by_link'} />
          )}
        </Card>
      </section>
      <section className="space-y-3" aria-label="password">
        <SectionRule>Password</SectionRule>
        <Card>
          {usesPassword ? (
            <ChangePasswordForm email={me.data.email} />
          ) : (
            <p className="text-sm text-ink-muted">
              You sign in with {provider}, so there's no password here.
            </p>
          )}
        </Card>
      </section>
      <DeleteAccountSection email={me.data.email} usesPassword={usesPassword} />
    </div>
  )
}
