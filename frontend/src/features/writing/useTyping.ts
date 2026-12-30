import { useCallback, useEffect, useRef, useState } from 'react'

// A nudge of the table moves a mouse too.
const REAL_MOVE = 6

/** Whether someone is writing: from the first letter until they reach for
 * something else. A pause to think doesn't end it. */
export function useTyping(): { typing: boolean; onType: () => void; rest: () => void } {
  const [typing, setTyping] = useState(false)
  const now = useRef(false)
  const set = useCallback((next: boolean) => {
    now.current = next
    setTyping(next)
  }, [])
  const onType = useCallback(() => set(true), [set])
  const rest = useCallback(() => set(false), [set])

  useEffect(() => {
    let from: PointerEvent | undefined
    function move(event: PointerEvent) {
      if (
        now.current &&
        from &&
        Math.hypot(event.clientX - from.clientX, event.clientY - from.clientY) < REAL_MOVE
      )
        return
      // The first one only tells where the pointer lies: scrolling sends them too.
      if (from) rest()
      from = event
    }
    const press = ({ key }: KeyboardEvent) => {
      if (key === 'Tab' || key === 'Escape') rest()
    }
    // Before anything on the page can keep them to itself.
    const options = { capture: true, passive: true }
    window.addEventListener('pointermove', move, options)
    window.addEventListener('pointerdown', rest, options)
    window.addEventListener('keydown', press, options)
    return () => {
      window.removeEventListener('pointermove', move, options)
      window.removeEventListener('pointerdown', rest, options)
      window.removeEventListener('keydown', press, options)
    }
  }, [rest])

  return { typing, onType, rest }
}
