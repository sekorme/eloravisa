"use client"

import { useState, type FormEvent } from "react"
import { ArrowRight, ChevronDown, Loader2 } from "lucide-react"
import { auth } from "@/firebase/client"
import { reviewInterviewAnswer } from "@/action/interviewSessions"
import { MAX_REVISION_LENGTH, practiceOrder, type RevisionReview, type SessionQuestion } from "@/lib/interviewCoaching"

export function PracticeForm({ sessionId, index, rating }: { sessionId: string; index: number; rating: number }) {
  const [draft, setDraft] = useState("")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  const [last, setLast] = useState<{ answer: string; review: RevisionReview } | null>(null)
  const answer = draft.trim()
  const review = last?.answer === answer ? last.review : null

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!answer || pending || review) return
    const user = auth.currentUser
    if (!user) {
      setError("Sign in to review your answer.")
      return
    }
    setError("")
    setPending(true)
    try {
      const result = await reviewInterviewAnswer(await user.getIdToken(), sessionId, index, answer)
      if (result.success) setLast({ answer, review: result.review })
      else setError(result.error)
    } catch {
      setError("Couldn’t reach your coach. Check your connection and try again.")
    } finally {
      setPending(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3 border-t border-lp-line pt-4">
      <label className="block text-sm font-semibold">
        Try this answer again
        <textarea
          value={draft}
          onChange={(e) => { setDraft(e.target.value); setError("") }}
          rows={3}
          required
          readOnly={pending}
          maxLength={MAX_REVISION_LENGTH}
          placeholder="Answer in your own words. Use only details that are true for you."
          className="mt-2 block w-full resize-y rounded-xl border border-lp-line bg-lp-card p-3 text-base font-normal leading-relaxed placeholder:text-lp-muted focus-visible:outline-2 focus-visible:outline-lp-azure sm:text-sm"
        />
      </label>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xs text-xs leading-relaxed text-lp-muted">AI reviews your draft without saving it to history or changing your interview score.</p>
        {!review && (
          <button type="submit" disabled={pending || !answer}
            className="inline-flex min-h-11 items-center gap-2 rounded-full bg-lp-navy px-5 text-sm font-semibold text-white hover:bg-lp-navy-2 disabled:opacity-50">
            {pending ? <>Reviewing… <Loader2 className="size-4 animate-spin" /></> : <>Review answer <ArrowRight className="size-4" /></>}
          </button>
        )}
      </div>
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
      <div aria-live="polite">
        {review && (
          <div className="space-y-2 rounded-xl bg-lp-sky p-4 text-sm leading-relaxed">
            <div className="flex flex-wrap items-center gap-2 font-semibold tabular-nums">
              <span>Original {rating}/5</span>
              <ArrowRight className="size-4 text-lp-muted" />
              <span className="text-lp-azure">Revision {review.rating}/5</span>
            </div>
            <p>{review.comparison}</p>
            <p><strong>Next step</strong> {review.nextStep}</p>
            <p className="text-xs text-lp-muted">Edit your answer above to practice again.</p>
          </div>
        )}
      </div>
    </form>
  )
}

export function AnswerPractice({ sessionId, questions }: { sessionId: string; questions: SessionQuestion[] }) {
  return (
    <section className="min-w-0 space-y-3 [overflow-wrap:anywhere]">
      <div>
        <h3 className="font-display text-lg font-semibold tracking-tight">Practice your answers</h3>
        <p className="mt-1 text-sm text-lp-muted">
          {questions.length > 1 ? "Start with your lowest rated answer or choose any question." : "Review your answer and try the question again."}
        </p>
      </div>
      {practiceOrder(questions).map(({ question: q, index }, position) => (
        <details key={index} open={position === 0} className="group rounded-2xl border border-lp-line bg-lp-card open:border-lp-azure/50">
          <summary className="flex min-w-0 cursor-pointer list-none items-center gap-3 rounded-2xl p-4 hover:bg-lp-card-2 focus-visible:outline-lp-azure [&::-webkit-details-marker]:hidden">
            <div className="min-w-0 flex-1">
              <p className="mb-1 font-display text-[10px] font-semibold uppercase tracking-[0.15em] text-lp-muted">Question {index + 1}</p>
              <p className="text-sm font-semibold leading-relaxed">{q.question}</p>
            </div>
            <span aria-label={`Original rating ${q.rating} out of 5`} className="shrink-0 rounded-lg bg-lp-card-2 px-2 py-1 text-sm font-semibold tabular-nums">{q.rating}/5</span>
            <ChevronDown className="size-4 shrink-0 text-lp-muted group-open:rotate-180" />
          </summary>
          <div className="space-y-4 px-4 pb-4 text-sm leading-relaxed">
            <div className="rounded-xl bg-lp-card-2 p-3">
              <p className="mb-1 text-xs font-semibold text-lp-muted">Your answer in brief</p>
              <p>{q.answer || "No answer captured."}</p>
            </div>
            {q.issue && <div><p className="font-semibold text-lp-azure">What to work on</p><p>{q.issue}</p></div>}
            {q.betterAnswer && (
              <details className="border-l-2 border-lp-azure/40 pl-3">
                <summary className="cursor-pointer font-semibold text-lp-azure">See a suggested structure</summary>
                <p className="mt-2">{q.betterAnswer}</p>
                <p className="mt-1 text-xs text-lp-muted">Check every detail against your own circumstances.</p>
              </details>
            )}
            {q.answer?.trim() && <PracticeForm sessionId={sessionId} index={index} rating={q.rating} />}
          </div>
        </details>
      ))}
    </section>
  )
}
