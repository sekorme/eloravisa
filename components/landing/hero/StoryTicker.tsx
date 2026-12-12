"use client"

import { useEffect, useState } from "react"
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react"

export interface TickerStory {
  id: string
  displayName: string
  destination: string | null
  visaType: string | null
  testimonial: string
}

const INTERVAL_MS = 8000

/**
 * Approved applicant stories, one at a time, turning slowly.
 *
 * Renders nothing when there are no approved stories — the hero never shows a
 * placeholder quote. Rotation stops on hover, on focus, when paused, and
 * entirely under reduced motion; the previous/next buttons always work.
 */
export function StoryTicker({ stories }: { stories: TickerStory[] }) {
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const [held, setHeld] = useState(false)
  const count = stories.length

  useEffect(() => {
    if (count < 2 || paused || held) return
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const timer = window.setInterval(() => setIndex((value) => (value + 1) % count), INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [count, paused, held])

  if (count === 0) return null
  const story = stories[index % count]
  const context = [story.destination, story.visaType && `${story.visaType.toLowerCase()} visa`].filter(Boolean).join(" · ")
  const step = (by: number) => setIndex((value) => (value + by + count) % count)

  return (
    <section
      className="ch-feature ch-panel ch-ticker"
      aria-roledescription="carousel"
      aria-label="Published applicant stories"
      onPointerEnter={(event) => { if (event.pointerType === "mouse") setHeld(true) }}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setHeld(false) }}
    >
      <p className="ch-feature-label">From applicants who got their visa</p>
      {/* Announced only when the visitor is in control of it. */}
      <figure className="ch-ticker-quote" style={count === 1 ? { minHeight: 0, marginBottom: "1rem" } : undefined} aria-live={paused || held ? "polite" : "off"}>
        <div key={index} className="ch-swap">
          <blockquote><p>&ldquo;{story.testimonial}&rdquo;</p></blockquote>
          <figcaption>
            <b>{story.displayName}</b>
            {context ? <> · {context}</> : null}
          </figcaption>
        </div>
      </figure>
      <div className="ch-ticker-bar">
        <a className="ch-link" href="#published-stories-title">Read every story</a>
        {count > 1 ? (
          <div className="ch-ticker-btns">
            <span className="ch-ticker-count" style={{ alignSelf: "center", marginRight: "0.5rem" }} aria-hidden="true">
              {String(index + 1).padStart(2, "0")} / {String(count).padStart(2, "0")}
            </span>
            <button type="button" className="ch-icon-btn" aria-label="Previous story" onClick={() => step(-1)}><ChevronLeft size={18} aria-hidden="true" /></button>
            <button type="button" className="ch-icon-btn" aria-label={paused ? "Resume rotating stories" : "Pause rotating stories"} aria-pressed={paused} onClick={() => setPaused((value) => !value)}>
              {paused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
            </button>
            <button type="button" className="ch-icon-btn" aria-label="Next story" onClick={() => step(1)}><ChevronRight size={18} aria-hidden="true" /></button>
          </div>
        ) : null}
      </div>
    </section>
  )
}
