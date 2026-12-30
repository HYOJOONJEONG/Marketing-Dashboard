import type { Metadata } from "next"
import { Analytics } from "@vercel/analytics/react"
import { MobileTableEnhancer } from "@/components/mobile-table-enhancer"
import { ThemeProvider } from "@/components/theme-provider"
import "./globals.css"

export const metadata: Metadata = {
  title: "대시보드",
  robots: { index: false, follow: false },
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="ko" suppressHydrationWarning>
      <body className="font-sans antialiased">
        <ThemeProvider attribute="class" storageKey="login-appearance" defaultTheme="system" enableSystem>
          {children}
          <MobileTableEnhancer />
        </ThemeProvider>
        <Analytics />
      </body>
    </html>
  )
}
