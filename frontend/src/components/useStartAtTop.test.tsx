import { useLayoutEffect } from 'react'
import { render } from '@testing-library/react'
import { expect, it } from 'vitest'
import { useStartAtTop } from './useStartAtTop'

it('scrolls to the top before a page is painted, and leaves it alone after that', () => {
  let painted = NaN
  const main = () => document.querySelector('main')!
  function Page() {
    useStartAtTop()
    return null
  }
  function Frame({ page }: { page: string }) {
    // The effects of the page have run by now, and the browser paints next.
    useLayoutEffect(() => {
      painted = main().scrollTop
    })
    return <main>{page && <Page key={page} />}</main>
  }

  const { rerender } = render(<Frame page="" />)
  main().scrollTop = 667
  rerender(<Frame page="one" />)
  expect(painted).toBe(0)

  main().scrollTop = 300
  rerender(<Frame page="one" />)
  expect(painted).toBe(300)
  rerender(<Frame page="two" />)
  expect(painted).toBe(0)
})
