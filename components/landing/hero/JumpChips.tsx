"use client"

import type { MouseEvent } from "react"
import { spotlight } from "./spotlight"

export interface JumpChip {
  label: string
  /** `id` of the element on this page the chip leads to. */
  targetId: string
}

/**
 * A row of chips that jump to — and highlight — real sections of the page.
 * Plain in-page links first, so they work before hydration and without
 * JavaScript; the click handler only adds the highlight and the focus move.
 */
export function JumpChips({ label, items }: { label: string; items: JumpChip[] }) {
  if (items.length === 0) return null

  const jump = (event: MouseEvent<HTMLAnchorElement>, targetId: string) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    if (!spotlight(targetId)) return
    event.preventDefault()
    window.history.replaceState(null, "", `#${targetId}`)
  }

  return (
    <nav className="ch-feature" aria-label={label}>
      <p className="ch-feature-label">{label}</p>
      <ul className="ch-chips" data-scroll="true">
        {items.map((item) => (
          <li key={item.targetId}>
            <a className="ch-chip" href={`#${item.targetId}`} onClick={(event) => jump(event, item.targetId)}>{item.label}</a>
          </li>
        ))}
      </ul>
    </nav>
  )
}
