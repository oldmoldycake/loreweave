import type { Page } from '@playwright/test'
import { expect, newWorld, test } from './support.ts'

/** An image file of one color. */
async function picture(page: Page, name: string, color: string, width: number, height: number) {
  const address = await page.evaluate(
    ([color, width, height]) => {
      const canvas = document.createElement('canvas')
      Object.assign(canvas, { width, height })
      const paint = canvas.getContext('2d')!
      paint.fillStyle = color
      paint.fillRect(0, 0, width, height)
      return canvas.toDataURL('image/png')
    },
    [color, width, height] as const,
  )
  return { name, mimeType: 'image/png', buffer: Buffer.from(address.split(',')[1], 'base64') }
}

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

  // From here on, positions on the map count: it has to jump to its place, not
  // glide there while they're measured.
  await page.emulateMedia({ reducedMotion: 'reduce' })

  await test.step('everything on the map can be reached next to the tools', async () => {
    // Playwright refuses to click what something else covers.
    for (const name of ['Zoom in', 'Zoom out', 'Fit view', 'Filters', 'Filters'])
      await page.getByRole('button', { name, exact: true }).click()
    const canvas = page.getByTestId('map-canvas')
    const [picture, room] = [(await map.boundingBox())!, (await canvas.boundingBox())!]
    expect(picture.x + picture.width).toBeLessThanOrEqual(room.x + room.width)
  })

  await test.step('draw a line, name it, and move its corner', async () => {
    const picture = (await map.boundingBox())!
    const at = (x: number, y: number) =>
      [picture.x + picture.width * x, picture.y + picture.height * y] as const
    await page.getByRole('button', { name: /^Line/ }).click()
    await page.mouse.click(...at(0.2, 0.7))
    await page.mouse.click(...at(0.4, 0.8))
    await page.mouse.dblclick(...at(0.6, 0.7))
    const inspector = page.getByRole('region', { name: 'Selected feature' })
    await expect(inspector.getByText('Line · 3 corners')).toBeVisible()
    const saved = async (change: () => Promise<void>) => {
      const answer = page.waitForResponse((r) => r.request().method() === 'PATCH')
      await change()
      expect((await answer).ok()).toBe(true)
    }

    // As thick on screen as it's meant to be, whatever the zoom.
    const line = page.locator('[data-outline]')
    const zoom = picture.width / Number(await map.getAttribute('width'))
    expect(Number(await line.getAttribute('stroke-width')) * zoom).toBeCloseTo(4.5, 1)

    await inspector.getByLabel('feature label').fill('North road')
    await page.mouse.move(...at(0.4, 0.8))
    await page.mouse.down()
    await page.mouse.move(...at(0.45, 0.5), { steps: 5 })
    await saved(() => page.mouse.up())
    // Putting it away saves the name.
    await saved(() => page.mouse.click(...at(0.9, 0.9)))

    await page.reload()
    await expect(line).toBeVisible()
    await expect(page.getByText('North road')).toBeVisible()
    await expect
      .poll(async () => (await line.boundingBox())!.y, { message: 'top of the line' })
      .toBeLessThan(at(0, 0.55)[1])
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

test('a replaced map image shows at once', async ({ newPerson }) => {
  const page = await newPerson('Ana')
  const world = await newWorld(page, 'Aria')
  await page.goto(`${world.url}/maps`)
  const red = await picture(page, 'red.png', 'red', 400, 200)
  const blue = await picture(page, 'blue.png', 'blue', 300, 600)
  const map = page.getByRole('main').locator('img')
  const expectWidth = (width: number) =>
    // The worker makes the version that's shown here.
    expect(map).toHaveJSProperty('naturalWidth', width, { timeout: 20_000 })

  await page.getByRole('button', { name: 'Add map' }).click()
  await page.getByLabel('new map name').fill('The coast')
  await page.getByLabel('Choose image').setInputFiles(red)
  await expectWidth(400)

  // From here on by clicking alone: the page is never loaded again.
  const toTheList = () => page.getByRole('link', { name: 'Maps', exact: true }).click()
  await toTheList()
  await expectWidth(400)
  await page.getByRole('button', { name: 'Replace image' }).click()
  await page.getByLabel('Choose image').setInputFiles(blue)
  await expect(page.getByRole('dialog', { name: 'Replace image' })).toBeHidden()
  // On the map's own page, and then on the list.
  await page.getByRole('button', { name: 'The coast' }).click()
  await expectWidth(300)
  await expect(map).toHaveJSProperty('naturalHeight', 600)
  await toTheList()
  await expect(page.getByRole('img', { name: 'The coast' })).toHaveJSProperty('naturalHeight', 512)
})
