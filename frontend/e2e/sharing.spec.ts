import { choose, expect, newEmail, newWorld, PASSWORD, test } from './support.ts'

test('someone who is invited can read, and write once they may', async ({
  newPerson,
  openBrowser,
}) => {
  const owner = await newPerson('Ana')
  const world = await newWorld(owner, 'Aria', { Mira: { dev_notes: 'Dies in chapter 12.' } })
  const guest = await openBrowser()
  const email = newEmail('Bram')

  await test.step('invite them', async () => {
    await owner.goto(`${world.url}/settings`)
    await owner.getByLabel('Invite by email').fill(email)
    await choose(owner, 'Role', 'viewer')
    await owner.getByRole('button', { name: 'Create invitation' }).click()
    const link = await owner.getByLabel('join link').inputValue()
    await guest.goto(new URL(link).pathname)
  })

  await test.step('they sign up from the link', async () => {
    await expect(guest.getByRole('heading', { name: 'Ana invited you' })).toBeVisible()
    await guest.getByRole('link', { name: 'Create an account' }).click()
    await guest.getByLabel('Display name').fill('Bram')
    await guest.getByLabel('Email').fill(email)
    await guest.getByLabel('Password').fill(PASSWORD)
    await guest.getByRole('button', { name: 'Create account' }).click()
    await guest.getByRole('button', { name: 'Accept invitation as Bram' }).click()
    await expect(guest.getByRole('heading', { name: 'Aria' })).toBeVisible()
  })

  const entity = `${world.url}/entities/${world.ids.Mira}`

  await test.step('they can read, but not everything, and not edit', async () => {
    await guest.goto(entity)
    await expect(guest.getByRole('heading', { name: 'Mira' })).toBeVisible()
    await expect(guest.getByText('View graph')).toBeVisible()
    await expect(guest.getByRole('link', { name: 'Edit' })).toBeHidden()
    await expect(guest.getByText('Dies in chapter 12.')).toBeHidden()
  })

  await test.step('as an editor they can', async () => {
    await owner.reload()
    await choose(owner, 'role Bram', 'editor')
    await expect(owner.getByLabel('role Bram')).toHaveText('editor')
    await guest.reload()
    await expect(guest.getByText('Dies in chapter 12.')).toBeVisible()
    await guest.getByRole('link', { name: 'Edit' }).click()
    await guest.getByLabel('Summary').fill('Written by Bram')
    await guest.getByRole('button', { name: 'Save' }).click()
    await owner.goto(entity)
    await expect(owner.getByText('Written by Bram')).toBeVisible()
  })
})

test('a published world shows visitors what it should, and no more', async ({
  newPerson,
  openBrowser,
}) => {
  const owner = await newPerson('Ana')
  const world = await newWorld(owner, 'Aria', {
    Mira: { summary: 'Keeper of the light', dev_notes: 'Dies in chapter 12.' },
    'The Traitor': {},
  })
  const visitor = await openBrowser()

  await test.step('hide one entity', async () => {
    await owner.goto(`${world.url}/entities/${world.ids['The Traitor']}`)
    await owner.getByRole('button', { name: 'Hidden from public' }).click()
    await expect(owner.getByRole('button', { name: 'Hidden from public' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  await test.step('publish the world', async () => {
    await visitor.goto(`/p/${world.slug}`)
    await expect(visitor.getByRole('heading', { name: /doesn't exist/ })).toBeVisible()
    await owner.goto(`${world.url}/settings`)
    await owner.getByRole('checkbox', { name: 'Published' }).click()
    await expect(owner.getByText('1 entity hidden from public')).toBeVisible()
    const link = await owner.getByLabel('public link').inputValue()
    await visitor.goto(new URL(link).pathname)
  })

  await test.step('a visitor sees the rest', async () => {
    await expect(visitor.getByRole('link', { name: /Mira/ })).toBeVisible()
    await expect(visitor.getByText('The Traitor')).toBeHidden()
    await visitor.getByRole('link', { name: /Mira/ }).click()
    await expect(visitor.getByText('Keeper of the light')).toBeVisible()
    await expect(visitor.getByText('Dies in chapter 12.')).toBeHidden()
  })

  await test.step('take it offline again', async () => {
    await owner.getByRole('checkbox', { name: 'Published' }).click()
    await owner.getByRole('button', { name: 'Unpublish' }).click()
    await expect(owner.getByText('World unpublished')).toBeVisible()
    await visitor.reload()
    await expect(visitor.getByRole('heading', { name: /doesn't exist/ })).toBeVisible()
  })
})
