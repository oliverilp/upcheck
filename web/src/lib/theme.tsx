import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'

import { readStorage, writeStorage } from '@/lib/storage'
import { THEME_STORAGE_KEY, ThemeContext, type Theme, type ThemeState } from '@/lib/use-theme'

// Keep in sync with the inline script in index.html, which applies a saved light theme before
// the first paint. Dark is the default.
const THEME_COLOR: Record<Theme, string> = { dark: '#0a0a0a', light: '#ffffff' }

function readStoredTheme(): Theme {
  return readStorage(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark'
}

function applyTheme(theme: Theme) {
  const root = document.documentElement
  root.classList.toggle('dark', theme === 'dark')
  root.style.colorScheme = theme
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[theme])
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(readStoredTheme)

  useEffect(() => {
    applyTheme(theme)
  }, [theme])

  const setTheme = useCallback((next: Theme) => {
    writeStorage(THEME_STORAGE_KEY, next)
    setThemeState(next)
  }, [])

  const value = useMemo<ThemeState>(
    () => ({
      theme,
      setTheme,
      toggleTheme: () => {
        setTheme(theme === 'dark' ? 'light' : 'dark')
      },
    }),
    [theme, setTheme],
  )

  return <ThemeContext value={value}>{children}</ThemeContext>
}
