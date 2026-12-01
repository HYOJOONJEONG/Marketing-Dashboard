"use client"

import { useEffect, useRef, type ReactNode } from "react"

const viewActions = new Set(["요약", "신규/대체", "해지", "영역별 순증", "개인별 실적", "리포트 PDF", "PDF"])

export function ReportReadonlyBoundary({ readOnly, children }: { readOnly: boolean; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!readOnly || !root.current) return
    const disableEditing = () => {
      root.current?.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement>("input, select, textarea, button").forEach((control) => {
        if (control.tagName === "BUTTON" && viewActions.has(control.textContent?.trim() || "")) return
        if (!control.disabled) control.disabled = true
      })
    }
    disableEditing()
    const observer = new MutationObserver(disableEditing)
    observer.observe(root.current, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] })
    return () => observer.disconnect()
  }, [readOnly])
  return <div ref={root} className="min-w-0">{children}</div>
}
