"use client"

import { useState } from "react"
import { ArrowUpRight, Flag, Target } from "lucide-react"
import { format } from "date-fns"
import { interviewReadiness, type ReadinessSession } from "@/lib/interviewReadiness"
import { PracticeForm } from "./AnswerPractice"

export function InterviewReadiness<T extends ReadinessSession>({ sessions, onReview }: {
  sessions: T[]
  onReview: (session: T) => void
}) {
  const [practiceId, setPracticeId] = useState<string | null>(null)
  const report = interviewReadiness(sessions)
  if (!report) return (
    <section className="rounded-3xl border border-lp-line bg-lp-card p-6">
      <h2 className="font-display text-xl font-semibold">Interview readiness</h2>
      <p className="mt-2 text-sm text-lp-muted">Your first scored interview will unlock your practice plan. Complete a second one to compare scores.</p>
    </section>
  )
  const { latest, change, trend, recurring, flag, practice } = report
  const id = latest.session.id
  const expanded = practiceId === id
  const suggestion = latest.feedback.recommendations?.[0] || latest.feedback.weaknesses?.[0]
  return (
    <section className="mb-8 space-y-4 text-lp-fg [overflow-wrap:anywhere]">
      <h2 className="font-display text-2xl font-semibold tracking-tight">Interview readiness</h2>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="min-w-0 rounded-3xl bg-lp-navy p-5 text-white sm:p-6">
          <p className="text-xs font-semibold uppercase tracking-widest text-[#9cd9ba]">Latest practice score</p>
          <div className="mt-2 flex flex-wrap items-baseline gap-3">
            <p className="font-display text-5xl font-semibold tabular-nums">{latest.score}<span className="text-lg text-white/65"> / 100</span></p>
            {change !== null && <span className="text-sm text-white/85">{change === 0 ? "Unchanged" : (change > 0 ? "+" : "") + change + (Math.abs(change) === 1 ? " point" : " points")} since last session</span>}
          </div>
          {trend.length > 1 ? (
            <>
              <div className="mt-5 flex justify-around gap-1 border-t border-white/15 pt-4">
                {trend.map(({ session, score }) => (
                  <button type="button" key={session.id} onClick={() => onReview(session)}
                    aria-label={`Review ${format(new Date(session.date), "PPp")}, score ${score} out of 100`}
                    className="group flex min-w-0 max-w-20 flex-1 flex-col items-center rounded-lg py-1 text-xs tabular-nums hover:bg-white/10 focus-visible:outline-white">
                    <span className="flex h-24 w-4 items-end rounded-full bg-white/10 sm:w-6">
                      <span className={`w-full rounded-full ${session.id === id ? "bg-[#a5edc9]" : "bg-[#5ba48a] group-hover:bg-[#83c7a9]"}`} style={{ height: score + "%" }} />
                    </span>
                    <strong className="mt-2">{score}</strong>
                    <span className="mt-1 text-[10px] text-white/75 sm:text-xs">{format(new Date(session.date), "d MMM")}</span>
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs text-white/80">Last {trend.length} scored interviews. Select a bar to review feedback.</p>
            </>
          ) : <p className="my-5 text-sm">First score recorded on {format(new Date(latest.session.date), "d MMM yyyy")}. Your next scored interview will show your progress.</p>}
          <p className="mt-3 text-xs text-white/70">Practice scores measure your answers and cannot predict visa approval.</p>
        </div>
        <div className="min-w-0 space-y-4 rounded-3xl border border-lp-line bg-lp-card p-5 sm:p-6">
          <h3 className="flex items-center gap-2 font-display text-lg font-semibold"><Target className="size-5 text-lp-azure" />Practice next</h3>
          {practice ? (
            <>
              <p className="text-xs text-lp-muted">Lowest rated answer in your latest session · {practice.q.rating}/5</p>
              <p className="font-display text-lg font-medium leading-snug">{practice.q.question}</p>
              {practice.q.issue && <p className="text-sm leading-relaxed text-lp-muted">{practice.q.issue}</p>}
              <button type="button" aria-expanded={expanded} onClick={() => setPracticeId(expanded ? null : id)}
                className="min-h-11 rounded-full bg-lp-navy px-5 text-sm font-semibold text-white hover:bg-lp-navy-2">
                {expanded ? "Close practice" : "Practice this answer"}
              </button>
              {expanded && <div className="space-y-4 text-sm">
                <p><strong>Your previous answer</strong> {practice.q.answer}</p>
                <PracticeForm key={id + ":" + practice.index} sessionId={id} index={practice.index} rating={practice.q.rating} />
              </div>}
            </>
          ) : <p className="text-sm leading-relaxed">{suggestion || "Review your latest feedback and try answering one question again in your own words."}</p>}
          <button type="button" onClick={() => onReview(latest.session)} className="flex min-h-11 items-center gap-1 text-sm font-semibold text-lp-azure hover:underline">
            Review latest session <ArrowUpRight className="size-4" />
          </button>
        </div>
      </div>
      {trend.length > 1 && <div className="rounded-3xl border border-lp-line bg-lp-card p-5 sm:p-6">
        <h3 className="font-display text-lg font-semibold">Recurring challenges</h3>
        <p className="mt-1 text-sm text-lp-muted">{recurring.length ? "Skills scoring below 70 in at least two recent interviews. Counts include only sessions that rated each skill." : "No skill scored below 70 twice in these sessions."}</p>
        {recurring.length > 0 && <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {recurring.map(skill => <li key={skill.label} className="rounded-xl bg-lp-card-2 p-4 text-sm">
            <strong>{skill.label}</strong>
            <p className="mt-1 text-lp-muted">Below 70 in {skill.count} of {skill.total} · Last score {skill.latest}</p>
          </li>)}
        </ul>}
      </div>}
      {flag && <div className="rounded-2xl border border-lp-line bg-lp-card p-5 text-sm">
        <h3 className="flex items-center gap-2 font-semibold"><Flag className="size-4" />Check for consistency · {format(new Date(flag.session.date), "d MMM yyyy")}</h3>
        <p className="my-2 leading-relaxed">{flag.issue}</p>
        <button type="button" onClick={() => onReview(flag.session)} className="font-semibold text-lp-azure hover:underline">Compare with transcript</button>
      </div>}
    </section>
  )
}
