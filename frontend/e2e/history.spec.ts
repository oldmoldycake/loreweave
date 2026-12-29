import { expect, expectToFit, newWorld, test } from './support.ts'

test('an edit that turns out wrong can be taken back', async ({ newPerson }) => {
  const page = await newPerson('Ana')
  const world = await newWorld(page, 'Aria', { Mira: { summary: 'Keeper of the light' } })

  await page.goto(`${world.url}/entities/${world.ids.Mira}`)
  await page.getByRole('link', { name: 'Edit' }).click()
  await page.getByLabel('Summary').fill('Keeper of the dark')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Keeper of the dark')).toBeVisible()
  await expectToFit(page)

  await page.getByRole('link', { name: 'History' }).click()
  await expect(page.getByRole('link', { name: /^Summary/ })).toBeVisible()
  await expectToFit(page)
  await page.getByRole('link', { name: /^Summary/ }).click()
  await expect(page.locator('del')).toHaveText('light')
  await expect(page.locator('ins')).toHaveText('dark')
  await expectToFit(page)

  await page.getByRole('link', { name: 'Older' }).click()
  await page.getByRole('link', { name: 'Restore' }).click()
  await expect(page.getByLabel('Summary')).toHaveValue('Keeper of the light')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('heading', { name: 'Mira' })).toBeVisible()
  await expect(page.getByText('Keeper of the light')).toBeVisible()
})
