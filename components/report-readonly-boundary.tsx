"use client"

import { useEffect, useRef, type ReactNode } from "react"

const viewActions = new Set(["요약", "신규/대체", "해지", "영역별 순증", "개인별 실적", "리포트 PDF", "PDF"])

export function ReportReadonlyBoundary({ readOnly, children }: { readOnly: boolean; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!readOnly || !root.current) return
    const disableControl = (control: Element) => {
      if (!control.matches("input, select, textarea, button")) return
      if (control.matches('button[data-analysis-browse], input[data-analysis-browse], select[data-analysis-browse]')) return
      if (control.tagName === "BUTTON" && viewActions.has(control.textContent?.trim() || "")) return
      const input = control as HTMLInputElement
      if (!input.disabled) input.disabled = true
    }
    const disableTree = (element: Element) => {
      disableControl(element)
      element.querySelectorAll("input, select, textarea, button").forEach(disableControl)
    }
    disableTree(root.current)
    const observer = new MutationObserver((changes) => {
      for (const change of changes) {
        if (change.type === "attributes") {
          if (!(change.target as HTMLInputElement).disabled) disableControl(change.target as Element)
        } else {
          if (change.target instanceof Element) disableControl(change.target)
          change.addedNodes.forEach((node) => { if (node instanceof Element) disableTree(node) })
        }
      }
    })
    observer.observe(root.current, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] })
    return () => observer.disconnect()
  }, [readOnly])
  return <div ref={root} className="min-w-0">{children}</div>
}
