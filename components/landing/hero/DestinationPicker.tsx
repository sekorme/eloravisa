"use client"

import { useState } from "react"
import Link from "next/link"
import { ArrowDown, ArrowRight } from "lucide-react"

export interface Destination {
  country: string
  visas: { slug: string; visaType: string }[]
}

/** Enough for one tidy block of chips; the full list is right below the hero. */
const MAX_CHIPS = 8

/**
 * Pick a destination, get its published requirement guides. Every link is a
 * real `/visa-requirements/[slug]` entry passed in from the page — nothing is
 * listed that has not been published.
 */
export function DestinationPicker({ destinations, listId }: { destinations: Destination[]; listId: string }) {
  const [picked, setPicked] = useState(0)
  if (destinations.length === 0) return null
  const shown = destinations.slice(0, MAX_CHIPS)
  const current = shown[Math.min(picked, shown.length - 1)]

  return (
    <div className="ch-feature">
      <p className="ch-feature-label" id="ch-dest-label">Where are you heading?</p>
      <ul className="ch-chips" data-scroll="true" aria-labelledby="ch-dest-label">
        {shown.map((destination, index) => (
          <li key={destination.country}>
            <button type="button" className="ch-chip" aria-pressed={index === picked} aria-controls="ch-dest-panel" onClick={() => setPicked(index)}>{destination.country}</button>
          </li>
        ))}
        {destinations.length > shown.length ? (
          <li>
            <a className="ch-chip" href={`#${listId}`}>All {destinations.length} destinations <ArrowDown size={14} aria-hidden="true" /></a>
          </li>
        ) : null}
      </ul>
      <div id="ch-dest-panel" className="ch-panel ch-dest-panel" aria-live="polite">
        <p><b>{current.country}</b> guides</p>
        <ul key={current.country} className="ch-swap">
          {current.visas.map((visa) => (
            <li key={visa.slug}>
              <Link className="ch-link" href={`/visa-requirements/${visa.slug}`}>
                {visa.visaType} visa
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
