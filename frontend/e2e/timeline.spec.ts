import { expect, newWorld, saveAndView, test } from './support.ts'

test('a dated entity shows up on the timeline', async ({ newPerson }) => {
  const page = await newPerson('Ana')
  const world = await newWorld(page, 'Aria', { 'The Long Winter': {}, Mira: {} })

  await page.goto(`${world.url}/entities/${world.ids['The Long Winter']}/edit`)
  await page.getByRole('button', { name: 'Details' }).click()
  const from = page.getByRole('group', { name: 'From' })
  await from.getByLabel('Era').click()
  await page.getByRole('option', { name: 'CE', exact: true }).click()
  await from.getByLabel('Year').fill('743')
  await saveAndView(page)
  await expect(page.getByText('from CE 743')).toBeVisible()

  await page.goto(`${world.url}/timeline`)
  await expect(page.getByRole('link', { name: 'The Long Winter' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Mira' })).toBeHidden()
})
