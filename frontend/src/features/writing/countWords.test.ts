import { expect, it } from 'vitest'
import { countWords } from './countWords'

it.each([
  ['', 0],
  ['   \n\n ', 0],
  ['One.', 1],
  ["Don't stop -- it's half-past nine", 5],
  ['## The siege\n\n- **Nineteen** days\n- _cold_', 5],
  ['1. First\n2) Second in 1999', 4],
  ['Meet [[Mira]] and [[Tomas|the old keeper]].', 6],
  ['[[Mira of Aria|her]]', 1],
  ['[[Queen Mira|]] came', 3],
  ['[a map](https://example.com/a-map) of it', 4],
  ['Œuvre für Żaneta, 12', 4],
])('counts what is read as a word: %j', (text, words) => {
  expect(countWords(text)).toBe(words)
})

it('takes no time for a text that is nothing but marks', () => {
  const start = performance.now()
  countWords('['.repeat(100_000) + '-'.repeat(100_000))
  expect(performance.now() - start).toBeLessThan(500)
})
