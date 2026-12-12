"use client"

import Image from "next/image"
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
import "./cinematic-hero.css"

/**
 * The page-specific behaviour layered over the shared shot.
 *
 *   lens     the frame is out of focus except under the pointer (about)
 *   beam     a scanning beam tracks the pointer (ai tools)
 *   compass  a compass needle turns toward the pointer (visa guidance)
 */
export type HeroEffect = "none" | "lens" | "beam" | "compass"

export interface CinematicHeroProps {
  eyebrow: string
  title: string
  description: string
  /**
   * Public path of the hero still, e.g. `/heroes/about.png`. A string rather
   * than a static import on purpose: the stills are dropped into `public/`
   * separately, and a missing file must not fail the build. If it fails to
   * load the hero falls back to its navy-green art.
   */
  image?: string
  /** `object-position` for the still, when its subject is not right of centre. */
  imageFocus?: string
  effect?: HeroEffect
  /** Where the interactive slot sits from 1024px up. Always below on phones. */
  placement?: "below" | "aside"
  /** The page's interactive moment. */
  children?: ReactNode
}

const REDUCED = "(prefers-reduced-motion: reduce)"

/** The still, wrapped in the three transform layers the CSS animates. */
function Plate({ src, focus, primary, onMissing }: { src: string; focus?: string; primary: boolean; onMissing: () => void }) {
  const ref = useRef<HTMLImageElement>(null)

  // An image that 404s before hydration never fires React's onError, so the
  // already-settled state has to be checked once on mount as well.
  useEffect(() => {
    const img = ref.current
    if (img && img.complete && img.naturalWidth === 0) onMissing()
  }, [onMissing])

  return (
    <div className="ch-plate">
      <div className="ch-parallax">
        <div className="ch-drift">
          <Image
            ref={ref}
            src={src}
            alt=""
            fill
            sizes="100vw"
            preload={primary}
            fetchPriority={primary ? "high" : undefined}
            className="ch-img"
            style={focus ? ({ "--ch-focus": focus } as CSSProperties) : undefined}
            onError={onMissing}
          />
        </div>
      </div>
    </div>
  )
}

/** Hairline compass. Decorative: the guidance chips are the real controls. */
function Compass() {
  return (
    <div className="ch-compass-wrap">
      <div className="ch-compass" data-ch-compass>
        <svg viewBox="0 0 200 200" fill="none">
          <circle cx="100" cy="100" r="96" stroke="rgb(255 255 255 / 0.28)" strokeWidth="1" />
          {/* Dashes on a circle stand in for 72 hand-placed tick marks. */}
          <circle cx="100" cy="100" r="88" stroke="rgb(234 244 239 / 0.5)" strokeWidth="6" strokeDasharray="1 6.68" />
          <circle cx="100" cy="100" r="88" stroke="#D4AF37" strokeWidth="10" strokeDasharray="1.5 136.73" strokeDashoffset="0.75" />
          <circle cx="100" cy="100" r="62" stroke="rgb(212 175 55 / 0.45)" strokeWidth="0.75" />
          <text x="100" y="35" textAnchor="middle">N</text>
          <text x="170" y="104" textAnchor="middle">E</text>
          <text x="100" y="174" textAnchor="middle">S</text>
          <text x="30" y="104" textAnchor="middle">W</text>
          <g className="ch-compass-needle">
            <g className="ch-compass-sway">
              <path d="M100 30 L109 100 L100 108 L91 100 Z" fill="#D4AF37" />
              <path d="M100 170 L109 100 L100 92 L91 100 Z" fill="rgb(191 226 209 / 0.7)" />
              <circle cx="100" cy="100" r="4.5" fill="#05130F" stroke="#E4CE85" strokeWidth="1.5" />
            </g>
          </g>
        </svg>
      </div>
    </div>
  )
}

export function CinematicHero({
  eyebrow,
  title,
  description,
  image,
  imageFocus,
  effect = "none",
  placement = "below",
  children,
}: CinematicHeroProps) {
  const rootRef = useRef<HTMLElement>(null)
  const [missing, setMissing] = useState(false)
  const [focused, setFocused] = useState(false)
  const hasImage = Boolean(image) && !missing
  const markMissing = useCallback(() => setMissing(true), [])

  /**
   * Pointer, focus and scroll, all funnelled into custom properties.
   *
   * Events only record where the pointer is; one requestAnimationFrame loop
   * eases toward it and writes the properties, then stops itself once it has
   * arrived — so an idle hero costs nothing.
   */
  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const media = window.matchMedia(REDUCED)
    const compass = effect === "compass" ? root.querySelector<HTMLElement>("[data-ch-compass]") : null

    // Client coordinates of what the visitor is attending to, and of the
    // parallax; null until the first interaction so the CSS defaults hold.
    let aim: { x: number; y: number } | null = null
    let at: { x: number; y: number } | null = null
    let tilt = { x: 0, y: 0 }
    const tiltAt = { x: 0, y: 0 }
    let frame = 0

    const write = () => {
      frame = 0
      const rect = root.getBoundingClientRect()
      const ease = media.matches ? 1 : 0.14
      let moving = false

      if (aim) {
        at = at ?? { ...aim }
        at.x += (aim.x - at.x) * ease
        at.y += (aim.y - at.y) * ease
        if (Math.abs(aim.x - at.x) + Math.abs(aim.y - at.y) > 0.4) moving = true
        // `at` is relative to the hero box, so it stays right while scrolling.
        root.style.setProperty("--ch-mx", `${at.x.toFixed(1)}px`)
        root.style.setProperty("--ch-my", `${at.y.toFixed(1)}px`)
        if (compass) {
          const c = compass.getBoundingClientRect()
          const dx = rect.left + at.x - (c.left + c.width / 2)
          const dy = rect.top + at.y - (c.top + c.height / 2)
          // Hold the last bearing when the pointer sits on the pivot itself.
          if (Math.hypot(dx, dy) > 12) {
            root.style.setProperty("--ch-bearing", `${((Math.atan2(dy, dx) * 180) / Math.PI + 90).toFixed(1)}deg`)
          }
        }
      }

      tiltAt.x += (tilt.x - tiltAt.x) * ease
      tiltAt.y += (tilt.y - tiltAt.y) * ease
      if (Math.abs(tilt.x - tiltAt.x) + Math.abs(tilt.y - tiltAt.y) > 0.002) moving = true
      root.style.setProperty("--ch-px", tiltAt.x.toFixed(3))
      root.style.setProperty("--ch-py", tiltAt.y.toFixed(3))

      if (moving) frame = requestAnimationFrame(write)
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(write) }

    const aimAt = (clientX: number, clientY: number, withTilt: boolean) => {
      const rect = root.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      aim = { x: clientX - rect.left, y: clientY - rect.top }
      if (withTilt) tilt = { x: (aim.x / rect.width - 0.5) * 2, y: (aim.y / rect.height - 0.5) * 2 }
      root.dataset.live = "true"
      schedule()
    }

    const onPointer = (event: PointerEvent) => aimAt(event.clientX, event.clientY, event.pointerType === "mouse")
    const onLeave = () => { tilt = { x: 0, y: 0 }; schedule() }
    // Keyboard parity: the lens, beam and needle follow focus the same way
    // they follow the pointer.
    const onFocus = (event: FocusEvent) => {
      const target = event.target
      if (!(target instanceof HTMLElement) || !target.matches(":focus-visible")) return
      const box = target.getBoundingClientRect()
      aimAt(box.left + box.width / 2, box.top + box.height / 2, false)
    }

    let scrollFrame = 0
    const writeScroll = () => {
      scrollFrame = 0
      const rect = root.getBoundingClientRect()
      const progress = Math.min(1, Math.max(0, -rect.top / Math.max(1, rect.height)))
      root.style.setProperty("--ch-scroll", media.matches ? "0" : progress.toFixed(3))
      root.dataset.offscreen = progress >= 1 ? "true" : "false"
    }
    const onScroll = () => { if (!scrollFrame) scrollFrame = requestAnimationFrame(writeScroll) }

    root.addEventListener("pointermove", onPointer, { passive: true })
    root.addEventListener("pointerdown", onPointer, { passive: true })
    root.addEventListener("pointerleave", onLeave, { passive: true })
    root.addEventListener("focusin", onFocus)
    window.addEventListener("scroll", onScroll, { passive: true })
    writeScroll()

    return () => {
      root.removeEventListener("pointermove", onPointer)
      root.removeEventListener("pointerdown", onPointer)
      root.removeEventListener("pointerleave", onLeave)
      root.removeEventListener("focusin", onFocus)
      window.removeEventListener("scroll", onScroll)
      cancelAnimationFrame(frame)
      cancelAnimationFrame(scrollFrame)
    }
  }, [effect])

  const words = title.split(/\s+/).filter(Boolean)

  return (
    <header
      ref={rootRef}
      className="ch-hero"
      data-effect={effect}
      data-has-image={hasImage}
      data-focused={focused}
      data-live="false"
      data-offscreen="false"
    >
      <div className="ch-stage" aria-hidden="true">
        <div className="ch-fallback" />
        {hasImage && image ? <Plate src={image} focus={imageFocus} primary onMissing={markMissing} /> : null}
        {effect === "lens" ? (
          <div className="ch-lens-sharp">
            {hasImage && image ? (
              <Plate src={image} focus={imageFocus} primary={false} onMissing={markMissing} />
            ) : (
              <div className="ch-lens-glow" />
            )}
          </div>
        ) : null}
        {hasImage ? <div className="ch-tint" /> : null}
        <div className="ch-grade" />
        <div className="ch-glints" />
        {effect === "lens" ? <div className="ch-lens-ring" /> : null}
        {effect === "beam" ? <div className="ch-beam" /> : null}
        {effect === "compass" ? <Compass /> : null}
        <div className="ch-grain" />
        <div className="ch-dim" />
        <div className="ch-bar" data-edge="top" />
        <div className="ch-bar" data-edge="bottom" />
      </div>

      <div className="ch-content" data-placement={placement}>
        <div className="ch-copy">
          <p className="ch-eyebrow">{eyebrow}</p>
          {/* One heading, read as one sentence: the per-word spans that rise
              into place are presentation only. */}
          <h1 className="ch-title" aria-label={title}>
            {words.map((word, index) => (
              <span key={index} aria-hidden="true">
                <span className="ch-word">
                  <span className="ch-word-in" style={{ "--ch-i": index } as CSSProperties}>{word}</span>
                </span>
                {index < words.length - 1 ? " " : null}
              </span>
            ))}
          </h1>
          <p className="ch-desc">{description}</p>
        </div>

        {children || (effect === "lens" && hasImage) ? (
          <div className="ch-slot">
            {children}
            {effect === "lens" && hasImage ? (
              <div className="ch-lens-controls">
                <button type="button" className="ch-chip" aria-pressed={focused} onClick={() => setFocused((value) => !value)}>
                  {focused ? "Back to the lens" : "Bring it all into focus"}
                </button>
                {focused ? null : <p className="ch-hint">Move across the image to see it clearly</p>}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </header>
  )
}
