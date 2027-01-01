import { randomUUID } from 'node:crypto'
import { test as base, expect, type APIResponse, type Page } from '@playwright/test'
import type { EntityCreate } from '../src/api/generated/types.gen.ts'

export { expect }

export const PASSWORD = 'correct horse battery'

/** An address nobody else has: tests run at the same time, on one server. */
export const newEmail = (name: string) =>
  `${name.toLowerCase()}-${randomUUID().slice(0, 8)}@example.com`

interface Fixtures {
  /** A browser of its own, where nobody is logged in. */
  openBrowser: () => Promise<Page>
  /** Someone with a new account, logged in, in a browser of their own. */
  newPerson: (name: string) => Promise<Page>
}

export const test = base.extend<Fixtures>({
  openBrowser: async ({ browser }, provide) => {
    const pages: Page[] = []
    const problems: string[] = []
    await provide(async () => {
      const page = await (await browser.newContext()).newPage()
      page.on('pageerror', (error) => problems.push(`script error: ${error.message}`))
      page.on('response', (response) => {
        if (response.status() >= 500) problems.push(`${response.status()}: ${response.url()}`)
      })
      pages.push(page)
      return page
    })
    for (const page of pages) {
      await cleanUp(page)
      await page.context().close()
    }
    // However well it looked: none of these may happen anywhere on the way.
    expect(problems).toEqual([])
  },

  newPerson: async ({ openBrowser }, provide) => {
    await provide(async (name) => {
      const page = await openBrowser()
      await api(page, 'POST', '/auth/register', {
        email: newEmail(name),
        password: PASSWORD,
        display_name: name,
      })
      return page
    })
  },
})

/** Whoever is logged in there takes their worlds and account with them. That
 * can't fail a test: the server's only admin can't delete their account. */
async function cleanUp(page: Page) {
  const headers = { 'X-Requested-With': 'XMLHttpRequest' }
  const worlds = await page.request.get('/api/worlds')
  if (!worlds.ok()) return
  for (const world of await worlds.json())
    if (world.role === 'owner') await page.request.delete(`/api/worlds/${world.id}`, { headers })
  await page.request.post('/api/auth/delete-account', { headers, data: { password: PASSWORD } })
}

/** Does something as the person logged in on this page, without clicking
 * through it. For what a test needs, but isn't about. */
export async function api(
  page: Page,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT',
  path: string,
  data?: object,
): Promise<any> {
  const response: APIResponse = await page.request.fetch(`/api${path}`, {
    method,
    data,
    headers: { 'X-Requested-With': 'XMLHttpRequest' },
  })
  expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true)
  return response.json()
}

/** What an entity can have from the start. The server ignores other fields. */
type EntityFields = Partial<Omit<EntityCreate, 'name'>>

/** A world with entities in it, by name and then what else they should have. */
export async function newWorld(
  page: Page,
  name: string,
  entities: Record<string, EntityFields> = {},
) {
  const world = await api(page, 'POST', '/worlds', { name })
  const types: { id: string; key: string }[] = await api(
    page, 'GET', `/worlds/${world.id}/entities/types`,
  )
  const ids: Record<string, string> = {}
  for (const [entity, fields] of Object.entries(entities)) {
    const created = await api(page, 'POST', `/worlds/${world.id}/entities`, {
      entity_type_id: types.find((t) => t.key === 'person')!.id,
      name: entity,
      ...fields,
    })
    ids[entity] = created.id
  }
  return { id: world.id as string, slug: world.slug as string, url: `/worlds/${world.id}`, ids }
}

/** Picks an option of a dropdown. */
export async function choose(page: Page, label: string, option: string) {
  await page.getByLabel(label, { exact: true }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

/** The story on the writing page. */
export const story = (page: Page) => page.getByRole('textbox', { name: 'Story' })

/** Picks the type of what is being written. */
export async function chooseType(page: Page, type: string) {
  await page.getByRole('button', { name: /^Type: / }).click()
  await choose(page, 'Type', type)
}

/** Saves what is being written. The page stays, and says when it's done: in
 * words, or on a phone with a dot on the button that goes away. */
export async function save(page: Page) {
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('not saved yet').filter({ visible: true })).toHaveCount(0)
}

/** Saves, and goes on to the page of the entity. */
export async function saveAndView(page: Page) {
  await save(page)
  await page.getByRole('link', { name: 'View page' }).click()
  // The same name and texts stand there too.
  await expect(story(page)).toBeHidden()
}

/** Nothing sticks out of the page sideways. Clicking doesn't show that:
 * Playwright scrolls to what it clicks, in any direction. */
export async function expectToFit(page: Page) {
  const tooWide = () =>
    page.getByRole('main').evaluate((main) => main.scrollWidth - main.clientWidth)
  await expect.poll(tooWide, 'the page is wider than the screen').toBeLessThanOrEqual(0)
}
