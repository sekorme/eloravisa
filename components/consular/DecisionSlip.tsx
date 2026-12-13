"use client";

import Link from "next/link";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { SessionInsights, type SessionFeedbackV2, type SessionTurn } from "@/components/interview/SessionInsights";
import { ArrowRight, Loader2, RotateCcw } from "lucide-react";
import { countryStyle, type Officer } from "@/lib/consularInterview";

export type Decision = "approved" | "refused";

export interface InterviewResult {
    endedBy: "user" | "dropped" | "completed";
    /** What the officer passed to end_interview, if anything. */
    officerDecision: { decision: Decision; reason: string } | null;
    durationSec: number;
    endedAt: number;
    scoring: "pending" | "scored" | "saved" | "insufficient" | "failed";
    sessionId?: string;
    transcript?: SessionTurn[];
    feedback?: SessionFeedbackV2 & { decision: Decision | "undecided"; decisionReason: string; overallScore: number; summary: string } | null;
}

interface DecisionSlipProps {
    result: InterviewResult;
    officer: Officer | null;
    countryName: string;
    consulate: string;
    ticket: string;
    onRetry: () => void;
    onSaveAgain: () => void;
}

function heading(decision: Decision, countryName: string, decidesOnTheSpot: boolean) {
    if (!decidesOnTheSpot) return decision === "approved" ? "Recommended for approval" : "Recommended for refusal";
    if (decision === "approved") return "Visa approved";
    return countryName === "United States" ? "Refused under section 214(b)" : "Visa refused";
}

/** The outcome at the window, shown after the officer ends the interview (or the applicant hangs up). */
export function DecisionSlip({ result, officer, countryName, consulate, ticket, onRetry, onSaveAgain }: DecisionSlipProps) {
    const { decidesOnTheSpot } = countryStyle(countryName);
    const officerSaid = result.officerDecision;
    const scorerSaid = result.feedback && result.feedback.decision !== "undecided" ? result.feedback.decision : null;
    // The officer's own decision wins; otherwise the scorer's read of the transcript.
    const decision: Decision | null = officerSaid?.decision ?? scorerSaid;
    const reason = officerSaid?.reason || result.feedback?.decisionReason || "";
    const approved = decision === "approved";
    const stamp = decidesOnTheSpot ? (approved ? "Approved" : "Refused") : (approved ? "Recommended" : "Not recommended");
    const duration = `${Math.floor(result.durationSec / 60)}m ${String(result.durationSec % 60).padStart(2, "0")}s`;
    const date = new Date(result.endedAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

    return (
        <div className="absolute inset-0 overflow-y-auto bg-gradient-to-b from-[#0d2e25] to-lp-navy p-4 sm:p-8">
            <div className="cr-slip relative mx-auto max-w-lg rounded-[1.25rem] bg-lp-card p-6 text-lp-fg shadow-[0_30px_80px_-30px_rgba(0,0,0,0.6)] sm:p-8">
                <div className="flex items-start justify-between gap-4 border-b border-dashed border-lp-line pb-4">
                    <div className="min-w-0">
                        <p className="font-display text-[10px] font-medium uppercase tracking-[0.18em] text-lp-muted">{consulate}</p>
                        <p className="mt-1 text-xs text-lp-muted">
                            {officer ? `${officer.name} · Window ${officer.window} · ` : ""}No. {ticket} · {date} · {duration}
                        </p>
                    </div>
                </div>

                <div className="relative py-6">
                    {decision && (
                        <span
                            className={`cr-stamp mb-3 inline-block rounded-md border-[3px] px-3 py-1 font-display text-sm font-bold uppercase tracking-[0.2em] ${approved ? "border-lp-azure text-lp-azure" : "border-red-600 text-red-600 dark:border-red-400 dark:text-red-400"}`}
                            aria-hidden="true"
                        >
                            {stamp}
                        </span>
                    )}

                    {decision ? (
                        <>
                            <p className="font-display text-[10px] font-medium uppercase tracking-[0.18em] text-lp-muted">Practice decision</p>
                            <h2 className="mt-1 font-display text-2xl font-semibold tracking-[-0.03em] sm:text-3xl">{heading(decision, countryName, decidesOnTheSpot)}</h2>
                            {reason && <p className="mt-4 border-l-2 border-lp-line pl-3 text-sm leading-relaxed text-lp-fg/85">{reason}</p>}
                            {!decidesOnTheSpot && <p className="mt-3 text-xs text-lp-muted">Here the officer only recommends; the decision would arrive later.</p>}
                        </>
                    ) : (
                        <>
                            <p className="font-display text-[10px] font-medium uppercase tracking-[0.18em] text-lp-muted">No decision</p>
                            <h2 className="mt-1 font-display text-2xl font-semibold tracking-[-0.03em]">
                                {result.endedBy === "dropped" ? "The connection dropped" : result.endedBy === "completed" ? "Interview complete" : "You left the window early"}
                            </h2>
                            <p className="mt-2 text-sm text-lp-muted">
                                {result.scoring === "pending" ? "Reviewing your answers…" : "No decision was recorded for this practice session."}
                            </p>
                        </>
                    )}
                </div>

                <div className="rounded-xl border border-lp-line bg-lp-card-2 p-4">
                    {result.scoring === "pending" && (
                        <p className="flex items-center gap-2 text-sm text-lp-muted"><Loader2 className="h-4 w-4 animate-spin text-lp-azure" /> Scoring your interview…</p>
                    )}
                    {result.scoring === "scored" && result.feedback && (
                        <div className="flex items-start gap-4">
                            <div className="shrink-0 text-center">
                                <p className="font-display text-3xl font-semibold tabular-nums text-lp-azure">{result.feedback.overallScore}</p>
                                <p className="font-display text-[9px] uppercase tracking-[0.16em] text-lp-muted">of 100</p>
                            </div>
                            <p className="line-clamp-4 [overflow-wrap:anywhere] text-sm leading-relaxed text-lp-fg/85">{result.feedback.summary}</p>
                        </div>
                    )}
                    {result.scoring === "insufficient" && <p className="text-sm text-lp-muted">We saved your session, but there were no recorded answers to review.</p>}
                    {result.scoring === "saved" && <p className="text-sm text-lp-muted">Saved to your history. You can score it from there.</p>}
                    {result.scoring === "failed" && (
                        <div className="space-y-2 text-sm">
                            <p>We couldn’t confirm the final save. Check your connection or look in your history for an autosaved transcript.</p>
                            <button type="button" onClick={onSaveAgain} className="min-h-11 rounded-full bg-lp-navy px-4 font-semibold text-white">Retry saving</button>
                        </div>
                    )}
                </div>

                {result.scoring === "scored" && result.sessionId && result.feedback && (
                    <Dialog>
                        <DialogTrigger asChild>
                            <button type="button" className="mt-5 flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-lp-navy px-4 py-3 text-sm font-semibold text-white hover:bg-lp-navy-2 focus-visible:outline-lp-azure">
                                {result.feedback.questions?.length ? "Review & practice answers" : "Review feedback"}
                                <ArrowRight className="size-4 shrink-0" />
                            </button>
                        </DialogTrigger>
                        <DialogContent data-lenis-prevent className="max-h-[90dvh] grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden rounded-2xl border-lp-line bg-lp-card-2 p-0 text-lp-fg sm:max-w-3xl">
                            <DialogHeader className="min-w-0 border-b border-lp-line bg-lp-card py-4 pr-12 pl-4 text-left sm:pl-6">
                                <DialogTitle className="font-display text-xl">Interview coaching</DialogTitle>
                                <DialogDescription className="text-lp-muted">{consulate} · {date} · {duration}</DialogDescription>
                            </DialogHeader>
                            <div className="min-h-0 min-w-0 overflow-y-auto overscroll-contain p-3 sm:p-6">
                                <SessionInsights sessionId={result.sessionId} feedback={result.feedback} transcript={result.transcript} />
                            </div>
                        </DialogContent>
                    </Dialog>
                )}

                <div className="mt-5 flex flex-wrap gap-3">
                    <button
                        type="button"
                        onClick={onRetry}
                        className="flex items-center gap-2 rounded-full border border-lp-line px-5 py-2.5 text-sm font-semibold text-lp-fg transition-colors hover:bg-lp-card-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lp-azure focus-visible:ring-offset-2"
                    >
                        <RotateCcw className="h-4 w-4" /> Take another number
                    </button>
                    {result.scoring === "saved" && (
                        <Link
                            href="/dashboard/ai-mock-interview#history"
                            className="rounded-full border border-lp-line px-5 py-2.5 text-sm font-semibold text-lp-fg transition-colors hover:bg-lp-card-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lp-azure"
                        >
                            Open history
                        </Link>
                    )}
                </div>
            </div>
        </div>
    );
}
