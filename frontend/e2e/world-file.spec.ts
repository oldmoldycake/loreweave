import { expect, newWorld, test } from './support.ts'

test('a world can be saved to a file, and made again from it', async ({ newPerson }) => {
  const page = await newPerson('Ana')
  const world = await newWorld(page, 'Aria', {
    Mira: { summary: 'Keeper of the light' },
    Bram: { body: 'Married to [[Mira]].' },
  })

  await page.goto(`${world.url}/settings`)
  const download = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Export this world' }).click()
  const file = await (await download).path()

  await page.goto('/')
  await page.getByRole('button', { name: 'Import world' }).click()
  await page.getByLabel('Choose file').setInputFiles(file)
  await expect(page.getByText('Aria was imported')).toBeVisible()
  await expect(page).not.toHaveURL(new RegExp(world.id))

  await page.getByRole('main').getByRole('link', { name: 'Bram' }).click()
  await page.getByRole('article').getByRole('link', { name: 'Mira' }).click()
  await expect(page.getByText('Keeper of the light')).toBeVisible()
})
