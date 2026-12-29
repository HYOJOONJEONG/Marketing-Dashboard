"use client"

import { useEffect } from "react"

const MONTH_LABEL_PATTERN = /^(구분\(월\)|(?:\d{2,4}년\s*)?(?:[1-9]|1[0-2])월|합계)$/
const ACTION_LABEL_PATTERN = /(작업|수정|삭제|저장|관리)/
const REPORT_CLASS_PATTERN = /(weekly-report-table|report-table|summary-table|print-|pdf-)/

function cleanLabel(value: string, index: number) {
  const label = value.replace(/\s+/g, " ").trim()
  return label || `항목 ${index + 1}`
}

function getTableHeaders(table: HTMLTableElement) {
  const headRows = table.tHead ? Array.from(table.tHead.rows) : []
  const headerCells =
    headRows.length > 0
      ? Array.from(headRows[headRows.length - 1].cells)
      : Array.from(table.querySelectorAll<HTMLTableCellElement>("tr:first-child th"))

  return headerCells.map((cell, index) => cleanLabel(cell.textContent || "", index))
}

function shouldKeepScrollable(table: HTMLTableElement, headers: string[], inputCount: number) {
  const className = typeof table.className === "string" ? table.className : ""
  const monthCount = headers.filter((header) => MONTH_LABEL_PATTERN.test(header)).length
  const hasActionColumn = headers.some((header) => ACTION_LABEL_PATTERN.test(header))

  return (
    REPORT_CLASS_PATTERN.test(className) ||
    monthCount >= 4 ||
    (headers.length >= 12 && !hasActionColumn) ||
    (monthCount >= 2 && inputCount >= 8)
  )
}

function shouldUseCompactTable(table: HTMLTableElement, headers: string[], inputCount: number) {
  const monthCount = headers.filter((header) => MONTH_LABEL_PATTERN.test(header)).length
  const rowCount = table.tBodies.length
    ? Array.from(table.tBodies).reduce((sum, tbody) => sum + tbody.rows.length, 0)
    : table.rows.length

  return inputCount === 0 && monthCount >= 4 && headers.length <= 8 && rowCount <= 6
}

function annotateCells(table: HTMLTableElement, headers: string[]) {
  const bodyRows = table.tBodies.length
    ? Array.from(table.tBodies).flatMap((tbody) => Array.from(tbody.rows))
    : Array.from(table.rows).slice(1)

  bodyRows.forEach((row) => {
    Array.from(row.cells).forEach((cell, index) => {
      const label = cleanLabel(headers[index] || headers[headers.length - 1] || "", index)
      if (cell.dataset.mobileLabel !== label) cell.dataset.mobileLabel = label
      if (!cell.textContent?.trim() && !cell.querySelector("a, button, input, select, textarea, [role='button']")) {
        if (!cell.dataset.mobileEmpty) cell.dataset.mobileEmpty = "true"
      } else if (cell.dataset.mobileEmpty) {
        delete cell.dataset.mobileEmpty
      }
    })
  })
}

function enhanceTable(table: HTMLTableElement) {
  if (table.closest("[data-mobile-table-skip='true']")) return

  const headers = getTableHeaders(table)
  if (headers.length === 0) return

  const inputCount = table.querySelectorAll("input, textarea, select").length
  const useCompact = shouldUseCompactTable(table, headers, inputCount)
  const keepScrollable = !useCompact && shouldKeepScrollable(table, headers, inputCount)
  table.classList.toggle("mobile-scroll-table", keepScrollable)
  table.classList.toggle("mobile-wide-scroll-table", keepScrollable && (inputCount >= 8 || headers.length >= 12))
  table.classList.toggle("mobile-compact-table", useCompact)
  table.classList.toggle("mobile-card-table", !keepScrollable && !useCompact)
  table.dataset.mobileEnhanced = "true"

  const wrapper = table.parentElement
  if (wrapper) {
    wrapper.classList.add("mobile-table-viewport")
  }

  if (!keepScrollable && !useCompact) annotateCells(table, headers)
}

export function MobileTableEnhancer() {
  useEffect(() => {
    const mobile = window.matchMedia("screen and (max-width: 720px)")
    const pending = new Set<HTMLTableElement>()
    let frame = 0
    const schedule = () => {
      if (!pending.size || frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        for (const table of pending) if (table.isConnected) enhanceTable(table)
        pending.clear()
      })
    }
    const observer = new MutationObserver((changes) => {
      for (const change of changes) {
        const target = change.target instanceof Element ? change.target : change.target.parentElement
        const owner = target?.closest("table")
        if (owner) pending.add(owner)
        change.addedNodes.forEach(node => {
          if (node instanceof HTMLTableElement) pending.add(node)
          else if (node instanceof Element) node.querySelectorAll("table").forEach(table => pending.add(table))
        })
      }
      schedule()
    })
    const syncViewport = () => {
      observer.disconnect()
      pending.clear()
      if (!mobile.matches) return
      document.querySelectorAll("table").forEach(table => pending.add(table))
      schedule()
      observer.observe(document.body, { childList: true, characterData: true, subtree: true })
    }
    syncViewport()
    mobile.addEventListener("change", syncViewport)

    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      observer.disconnect()
      mobile.removeEventListener("change", syncViewport)
    }
  }, [])

  return null
}
