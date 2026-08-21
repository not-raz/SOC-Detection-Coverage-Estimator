import { useEffect, useState } from 'react'

type Choice = 'dark' | 'light'

const KEY = 'soc_estimator_theme'

function read(): Choice {
  try {
    return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

/**
 * Theme switch. Dark is the product's default and the CSS baseline, so the dark
 * state carries no attribute at all; picking light stamps data-theme="light".
 * OS preference is deliberately not consulted — an operations console should not
 * turn pale because someone's laptop is in light mode.
 */
export function ThemeToggle() {
  const [choice, setChoice] = useState<Choice>(read)

  useEffect(() => {
    const root = document.documentElement
    if (choice === 'light') root.setAttribute('data-theme', 'light')
    else root.removeAttribute('data-theme')
    try {
      if (choice === 'light') localStorage.setItem(KEY, 'light')
      else localStorage.removeItem(KEY)
    } catch {
      /* private browsing: the choice simply will not persist */
    }
  }, [choice])

  return (
    <button
      type="button"
      className="navlink"
      onClick={() => setChoice(choice === 'dark' ? 'light' : 'dark')}
      title={`${choice === 'dark' ? 'Dark' : 'Light'} theme. Click to switch.`}
      aria-label={`${choice === 'dark' ? 'Dark' : 'Light'} theme. Click to switch.`}
    >
      {choice === 'dark' ? 'Dark' : 'Light'}
    </button>
  )
}
