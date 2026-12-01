"use client"

import { useEffect, useState } from "react"

export function isEditingDashboardInput() {
  if (typeof document === "undefined") return false
  const target = document.activeElement
  return target instanceof HTMLElement && Boolean(target.closest("input, textarea, select, [contenteditable='true']"))
}

export function InputActivityNotice() {
  const [active, setActive] = useState(false)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const handleInput = (event: Event) => {
      if (!(event.target instanceof HTMLElement) || !event.target.closest(".dashboard-shell")) return
      setActive(true)
      clearTimeout(timer)
      timer = setTimeout(() => setActive(false), 1600)
    }
    document.addEventListener("input", handleInput)
    document.addEventListener("compositionstart", handleInput)
    document.addEventListener("compositionend", handleInput)
    return () => {
      clearTimeout(timer)
      document.removeEventListener("input", handleInput)
      document.removeEventListener("compositionstart", handleInput)
      document.removeEventListener("compositionend", handleInput)
    }
  }, [])
  return active ? (
    <div role="status" aria-live="polite" className="pointer-events-none fixed bottom-5 right-5 z-[100] rounded-lg border border-blue-200 bg-white px-4 py-3 text-sm font-semibold text-blue-700 shadow-lg print:hidden">
      입력 중입니다 · 저장 완료 전입니다
    </div>
  ) : null
}
