'use client'

import * as React from 'react'
import { Moon, Sun } from 'lucide-react'
import {
  ThemeProvider as NextThemesProvider,
  useTheme,
  type ThemeProviderProps,
} from 'next-themes'

export function ThemeProvider({ children, ...props }: ThemeProviderProps) {
  return <NextThemesProvider {...props}>{children}</NextThemesProvider>
}

export function ThemeToggle({ className }: { className?: string }) {
  const { resolvedTheme, setTheme } = useTheme()
  const [mounted, setMounted] = React.useState(false)
  React.useEffect(() => setMounted(true), [])
  const dark = resolvedTheme === 'dark'
  const label = !mounted ? '화면 테마 변경' : dark ? '라이트 모드로 전환' : '다크 모드로 전환'

  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={className}
      onClick={() => setTheme(dark ? 'light' : 'dark')}
    >
      <Moon aria-hidden="true" className="size-5 dark:hidden" />
      <Sun aria-hidden="true" className="hidden size-5 dark:block" />
    </button>
  )
}
