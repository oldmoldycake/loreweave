import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  getAuthConfigOptions,
  getAuthConfigQueryKey,
  updateSettingsMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { Card, Checkbox, ErrorText, SectionRule, SkeletonRows, useToast } from '../../components/ui'

export default function SignUpSection() {
  const queryClient = useQueryClient()
  const toast = useToast()
  const config = useQuery(getAuthConfigOptions())
  const update = useMutation({
    ...updateSettingsMutation(),
    onSuccess: async (_data, { body }) => {
      await queryClient.invalidateQueries({ queryKey: getAuthConfigQueryKey() })
      toast.success(body.open_signup ? 'Anyone can sign up now' : 'Only invited people can sign up now')
    },
  })
  const oidc = config.data?.oidc

  return (
    <section className="space-y-3" aria-label="new accounts">
      <SectionRule>New accounts</SectionRule>
      <Card className="space-y-2 text-sm text-ink-muted">
        {config.isPending && <SkeletonRows count={1} />}
        <ErrorText>
          {config.isError ? errorDetail(config.error, 'Could not load the settings') : null}
        </ErrorText>
        {config.data?.password_auth &&
          (config.data.sign_up === 'off' ? (
            <p>
              The sign-up form is switched off by <code>REGISTRATION_ENABLED</code> in the server's
              configuration.
            </p>
          ) : (
            <>
              <Checkbox
                label="Anyone can create an account"
                checked={config.data.sign_up === 'open'}
                disabled={update.isPending}
                onCheckedChange={(open) => update.mutate({ body: { open_signup: open } })}
              />
              <p>
                When this is off, only people invited to a world can. Everyone with an account can
                invite people to the worlds they own.
              </p>
            </>
          ))}
        {oidc?.enabled && (
          <p>
            Anyone who can sign in with {oidc.provider_name} gets an account the first time they do.
          </p>
        )}
        <ErrorText>
          {update.isError ? errorDetail(update.error, 'Could not save the setting') : null}
        </ErrorText>
      </Card>
    </section>
  )
}
