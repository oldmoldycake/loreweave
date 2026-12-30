import { useSyncExternalStore } from 'react'

// For what has to be painted by hand. CSS follows day and night by itself.
const systemDark = () => window.matchMedia('(prefers-color-scheme: dark)')

function subscribe(onChange: () => void) {
  const media = systemDark()
  media.addEventListener('change', onChange)
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributeFilter: ['data-theme'] })
  return () => {
    media.removeEventListener('change', onChange)
    observer.disconnect()
  }
}

// The same precedence as index.css: the person's own choice, then the system.
function isNight() {
  const own = document.documentElement.dataset.theme
  return own ? own === 'dark' : systemDark().matches
}

/** Whether the page shows its night colors right now. */
export function useIsNight(): boolean {
  return useSyncExternalStore(subscribe, isNight)
}
