import type { Page } from '@playwright/test'
import { api, choose, expect, newEmail, newWorld, PASSWORD, save, test } from './support.ts'

/** Publishes a world, with a cover that the worker has made ready. */
async function publishWithCover(owner: Page, world: { id: string; slug: string }) {
  const cover = await owner.request.post(`/api/worlds/${world.id}/cover`, {
    headers: { 'X-Requested-With': 'XMLHttpRequest' },
    multipart: {
      // Any picture will do.
      file: { name: 'cover.png', mimeType: 'image/png', buffer: await owner.screenshot() },
    },
  })
  expect(cover.ok(), await cover.text()).toBe(true)
  await api(owner, 'PATCH', `/worlds/${world.id}`, { published: true })
  const status = async () => (await api(owner, 'GET', `/public/${world.slug}`)).cover_status
  await expect.poll(status, { timeout: 20_000 }).toBe('ready')
}

/** Only `main` scrolls. A document that is longer than the window scrolls the
 * whole app away, down to an empty screen. */
async function expectOnlyMainToScroll(page: Page) {
  const tooLong = () => page.evaluate(() => document.documentElement.scrollHeight - innerHeight)
  await expect.poll(tooLong, 'the document is longer than the window').toBe(0)
}

test('someone who is invited can read, and write once they may', async ({
  newPerson,
  openBrowser,
}) => {
  const owner = await newPerson('Ana')
  const world = await newWorld(owner, 'Aria', { Mira: { dev_notes: 'Dies in chapter 12.' } })
  const guest = await openBrowser()
  const email = newEmail('Bram')
  const asked: string[] = []
  guest.on('request', (request) => {
    // What the server gets to see: not the part after the '#'.
    asked.push(request.url().split('#')[0], request.headers().referer ?? '')
  })
  let token = ''

  await test.step('invite them', async () => {
    await owner.goto(`${world.url}/settings`)
    await owner.getByLabel('Invite by email').fill(email)
    await choose(owner, 'Role', 'viewer')
    await owner.getByRole('button', { name: 'Create invitation' }).click()
    const link = new URL(await owner.getByLabel('join link').inputValue())
    token = link.hash.slice(1)
    await guest.goto(link.pathname + link.hash)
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

  await test.step('no address on the way had the token in it', () => {
    expect(token).toMatch(/^[\w-]{43}$/)
    expect(asked.filter((url) => url.endsWith('/join')).length).toBeGreaterThan(0)
    expect(asked.filter((url) => url.endsWith('/api/invitations/accept'))).toHaveLength(1)
    expect(asked.filter((url) => url.includes(token))).toEqual([])
  })

  await test.step('the link works once, for one person', async () => {
    const next = await newPerson('Cleo')
    await next.goto(`/join#${token}`)
    await expect(next.getByRole('heading', { name: /invalid or has expired/ })).toBeVisible()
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
    await save(guest)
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

// With the type, two rows of filters on a laptop.
const TAGS = [
  'ancient', 'bridge', 'coast', 'dragon', 'exile', 'famine', 'garden',
  'harbor', 'island', 'jewel', 'keeper', 'light', 'mountain', 'northern',
]

const LONG_TEXT = 'The tide went out, and did not come back for nine days.\n\n'.repeat(40)

test('the pages of a published world have the window for their content', async ({
  newPerson,
  openBrowser,
}) => {
  const owner = await newPerson('Ana')
  const world = await newWorld(owner, 'Aria', {
    Mira: { summary: 'Keeper of the light', body: LONG_TEXT },
  })
  await api(owner, 'PUT', `/worlds/${world.id}/entities/${world.ids.Mira}/tags`, { names: TAGS })
  await publishWithCover(owner, world)
  const visitor = await openBrowser()

  await test.step('an entity has most of the window, however low that is', async () => {
    // The owner has one bar more: the way back to the editor.
    for (const page of [visitor, owner]) {
      await page.goto(`/p/${world.slug}/e/mira`)
      await expect(page.getByText('Keeper of the light')).toBeVisible()
      await expect(page.getByRole('link', { name: 'Open in editor' })).toBeVisible({
        visible: page === owner,
      })
      for (const [width, height] of [[1366, 650], [720, 450], [750, 342], [802, 293]]) {
        await page.setViewportSize({ width, height })
        const share = await page
          .getByRole('main')
          .evaluate((main) => main.clientHeight / innerHeight)
        expect(share, `${width}x${height}`).toBeGreaterThan(0.5)
      }
    }
  })

  await test.step('the first page shows the cover, and who comes first below it', async () => {
    for (const page of [visitor, owner]) {
      await page.setViewportSize({ width: 1366, height: 650 })
      await page.goto(`/p/${world.slug}`)
      await expect(page.getByRole('link', { name: 'Open in editor' })).toBeVisible({
        visible: page === owner,
      })
      const cover = page.getByRole('main').getByRole('presentation')
      const first = page.getByRole('heading', { name: 'Mira' })
      await expect(first).toBeVisible()
      // Pixels count here, so the fonts of the page have to be there.
      await page.evaluate(async () => {
        await document.fonts.ready
      })
      const rows = await page
        .locator('[data-slot="filters"]')
        .getByRole('button')
        .evaluateAll((chips) => new Set(chips.map((c) => c.getBoundingClientRect().top)).size)
      expect(rows, 'rows of filters').toBe(2)
      const who = page === owner ? 'as a member' : 'as a visitor'
      await expect.soft(cover, who).toBeInViewport({ ratio: 1 })
      await expect.soft(first, who).toBeInViewport({ ratio: 1 })
    }
  })

  await test.step('there it scrolls away with the page', async () => {
    await visitor.setViewportSize({ width: 750, height: 342 })
    await visitor.getByText('Showing 1 of 1').scrollIntoViewIfNeeded()
    await expect(visitor.getByRole('main').getByRole('presentation')).not.toBeInViewport()
  })
})

test('nothing scrolls past the end of a page', async ({ newPerson }) => {
  const owner = await newPerson('Ana')
  const world = await newWorld(owner, 'Aria', {
    Mira: { body: `${LONG_TEXT}Nobody knows why.[^1]\n\n[^1]: Except Bram.` },
  })
  await api(owner, 'PATCH', `/worlds/${world.id}`, { published: true })

  await owner.goto(`${world.url}/settings`)
  await expect(owner.getByLabel('public link')).toBeVisible()
  await expectOnlyMainToScroll(owner)

  for (const address of [`${world.url}/entities/${world.ids.Mira}`, `/p/${world.slug}/e/mira`]) {
    await owner.goto(address)
    await expect(owner.getByText('Except Bram.')).toBeVisible()
    await expectOnlyMainToScroll(owner)
  }
})

test('an address that leads nowhere says so where it can be seen', async ({ newPerson }) => {
  const owner = await newPerson('Ana')
  const world = await newWorld(owner, 'Aria')
  await publishWithCover(owner, world)
  await owner.setViewportSize({ width: 1366, height: 650 })

  for (const address of [`/p/${world.slug}/nope`, `/p/${world.slug}/e/nope`, `${world.url}/nope`]) {
    await owner.goto(address)
    await expect(owner.getByRole('heading', { name: /doesn't exist/ })).toBeInViewport({ ratio: 1 })
    const main = owner.getByRole('main')
    expect(await main.evaluate((main) => main.scrollHeight - main.clientHeight), address).toBe(0)
  }
})
