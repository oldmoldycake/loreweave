/// <reference lib="dom" />
import type { Page } from '@playwright/test'
import { expect, expectToFit, newWorld, save, story, test } from './support.ts'

/** Where the cards have room beside the story, and where they don't. */
const WIDE = { width: 1280, height: 720 }
const NARROW = { width: 1000, height: 720 }

const backLink = (page: Page) => page.getByRole('link', { name: 'Aria' })
const bar = (page: Page) => backLink(page).locator('..')
const shuttle = (page: Page) => page.locator('[data-shuttle]')
const cards = (page: Page) =>
  page.getByRole('region', { name: 'Linked in this story' }).getByRole('link')

/** The cloth as it is now, once there is one. */
async function pixels(page: Page): Promise<string> {
  const look = () =>
    page.locator('canvas').first().evaluate((canvas: HTMLCanvasElement) => {
      const blank = document.createElement('canvas')
      blank.width = canvas.width
      blank.height = canvas.height
      const now = canvas.toDataURL()
      return now === blank.toDataURL() ? '' : now
    })
  await expect.poll(look, 'nothing is painted').not.toBe('')
  return look()
}
// Not toBe() with the pictures themselves: a failure would print all of them.
const isSame = async (page: Page, picture: string) => (await pixels(page)) === picture

/** Tells later whether the shuttle has shown up since. It takes only a moment to
 * cross, which a slow computer could miss. */
async function watchShuttle(page: Page) {
  const seen = await shuttle(page).evaluateHandle((element: SVGElement) => {
    const seen = { crossed: false }
    const look = () => (seen.crossed ||= element.style.visibility === 'visible')
    new MutationObserver(look).observe(element, { attributes: true })
    return seen
  })
  return async () => (await seen.jsonValue()).crossed
}

/** How visible the menus are, and whether that is changing. */
const menus = (page: Page) =>
  bar(page).evaluate((element) => ({
    opacity: getComputedStyle(element).opacity,
    changing: element.getAnimations().length > 0,
  }))
const THERE = { opacity: '1', changing: false }

test('writing holds the page, and leaving asks first', async ({ newPerson }, { project }) => {
  const page = await newPerson('Ana')
  const phone = project.name === 'phone'
  const world = await newWorld(page, 'Aria', { Tomas: {}, Mira: { body: 'Keeper of the light.' } })

  await page.goto(world.url)
  await page.getByRole('link', { name: 'Continue writing' }).click()
  await expect(page.getByLabel('Name')).toHaveValue('Mira')
  const cloth = await pixels(page)

  await test.step('nothing moves while someone writes', async () => {
    await story(page).press('ControlOrMeta+End')
    await story(page).pressSequentially(' She waits for [[Tomas]].')
    // The menus fade only where a mouse can bring them back.
    if (phone) expect(await menus(page)).toEqual(THERE)
    else await expect(bar(page)).toHaveCSS('opacity', '0')
    await expect(cards(page)).toBeVisible()
    expect(await isSame(page, cloth)).toBe(true)
    await expectToFit(page)
  })

  await test.step('a phone has only a dot to say that it is not saved', async () => {
    const button = page.getByRole('button', { name: phone ? /^Save.*not saved yet$/ : /^Save$/ })
    await expect(button.locator('[aria-hidden]')).toBeVisible({ visible: phone })
    await expect(page.getByText('8 words, not saved yet')).toBeVisible({ visible: !phone })
  })

  await test.step('saving weaves the new thread in', async () => {
    const hasCrossed = await watchShuttle(page)
    await save(page)
    await expect.poll(hasCrossed, 'there was no shuttle').toBe(true)
    await expect(shuttle(page)).toBeHidden()
    await expect(bar(page)).toHaveCSS('opacity', '1')
    await expect.poll(() => isSame(page, cloth), 'the cloth is as before').toBe(false)
  })

  await test.step('nobody asks about saved text', async () => {
    await backLink(page).click()
    await expect(page.getByRole('heading', { name: 'Aria' })).toBeVisible()
    await expect(page.getByRole('alertdialog')).toBeHidden()
  })

  await test.step('but about unsaved text', async () => {
    await page.getByRole('link', { name: 'Continue writing' }).click()
    await story(page).press('ControlOrMeta+End')
    await story(page).pressSequentially(' Still.')
    await backLink(page).click()
    const dialog = page.getByRole('alertdialog', { name: 'Leave without saving?' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toBeHidden()
    await expect(story(page)).toHaveText('Keeper of the light. She waits for Tomas. Still.')
  })
})

test('less motion means none', async ({ newPerson }) => {
  const page = await newPerson('Ana')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const world = await newWorld(page, 'Aria', { Tomas: {}, Mira: {} })
  await page.goto(`${world.url}/entities/${world.ids.Mira}/edit`)
  const cloth = await pixels(page)
  const hasCrossed = await watchShuttle(page)

  await story(page).pressSequentially('She waits for [[Tomas]].')
  await expect(page.locator('[data-typing]')).toBeAttached()
  expect(await menus(page)).toEqual(THERE)
  await save(page)
  await expect.poll(() => isSame(page, cloth), 'the cloth is as before').toBe(false)
  expect(await hasCrossed()).toBe(false)
})

test('a linked entity has a card near the story, which leads to its page', async ({
  newPerson,
}, { project }) => {
  const page = await newPerson('Ana')
  const phone = project.name === 'phone'
  const world = await newWorld(page, 'Aria', {
    Tomas: { summary: 'Mends the nets' },
    Mira: { body: 'She waits for [[Tomas]].\n\nHe is late.' },
  })
  const card = cards(page)
  const box = async (locator: typeof card) => (await locator.boundingBox())!
  const link = story(page).getByText('Tomas')
  const isBeside = async () => {
    const [text, at] = [await box(story(page)), await box(card)]
    return at.x >= text.x + text.width && Math.abs(at.y - (await box(link)).y) < 30
  }
  const isBelow = async () => {
    const text = await box(story(page))
    return (await box(card)).y >= text.y + text.height
  }

  if (!phone) await page.setViewportSize(NARROW)
  await page.goto(`${world.url}/entities/${world.ids.Mira}/edit`)
  await expect(card).toHaveAccessibleName('Tomas')
  await expect(card).toHaveAccessibleDescription('Mends the nets')
  await expect.poll(isBelow, 'the card is not below the story').toBe(true)
  await expectToFit(page)
  if (!phone) {
    // The window can also grow while the page is open.
    await page.setViewportSize(WIDE)
    await expect.poll(isBeside, 'the card is not beside its link').toBe(true)
    await expectToFit(page)
  }
  await card.click()
  await expect(page.getByRole('heading', { name: 'Tomas' })).toBeVisible()
})

test('nothing covers the line someone writes, nor what went wrong', async ({ newPerson }) => {
  const page = await newPerson('Ana')
  const body = Array.from({ length: 60 }, (_, i) => `Night ${i + 1}.`).join('\n\n')
  const world = await newWorld(page, 'Aria', { Mira: { body } })
  await page.goto(`${world.url}/entities/${world.ids.Mira}/edit`)
  await story(page).press('ControlOrMeta+End')
  await page.route('**/api/worlds/*/entities/*', (route) => route.abort())
  await story(page).press('ControlOrMeta+s')
  const error = page.getByRole('alert')
  await expect(error).toHaveText('Could not reach the server — try again.')
  await expect(error).toBeVisible()

  await story(page).pressSequentially(' And one more.')
  await expect(page.locator('[data-typing]')).toBeAttached()
  expect(await menus(page)).toEqual(THERE)

  // Up through the story, further than the window is high.
  for (let i = 0; i < 80; i++) await story(page).press('ArrowUp')
  const line = () =>
    page.evaluate(() => {
      const { focusNode } = getSelection()!
      const element = focusNode instanceof Element ? focusNode : focusNode!.parentElement!
      const line = element.closest('.cm-line')!
      const { left, top, bottom } = line.getBoundingClientRect()
      const isInFront = (y: number) => line.contains(document.elementFromPoint(left + 1, y))
      return { text: line.textContent, inFront: isInFront(top + 1) && isInFront(bottom - 1) }
    })
  // Every other line is empty.
  await expect.poll(line).toEqual({ text: 'Night 20.', inFront: true })
})

test('the details are large enough for a finger', async ({ newPerson }) => {
  const page = await newPerson('Ana')
  const world = await newWorld(page, 'Aria', { Mira: {} })
  await page.goto(`${world.url}/entities/${world.ids.Mira}/edit`)
  await page.getByRole('button', { name: 'Details' }).click()
  const panel = page.getByRole('region', { name: 'Details' })
  await expect(panel.getByLabel('Era')).toHaveCount(2)
  const targets = panel
    .getByRole('combobox')
    .or(panel.getByRole('textbox'))
    .or(panel.locator('label', { hasText: 'Hidden from public' }))
  // The type, two dates of four parts, tags, notes, and whether it's hidden.
  await expect(targets).toHaveCount(12)
  for (const target of await targets.all())
    expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await expectToFit(page)
})

test('each mood fits the screen', async ({ newPerson }) => {
  const page = await newPerson('Ana')
  const name = 'Aria'.repeat(50)
  const world = await newWorld(page, name, { Mira: {} })
  const title = page.getByRole('heading', { name, level: 1 })
  const hasLoaded = (font: string) =>
    page.evaluate(
      (font) =>
        [...document.fonts].some(
          ({ family, status }) => family.replaceAll('"', '') === font && status === 'loaded',
        ),
      font,
    )

  // As in index.css, and not asked of the page: without its mood it would name
  // the font that all pages have.
  for (const [mood, key, font] of [
    ['Starlight', 'star', 'Michroma'],
    ['Deep sea', 'sea', 'Cormorant Upright'],
    ['Parchment', 'parchment', 'IM Fell Double Pica'],
    ['Ember', 'ember', 'Almendra'],
  ]) {
    await page.goto(`${world.url}/settings`)
    const button = page.getByRole('button', { name: mood })
    await button.click()
    await expect(button).toHaveAttribute('aria-pressed', 'true')
    await page.goto(world.url)
    await expect(page.locator('html')).toHaveAttribute('data-mood', key)
    await expect(title).toBeVisible()
    await expect(title).toHaveCSS('font-family', new RegExp(`^"?${font}"?,`))
    // The page has another width in the font that it shows until this one comes.
    await expect.poll(() => hasLoaded(font), `${font} has not loaded`).toBe(true)
    await expectToFit(page)
  }
})
