export function preventDashboardInputDrag(event: { target: EventTarget | null; preventDefault: () => void; stopPropagation: () => void }) {
  if (!(event.target instanceof Element) || !event.target.closest("input, textarea, table")) return
  event.preventDefault()
  event.stopPropagation()
}
