import { expect, newWorld, test } from './support.ts'

test('a map with a pin that leads to an entity', async ({ newPerson }) => {
  const page = await newPerson('Ana')
  const world = await newWorld(page, 'Aria', { Mira: {} })
  const map = page.getByRole('main').locator('img')

  await test.step('upload the image', async () => {
    await page.goto(`${world.url}/maps`)
    await expect(page.getByText('No maps yet')).toBeVisible()
    const image = await page.screenshot() // any picture will do
    await page.getByRole('button', { name: 'Add map' }).click()
    await page.getByLabel('new map name').fill('The coast')
    await page
      .getByLabel('Choose image')
      .setInputFiles({ name: 'coast.png', mimeType: 'image/png', buffer: image })
    // The worker makes the version that's shown here.
    await expect(map).toBeVisible({ timeout: 20_000 })
  })

  await test.step('put a pin on it', async () => {
    await page.getByRole('button', { name: /^Pin/ }).click()
    await map.click({ position: { x: 300, y: 200 } })
    const inspector = page.getByRole('region', { name: 'Selected feature' })
    await inspector.getByLabel('feature label').fill('Lighthouse')
    await inspector.getByLabel('find an entity').fill('Mira')
    await inspector.getByRole('button', { name: 'Mira' }).click()
    await inspector.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText('Feature saved')).toBeVisible()
  })

  await test.step('a dialog covers the map and everything on it', async () => {
    const tools = page.getByRole('button', { name: /^Pin/ })
    const pin = page.getByRole('button', { name: 'Lighthouse', exact: true })
    const spots = await Promise.all([tools, pin].map(async (l) => (await l.boundingBox())!))
    await page
      .getByRole('region', { name: 'Selected feature' })
      .getByRole('button', { name: 'Delete' })
      .click()
    const dialog = page.getByRole('alertdialog', { name: 'Delete this feature?' })
    await expect(dialog).toBeVisible()
    // Whatever is on top there has to be the dialog's, which isn't part of the page.
    const onTop = await dialog.evaluate(
      (el, boxes) =>
        boxes.map((b) => {
          const top = el.ownerDocument.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)
          return top?.closest('#root') ? 'the page' : 'the dialog'
        }),
      spots,
    )
    expect(onTop).toEqual(['the dialog', 'the dialog'])
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toBeHidden()
  })

  await test.step('go from the pin to the entity, and back', async () => {
    await page.reload()
    await page.getByRole('button', { name: 'Lighthouse', exact: true }).click()
    await page.getByRole('link', { name: 'Open entity' }).click()
    await expect(page.getByRole('heading', { name: 'Mira' })).toBeVisible()
    await page.getByRole('list', { name: 'On maps' }).getByRole('link', { name: /The coast/ }).click()
    await expect(page.getByRole('dialog', { name: 'Lighthouse' })).toBeVisible()
  })
})
