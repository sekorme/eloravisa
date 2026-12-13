"use client"

import { useState } from "react"
import { BadgeCheck, ChevronDown, Eye, Flag, MessagesSquare, XCircle, HelpCircle } from "lucide-react"
import { AnswerPractice } from "./AnswerPractice"
import type { SessionQuestion } from "@/lib/interviewCoaching"
import { cn } from "@/lib/utils"

// Consular-specific parts of a saved interview session (schemaVersion 2,
// written by action/interviewSessions.ts). Every section is optional so
// older sessions without these fields simply render less.

export interface SessionFeedbackV2 {
  decision?: "approved" | "refused" | "undecided"
  decisionReason?: string
  overallScore?: number
  clarityScore?: number
  consistencyScore?: number
  confidenceScore?: number
  summary?: string
  strengths?: string[]
  weaknesses?: string[]
  recommendations?: string[]
  intentScore?: number
  financialScore?: number
  tiesScore?: number
  purposeScore?: number
  redFlags?: string[]
  behaviorNotes?: string[]
  questions?: SessionQuestion[]
}

export interface SessionTurn {
  role: "user" | "model"
  text: string
}

const LABEL = "font-display text-[10px] font-medium uppercase tracking-[0.18em] text-lp-muted"

export function DecisionBadge({ decision, className }: { decision?: string; className?: string }) {
  if (decision !== "approved" && decision !== "refused") return null
  const approved = decision === "approved"
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-display text-[10px] font-medium uppercase tracking-[0.14em]",
        approved ? "bg-lp-sky text-lp-azure" : "bg-red-50 text-red-700 dark:bg-red-400/10 dark:text-red-300",
        className
      )}
    >
      {approved ? <BadgeCheck className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
      {approved ? "Approved" : "Refused"}
    </span>
  )
}

function ScoreBar({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between text-sm">
        <span className="text-lp-fg/85">{label}</span>
        <span className="font-display font-semibold">{value}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-lp-sky">
        <div
          className={cn("h-full rounded-full", value >= 70 ? "bg-lp-azure" : value >= 40 ? "bg-amber-500" : "bg-red-500")}
          style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
        />
      </div>
    </div>
  )
}

export function SessionInsights({ sessionId, feedback, transcript }: {
  sessionId: string
  feedback?: SessionFeedbackV2 | null
  transcript?: SessionTurn[]
}) {
  const [showTranscript, setShowTranscript] = useState(false)
  const fb = feedback || {}
  const dims = [
    { label: "Answer clarity", value: fb.clarityScore },
    { label: "Consistency", value: fb.consistencyScore },
    { label: "Directness", value: fb.confidenceScore },
    { label: "Intent to return", value: fb.intentScore },
    { label: "Funding explanation", value: fb.financialScore },
    { label: "Ties to home country", value: fb.tiesScore },
    { label: "Purpose of travel", value: fb.purposeScore },
  ].filter((d): d is { label: string; value: number } => typeof d.value === "number")
  const turns = (transcript || []).filter((t) => t?.text)

  return (
    <div className="min-w-0 space-y-5 text-lp-fg [overflow-wrap:anywhere]">
      {feedback && (
        <section className="space-y-4 rounded-2xl border border-lp-line bg-lp-card p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-lg font-semibold tracking-tight">Interview preparation</h3>
            {typeof fb.overallScore === "number" && (
              <p className="font-display font-semibold tabular-nums text-lp-azure">
                <span className="text-3xl">{fb.overallScore}</span> / 100
              </p>
            )}
          </div>
          {fb.summary && <p className="text-sm leading-relaxed">{fb.summary}</p>}
          {dims.length > 0 && (
            <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
              {dims.map((d) => <ScoreBar key={d.label} {...d} />)}
            </div>
          )}
          <p className="text-xs leading-relaxed text-lp-muted">
            These practice scores reflect the content of your answers. They cannot predict visa approval. Accent and grammar do not affect your score.
          </p>
        </section>
      )}

      {!!fb.questions?.length && <AnswerPractice key={sessionId} sessionId={sessionId} questions={fb.questions} />}

      {[
        { title: "What worked", items: fb.strengths },
        { title: "Where to improve", items: fb.weaknesses },
        { title: "What to practice next", items: fb.recommendations },
      ].map(({ title, items }) => items?.length ? (
        <section key={title} className="rounded-2xl border border-lp-line bg-lp-card p-4">
          <h3 className="font-display font-semibold">{title}</h3>
          <ul className="mt-2 list-disc space-y-2 pl-5 text-sm leading-relaxed marker:text-lp-azure">
            {items.map((item, i) => <li key={i}>{item}</li>)}
          </ul>
        </section>
      ) : null)}
      {(fb.decision === "approved" || fb.decision === "refused" || fb.decision === "undecided") && (
        <div
          className={cn(
            "flex items-start gap-4 rounded-2xl p-5",
            fb.decision === "approved" && "bg-lp-navy text-white",
            fb.decision === "refused" && "border border-red-200 bg-red-50 text-red-900 dark:border-red-400/20 dark:bg-red-400/[0.06] dark:text-red-100",
            fb.decision === "undecided" && "border border-lp-line bg-lp-card-2 text-lp-fg"
          )}
        >
          <span className={cn(
            "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl",
            fb.decision === "approved" ? "bg-white/10 text-[#8FCDAF]" : fb.decision === "refused" ? "bg-red-100 text-red-600 dark:bg-red-400/10 dark:text-red-300" : "bg-lp-sky text-lp-azure"
          )}>
            {fb.decision === "approved" ? <BadgeCheck className="h-5 w-5" /> : fb.decision === "refused" ? <XCircle className="h-5 w-5" /> : <HelpCircle className="h-5 w-5" />}
          </span>
          <div>
            <p className={cn("font-display text-[10px] font-medium uppercase tracking-[0.18em]", fb.decision === "approved" ? "text-white/60" : "opacity-70")}>
              Practice decision
            </p>
            <p className="mt-0.5 font-display text-lg font-semibold tracking-[-0.02em]">
              {fb.decision === "approved" ? "Visa approved" : fb.decision === "refused" ? "Visa refused" : "No decision given"}
            </p>
            {fb.decisionReason && <p className={cn("mt-1 text-sm leading-relaxed", fb.decision === "approved" ? "text-white/75" : "opacity-85")}>{fb.decisionReason}</p>}
          </div>
        </div>
      )}

      {((fb.redFlags?.length ?? 0) > 0 || (fb.behaviorNotes?.length ?? 0) > 0) && (
        <div className="grid gap-4 sm:grid-cols-2">
          {(fb.redFlags?.length ?? 0) > 0 && (
            <div className="rounded-2xl border border-red-200 bg-red-50/60 p-5 dark:border-red-400/20 dark:bg-red-400/[0.06]">
              <p className="mb-3 flex items-center gap-2 font-display text-[10px] font-medium uppercase tracking-[0.18em] text-red-700 dark:text-red-300">
                <Flag className="h-3.5 w-3.5" /> Red flags
              </p>
              <ul className="space-y-2 text-sm text-red-900/85 dark:text-red-100/85">
                {fb.redFlags!.map((f, i) => <li key={i} className="leading-snug">{f}</li>)}
              </ul>
            </div>
          )}
          {(fb.behaviorNotes?.length ?? 0) > 0 && (
            <div className="rounded-2xl border border-lp-line bg-lp-card-2 p-5">
              <p className={cn(LABEL, "mb-3 flex items-center gap-2")}>
                <Eye className="h-3.5 w-3.5" /> Officer observations
              </p>
              <ul className="space-y-2 text-sm text-lp-fg/85">
                {fb.behaviorNotes!.map((n, i) => <li key={i} className="leading-snug">{n}</li>)}
              </ul>
            </div>
          )}
        </div>
      )}

      {turns.length > 0 && (
        <div className="rounded-2xl border border-lp-line bg-lp-card">
          <button
            type="button"
            onClick={() => setShowTranscript(!showTranscript)}
            aria-expanded={showTranscript}
            className="flex w-full items-center justify-between gap-3 rounded-2xl p-5 text-left transition-colors hover:bg-lp-card-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-lp-azure"
          >
            <span className={cn(LABEL, "flex items-center gap-2")}>
              <MessagesSquare className="h-3.5 w-3.5" /> Full transcript · {turns.length} turns
            </span>
            <ChevronDown className={cn("h-4 w-4 text-lp-muted transition-transform", showTranscript && "rotate-180")} />
          </button>
          {showTranscript && (
            <div className="max-h-[420px] space-y-3 overflow-y-auto border-t border-lp-line p-5">
              {turns.map((t, i) => (
                <div key={i} className={cn("flex flex-col gap-1", t.role === "user" ? "items-end" : "items-start")}>
                  <span className="font-display text-[10px] font-medium uppercase tracking-[0.16em] text-lp-muted">
                    {t.role === "user" ? "You" : "Officer"}
                  </span>
                  <p className={cn(
                    "max-w-[90%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed",
                    t.role === "user" ? "rounded-tr-md bg-lp-navy text-white" : "rounded-tl-md border border-lp-line bg-lp-card-2 text-lp-fg"
                  )}>
                    {t.text}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
