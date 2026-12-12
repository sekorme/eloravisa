"use client"

import { useState, type CSSProperties } from "react"
import { ArrowDown } from "lucide-react"
import { JOURNEY_STEPS } from "@/lib/landing/content"

/**
 * The preparation journey as a road with four stops. Hover, focus or tap a
 * stop to preview that stage; the full walkthrough is the section below.
 * Content is `JOURNEY_STEPS`, the same source the section itself renders.
 */
export function JourneyPath() {
  const [active, setActive] = useState(0)
  const step = JOURNEY_STEPS[active]

  return (
    <div className="ch-feature ch-journey">
      <p className="ch-feature-label" id="ch-journey-label">Preview the journey</p>
      <ol className="ch-journey-track" aria-labelledby="ch-journey-label" style={{ "--ch-steps": JOURNEY_STEPS.length } as CSSProperties}>
        {JOURNEY_STEPS.map((item, index) => (
          <li key={item.title} data-reached={index <= active}>
            <button
              type="button"
              className="ch-journey-stop"
              aria-pressed={index === active}
              aria-controls="ch-journey-panel"
              aria-label={`Step ${index + 1}: ${item.title}`}
              onClick={() => setActive(index)}
              onFocus={() => setActive(index)}
              onPointerEnter={(event) => { if (event.pointerType === "mouse") setActive(index) }}
            >
              <span className="ch-journey-node" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
              <span className="ch-journey-name" aria-hidden="true">{item.title}</span>
            </button>
          </li>
        ))}
      </ol>
      <div id="ch-journey-panel" className="ch-panel ch-journey-panel" aria-live="polite">
        <div key={active} className="ch-swap">
          <p className="ch-hint">Step {String(active + 1).padStart(2, "0")} of {String(JOURNEY_STEPS.length).padStart(2, "0")}</p>
          <p className="ch-journey-title">{step.title}</p>
          <p>{step.description}</p>
        </div>
      </div>
      <a className="ch-link" href="#how-it-works">
        Walk through every step
        <ArrowDown size={14} aria-hidden="true" />
      </a>
    </div>
  )
}
