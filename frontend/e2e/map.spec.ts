import type { Page } from '@playwright/test'
import { api, expect, newWorld, test } from './support.ts'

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

/** A map with these pins on it, open on the page. Answers with what it takes
 * to tell where things are, and which changes the page has sent. */
async function mapWithPins(page: Page, pins: Record<string, { x: number; y: number }>) {
  const world = await newWorld(page, 'Aria')
  const created = await page.request.post(`/api/worlds/${world.id}/maps`, {
    headers: { 'X-Requested-With': 'XMLHttpRequest' },
    multipart: { name: 'The coast', file: await picture(page, 'coast.png', 'teal', 1200, 800) },
  })
  const path = `/worlds/${world.id}/maps/${(await created.json()).id}`
  for (const [label, geometry] of Object.entries(pins))
    await api(page, 'POST', `${path}/features`, { kind: 'pin', label, geometry })

  const changes: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'PATCH') changes.push(r.postData() ?? '')
  })
  // Positions count here: the map has to jump to its place, not glide there.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(path)
  const map = page.getByRole('main').locator('img')
  // The worker makes the version that's shown here.
  await expect(map).toBeVisible({ timeout: 20_000 })
  const pin = (name: string) => page.getByRole('button', { name, exact: true })
  return {
    path,
    changes,
    pin,
    /** Left, top and width of the picture on the screen. */
    view: async () => {
      const { x, y, width } = (await map.boundingBox())!
      return [x, y, width].map(Math.round)
    },
    /** The middle of a pin's dot. */
    dot: async (name: string) => {
      const { x, y, width } = (await pin(name).boundingBox())!
      return [x + width / 2, y + 7] as const
    },
  }
}

test('looking around a map moves nothing on it', async ({ newPerson }) => {
  const page = await newPerson('Ana')
  const { path, changes, pin, view, dot } = await mapWithPins(page, {
    Lighthouse: { x: 0.5, y: 0.5 },
    Harbour: { x: 0.05, y: 0.95 },
  })

  await test.step('the right button moves neither a pin nor the map', async () => {
    const before = await view()
    const [x, y] = await dot('Lighthouse')
    for (const start of [[x, y], [x + 100, y + 60]] as const) {
      await page.mouse.move(...start)
      await page.mouse.down({ button: 'right' })
      await page.mouse.move(x + 200, y - 80, { steps: 5 })
      await page.mouse.up({ button: 'right' })
      await page.keyboard.press('Escape') // the menu of the browser
      await page.mouse.move(x - 200, y + 80, { steps: 5 })
    }
    expect(await view()).toEqual(before)
    expect(await dot('Lighthouse')).toEqual([x, y])
  })

  await test.step('the wheel zooms to the pin it is over', async () => {
    const [[, , width], [x, y]] = [await view(), await dot('Lighthouse')]
    await page.mouse.move(x, y)
    await page.mouse.wheel(0, -500)
    await expect.poll(async () => (await view())[2]).toBeGreaterThan(width * 1.5)
  })

  await test.step('Tab brings a pin into view, and the next one goes where the click is', async () => {
    const canvas = page.getByTestId('map-canvas')
    const room = (await canvas.boundingBox())!
    await expect(pin('Harbour')).not.toBeInViewport()
    await pin('Lighthouse').focus()
    const order = await page.locator('.map-pin').evaluateAll((all) => all.map((el) => el.ariaLabel))
    await page.keyboard.press(order[0] === 'Lighthouse' ? 'Tab' : 'Shift+Tab')
    await expect(pin('Harbour')).toBeFocused()
    await expect(pin('Harbour')).toBeInViewport({ ratio: 1 })
    expect(await canvas.evaluate((el) => [el.scrollLeft, el.scrollTop])).toEqual([0, 0])

    await page.keyboard.press('p')
    const target = [room.x + room.width / 2 + 60, room.y + room.height / 2 - 90] as const
    await page.mouse.click(...target)
    await expect(pin('New pin')).toBeVisible()
    const [x, y] = await dot('New pin')
    expect(Math.abs(x - target[0])).toBeLessThan(2)
    expect(Math.abs(y + 7 - target[1])).toBeLessThan(2) // its foot is where it stands
    const features = await api(page, 'GET', `${path}/features`)
    const { geometry } = features.find((f: { label: string }) => f.label === 'New pin')
    const [left, top, width] = await view()
    expect(geometry.x).toBeCloseTo((target[0] - left) / width, 2)
    expect(geometry.y).toBeCloseTo((target[1] - top) / ((width * 800) / 1200), 2)
  })
  expect(changes).toEqual([])
})

test('a pin can be dropped next to others, and joins them', async ({ newPerson }) => {
  const page = await newPerson('Ana')
  const { changes, pin, dot } = await mapWithPins(page, {
    Lighthouse: { x: 0.2, y: 0.2 },
    Harbour: { x: 0.6, y: 0.6 },
    Market: { x: 0.605, y: 0.6 },
  })
  const [x, y] = await dot('Harbour')
  await page.mouse.move(...(await dot('Lighthouse')))
  await page.mouse.down()
  await page.mouse.move(x + 9, y + 12, { steps: 8 })
  // It's still there, and still follows the mouse.
  await page.mouse.move(x + 6, y + 9, { steps: 3 })
  expect(await dot('Lighthouse')).toEqual([x + 6, y + 2]) // held by its foot
  await page.mouse.up()
  await expect(page.getByText('Pin moved')).toBeVisible()
  await expect(pin('3 pins')).toBeVisible()
  expect(changes).toHaveLength(1)
  const { geometry } = JSON.parse(changes[0])
  expect(geometry.x).toBeCloseTo(0.6, 1)
  expect(geometry.y).toBeCloseTo(0.6, 1)
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('a finger on a pin moves the map, and a tap opens its card', async ({ newPerson }) => {
    const page = await newPerson('Ana')
    const { changes, pin, view, dot } = await mapWithPins(page, { Lighthouse: { x: 0.5, y: 0.5 } })
    const card = page.getByRole('dialog', { name: 'Lighthouse' })

    // Playwright itself can only tap.
    const browser = await page.context().newCDPSession(page)
    /** Puts fingers down at these places and moves each by `(dx, dy)`. */
    const slide = async (fingers: { from: readonly [number, number]; by: [number, number] }[]) => {
      const touch = (type: string, part: number) =>
        browser.send('Input.dispatchTouchEvent', {
          type: type as 'touchMove',
          touchPoints: fingers.map(({ from, by }, id) => ({
            x: from[0] + by[0] * part,
            y: from[1] + by[1] * part,
            id,
          })),
        })
      await touch('touchStart', 0)
      for (let step = 1; step <= 10; step++) await touch('touchMove', step / 10)
      await browser.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    }

    await test.step('swipe', async () => {
      const [[left, , width], from] = [await view(), await dot('Lighthouse')]
      // Sideways: the whole height of the map fits on the screen.
      await slide([{ from, by: [90, 20] }])
      await expect.poll(async () => (await view())[0] - left).toBeGreaterThan(60)
      expect((await view())[2]).toBe(width)
      await expect(card).toBeHidden()
    })

    await test.step('two fingers, one of them on the pin', async () => {
      const [[, , width], from] = [await view(), await dot('Lighthouse')]
      await slide([
        { from, by: [-60, -60] },
        { from: [from[0] + 60, from[1] + 60], by: [60, 60] },
      ])
      await expect.poll(async () => (await view())[2]).toBeGreaterThan(width * 1.5)
    })

    await test.step('tap', async () => {
      const before = await view()
      await pin('Lighthouse').tap()
      await expect(card).toBeVisible()
      await page.waitForTimeout(600) // a second tap right away would be a double one
      await pin('Lighthouse').tap()
      await expect(card).toBeHidden()
      // A double tap opens it as well, instead of opening and closing it.
      await page.waitForTimeout(600)
      await pin('Lighthouse').tap()
      await pin('Lighthouse').tap()
      await expect(card).toBeVisible()
      await page.waitForTimeout(600)
      await expect(card).toBeVisible()
      expect(await view()).toEqual(before)
    })
    expect(changes).toEqual([])
  })
})
