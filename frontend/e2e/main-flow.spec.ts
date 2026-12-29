import { choose, expect, expectToFit, newEmail, PASSWORD, test } from './support.ts'

test('from a new account to a world with linked entities', async ({ openBrowser }) => {
  const page = await openBrowser()
  const email = newEmail('Ana')

  await test.step('sign up', async () => {
    await page.goto('/')
    await page.getByRole('link', { name: 'Create an account' }).click()
    await page.getByLabel('Display name').fill('Ana')
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Password').fill(PASSWORD)
    await page.getByRole('button', { name: 'Create account' }).click()
    await expect(page.getByRole('heading', { name: 'Your worlds' })).toBeVisible()
    await expectToFit(page)
  })

  await test.step('make a world', async () => {
    await page.getByRole('button', { name: 'New world' }).click()
    const dialog = page.getByRole('dialog', { name: 'Create world' })
    await dialog.getByLabel('Name').fill('Aria')
    await dialog.getByRole('button', { name: 'Create world' }).click()
    await expect(page.getByRole('heading', { name: 'Aria' })).toBeVisible()
    await expectToFit(page)
  })

  const tab = (name: string) =>
    page.getByRole('navigation').getByRole('link', { name, exact: true })

  await test.step('add a place', async () => {
    await tab('Entities').click()
    await page.getByRole('button', { name: 'New entity' }).click()
    await choose(page, 'Type', 'Place')
    await page.getByLabel('Name').fill('Harbour of Glass')
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByRole('heading', { name: 'Harbour of Glass' })).toBeVisible()
  })

  await test.step('add a person whose text links to it', async () => {
    await tab('Entities').click()
    await page.getByRole('button', { name: 'New entity' }).click()
    await choose(page, 'Type', 'Person')
    await page.getByLabel('Name').fill('Mira')
    await page.getByLabel('Summary').fill('Keeper of the light')
    await page.getByLabel('Body (markdown)').pressSequentially('Watches over the [[Harb')
    await page.getByRole('option', { name: 'Harbour of Glass' }).click()
    await expectToFit(page)
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByRole('heading', { name: 'Mira' })).toBeVisible()
    await expect(page.getByText('Keeper of the light')).toBeVisible()
  })

  await test.step('relate them', async () => {
    await page.getByRole('button', { name: 'Add relationship' }).click()
    await choose(page, 'relationship label', 'located in')
    await page.getByPlaceholder('find an entity…').fill('Harb')
    await page.getByRole('button', { name: 'Harbour of Glass' }).click()
    await page.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(page.locator('[data-slot=relationships]')).toContainText('located in')
    await expectToFit(page)
  })

  await test.step('follow the link, and see where it came from', async () => {
    await page.getByRole('article').getByRole('link', { name: 'Harbour of Glass' }).click()
    await expect(page.getByRole('heading', { name: 'Harbour of Glass' })).toBeVisible()
    await expect(
      page.locator('[data-slot=backlinks]').getByRole('link', { name: 'Mira' }),
    ).toBeVisible()
  })

  await test.step('see both in the graph', async () => {
    await tab('Graph').click()
    await expect(page.getByRole('button', { name: 'Mira', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Harbour of Glass', exact: true })).toBeVisible()
  })

  await test.step('find one by searching', async () => {
    await tab('Entities').click()
    await page.getByPlaceholder(/search/i).fill('light')
    await expectToFit(page)
    await page.getByRole('link', { name: /Mira/ }).click()
    await expect(page.getByRole('heading', { name: 'Mira' })).toBeVisible()
  })

  await test.step('it is all still there after logging in again', async () => {
    await page.getByRole('button', { name: 'Log out' }).click()
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Password').fill(PASSWORD)
    await page.getByRole('button', { name: 'Log in', exact: true }).click()
    await page.getByRole('link', { name: /Aria/ }).click()
    await expect(page.getByRole('main').getByRole('link', { name: 'Mira' })).toBeVisible()
  })
})
