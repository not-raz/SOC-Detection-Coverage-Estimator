import { useEffect, useState } from 'react'

type Choice = 'system' | 'light' | 'dark'

const KEY = 'soc_estimator_theme'

function read(): Choice {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'light' || v === 'dark' ? v : 'system'
  } catch {
    return 'system'
  }
}

/**
 * Three-state theme control, matching the Mobula report template: an explicit
 * choice stamps data-theme on <html>, while "system" removes it and lets
 * prefers-color-scheme decide.
 */
export function ThemeToggle() {
  const [choice, setChoice] = useState<Choice>(read)

  useEffect(() => {
    const root = document.documentElement
    if (choice === 'system') root.removeAttribute('data-theme')
    else root.setAttribute('data-theme', choice)
    try {
      if (choice === 'system') localStorage.removeItem(KEY)
      else localStorage.setItem(KEY, choice)
    } catch {
      /* private browsing: the choice simply will not persist */
    }
  }, [choice])

  const next: Record<Choice, Choice> = { system: 'light', light: 'dark', dark: 'system' }
  const label: Record<Choice, string> = { system: 'Auto', light: 'Light', dark: 'Dark' }

  return (
    <button
      type="button"
      className="navlink"
      onClick={() => setChoice(next[choice])}
      title={`Theme: ${label[choice]}. Click to switch.`}
      aria-label={`Theme: ${label[choice]}. Click to switch.`}
    >
      {label[choice]}
    </button>
  )
}
