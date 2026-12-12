"use client"

import { useState } from "react"
import { CONTACT_FORM_ID, SUPPORT_CATEGORIES } from "../ContactForm"
import { spotlight } from "./spotlight"

/**
 * Support categories as one-tap chips. Picking one preselects it in the
 * contact form below and takes the visitor there, so the first decision the
 * page asks for is made in the hero.
 */
export function ContactChips() {
  const [picked, setPicked] = useState<string | null>(null)

  const pick = (category: string) => {
    const select = document.querySelector<HTMLSelectElement>(`#${CONTACT_FORM_ID} select[name="category"]`)
    if (!select) return
    select.value = category
    setPicked(category)
    spotlight(CONTACT_FORM_ID, select)
  }

  return (
    <div className="ch-feature" role="group" aria-label="Choose a support category">
      <p className="ch-feature-label">What is it about?</p>
      <ul className="ch-chips" data-scroll="true">
        {SUPPORT_CATEGORIES.map((category) => (
          <li key={category}>
            <button type="button" className="ch-chip" aria-pressed={picked === category} onClick={() => pick(category)}>{category}</button>
          </li>
        ))}
      </ul>
    </div>
  )
}
