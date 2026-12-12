"use client"

import { useState } from "react"
import { SUBSCRIPTION_PLANS } from "@/lib/billing/plans"
import { spotlight } from "./spotlight"

// The three monthly plans the pricing section sells, straight from the
// billing source of truth. Nothing here is restated by hand.
const PLANS = [SUBSCRIPTION_PLANS.FREE, SUBSCRIPTION_PLANS.PRO, SUBSCRIPTION_PLANS.FULL]
const MOST_TOKENS = Math.max(...PLANS.map((plan) => plan.tokens))
/** Glass height per vessel, smallest plan to largest. */
const HEIGHTS = [58, 78, 98]
const WIDTH = 46

/** `id` the pricing section gives each plan card. */
export const planCardId = (planId: string) => `plan-${planId}`

function Vessel({ id, height, level }: { id: string; height: number; level: number }) {
  const inner = height - 8
  // A sliver is always visible, so the smallest allowance still reads as some.
  const fill = Math.max(4, Math.round(inner * level))
  return (
    <svg width={WIDTH} height={height} viewBox={`0 0 ${WIDTH} ${height}`} fill="none" aria-hidden="true">
      <defs>
        <clipPath id={`ch-vessel-${id}`}><rect x="4" y="4" width={WIDTH - 8} height={inner} rx="9" /></clipPath>
        <linearGradient id={`ch-liquid-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#BFE2D1" />
          <stop offset="0.35" stopColor="#5DBF95" />
          <stop offset="1" stopColor="#1E7A58" />
        </linearGradient>
      </defs>
      <rect className="ch-vessel-liquid" x="4" y={4 + inner - fill} width={WIDTH - 8} height={fill} fill={`url(#ch-liquid-${id})`} clipPath={`url(#ch-vessel-${id})`} />
      <rect className="ch-vessel-glass" x="1.5" y="1.5" width={WIDTH - 3} height={height - 3} rx="11" strokeWidth="1.25" fill="rgb(255 255 255 / 0.05)" />
      <path d={`M8 9 V${height - 14}`} stroke="rgb(255 255 255 / 0.35)" strokeWidth="1.25" strokeLinecap="round" />
    </svg>
  )
}

/**
 * Three vessels, one per plan, filled in proportion to the plan's monthly AI
 * tokens. Hover or focus to read a plan; select one to be taken to its card in
 * the pricing section, which is then highlighted.
 */
export function PlanVessels() {
  const [picked, setPicked] = useState<string | null>(null)
  const [previewed, setPreviewed] = useState<string | null>(null)
  const shown = PLANS.find((plan) => plan.id === (previewed ?? picked))

  const pick = (planId: string) => {
    setPicked(planId)
    spotlight(planCardId(planId))
  }

  return (
    <div className="ch-feature ch-panel" role="group" aria-label="Compare plans by monthly AI tokens" onPointerLeave={() => setPreviewed(null)}>
      <div className="ch-vessels-row">
        {PLANS.map((plan, index) => (
          <button
            key={plan.id}
            type="button"
            className="ch-vessel"
            aria-pressed={picked === plan.id}
            onClick={() => pick(plan.id)}
            onFocus={() => setPreviewed(plan.id)}
            onBlur={() => setPreviewed(null)}
            onPointerEnter={(event) => { if (event.pointerType === "mouse") setPreviewed(plan.id) }}
          >
            <Vessel id={plan.id} height={HEIGHTS[index]} level={plan.tokens / MOST_TOKENS} />
            <span className="ch-vessel-name">{plan.name}</span>
            <span className="ch-vessel-price">${plan.price}/mo</span>
          </button>
        ))}
      </div>
      <p className="ch-vessels-readout" aria-live="polite">
        {shown ? (
          <span key={shown.id} className="ch-swap" style={{ display: "block" }}>
            <b>{shown.name}</b> · ${shown.price}/mo USD
            <br />
            {shown.tokens} AI tokens every month.{picked === shown.id ? " Highlighted below." : " Select to see the full plan."}
          </span>
        ) : (
          "Each vessel holds a plan's monthly AI tokens. Pick one to see what it includes."
        )}
      </p>
    </div>
  )
}
