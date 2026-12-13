"use client"

import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Calendar, ChevronRight, Mic, Clock, Trash2, Video, Keyboard, Loader2, RefreshCcw, Timer } from "lucide-react"
import { useState, useEffect } from "react"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { SessionInsights, DecisionBadge, type SessionFeedbackV2, type SessionTurn } from "./SessionInsights"
import { rescoreInterviewSession } from "@/action/interviewSessions"
import { auth, db } from '@/firebase/client'
import { collection, onSnapshot, query, orderBy, deleteDoc, doc } from 'firebase/firestore'
import { onAuthStateChanged } from "firebase/auth"
import { format } from "date-fns"
import { Button } from "@/components/ui/button"
import { toast } from "sonner"
import { InterviewReadiness } from "./InterviewReadiness"
import { activeMemberOf, sessionBelongsTo } from "@/lib/family"

interface InterviewRecord {
  memberId?: string
  id: string
  date: string
  destination?: string
  visaType?: string
  status?: string
  mode?: "consular" | "voice" | "text"
  durationSec?: number | null
  scoringStatus?: "scored" | "failed" | "insufficient"
  transcript?: SessionTurn[]
  feedback?: SessionFeedbackV2
}

export function InterviewHistory() {
  const [selectedInterview, setSelectedInterview] = useState<InterviewRecord | null>(null)
  const [history, setHistory] = useState<InterviewRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [rescoringId, setRescoringId] = useState<string | null>(null)

  const [loadFailed, setLoadFailed] = useState(false)
  useEffect(() => {
    let stop: (() => void) | undefined
    const unsubscribeAuth = onAuthStateChanged(auth, user => {
      stop?.()
      setHistory([])
      setSelectedInterview(null)
      setDeleteId(null)
      setLoading(!!user)
      setLoadFailed(false)
      if (!user) return

      // Refilter immediately on profile switches even if no session changed.
      let member: string | undefined
      let sessions: InterviewRecord[] | undefined
      function refresh() {
        if (!member || !sessions) return
        const active = member
        const data = sessions.filter(session => sessionBelongsTo(session, active))
        setHistory(data)
        setSelectedInterview(prev => prev ? data.find(d => d.id === prev.id) ?? null : null)
        setLoading(false)
      }
      function fail() {
        stop?.()
        setHistory([])
        setSelectedInterview(null)
        setDeleteId(null)
        setLoadFailed(true)
        setLoading(false)
      }
      const profile = doc(db, "users", user.uid)
      const stopProfile = onSnapshot(profile, snapshot => {
        if (!snapshot.exists()) return fail()
        const next = activeMemberOf(snapshot.data())
        if (next === member) return
        member = next
        setDeleteId(null)
        refresh()
      }, fail)
      const q = query(collection(profile, "interview_sessions"), orderBy("date", "desc"))
      const stopSessions = onSnapshot(q, snapshot => {
        sessions = snapshot.docs.map(d => ({ ...d.data(), id: d.id } as InterviewRecord))
        refresh()
      }, fail)
      stop = () => { stopProfile(); stopSessions() }
    })
    return () => { stop?.(); unsubscribeAuth() }
  }, [])

  // Sessions whose AI scoring failed (or older ones saved without feedback)
  // can be scored again from the saved transcript.
  const canRescore = (r: InterviewRecord) =>
    (r.status !== "checkpoint" || Date.now() - Date.parse(r.date) >= 10 * 60_000) &&
    !r.feedback && r.scoringStatus !== "insufficient" && (r.transcript?.length ?? 0) > 0

  const handleRescore = async (id: string) => {
    if (!auth.currentUser) return
    setRescoringId(id)
    try {
      const result = await rescoreInterviewSession(await auth.currentUser.getIdToken(), id)
      if (result.success) toast.success("Interview scored")
      else toast.error(result.error)
    } catch {
      toast.error("Couldn't score this interview")
    } finally {
      setRescoringId(null)
    }
  }

  const modeMeta = (mode?: InterviewRecord["mode"]) =>
    mode === "consular" ? { label: "Video", icon: Video }
      : mode === "text" ? { label: "Text", icon: Keyboard }
      : { label: "Voice", icon: Mic }

  const formatDuration = (sec?: number | null) =>
    typeof sec === "number" && sec > 0 ? (sec < 60 ? `${sec}s` : `${Math.round(sec / 60)} min`) : null

  const handleDelete = async () => {
    if (!deleteId || !auth.currentUser) return

    try {
      await deleteDoc(doc(db, 'users', auth.currentUser.uid, 'interview_sessions', deleteId))
      toast.success("Interview session deleted")
      setDeleteId(null)
      // If the deleted interview was open in dialog, close it
      if (selectedInterview?.id === deleteId) {
        setSelectedInterview(null)
      }
    } catch (error) {
      console.error("Error deleting interview:", error)
      toast.error("Failed to delete interview")
    }
  }

  if (loadFailed) return <p role="alert">Couldn’t load interview history. Refresh the page to try again.</p>

  return (
    <div className="space-y-4 mt-12">
      {!loading && <InterviewReadiness sessions={history} onReview={setSelectedInterview} />}
      <div className="flex items-center justify-between px-1">
        <h2 className="font-display text-2xl font-semibold tracking-[-0.04em] text-lp-fg">Past Sessions</h2>
        <Badge variant="secondary" className="font-bold">History</Badge>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {loading ? (
          <div className="col-span-full p-6 text-center text-muted-foreground">Loading history...</div>
        ) : history.length === 0 ? (
          <div className="col-span-full p-6 text-center text-muted-foreground">No past sessions found.</div>
        ) : history.map((item) => (
          <Card
            key={item.id} 
            className="group relative cursor-pointer hover:border-primary/50 transition-all border-lp-line bg-lp-card shadow-sm hover:shadow-md overflow-hidden"
            onClick={() => setSelectedInterview(item)}
          >
            <div className="absolute top-2 right-2 z-10">
                <Button 
                    variant="ghost" 
                    size="icon" 
                    className="h-8 w-8 text-red-500/20 dark:hover:bg-red-900/20"
                    onClick={(e) => {
                        e.stopPropagation();
                        setDeleteId(item.id);
                    }}
                >
                    <Trash2 size={16} />
                </Button>
            </div>

            <CardContent className="p-4 flex flex-col gap-4 h-full justify-between">
              <div className="space-y-4">
                {(() => { const m = modeMeta(item.mode); return (
                <div className="flex items-start justify-between pr-8">
                  <div className="flex items-center gap-2">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-lp-sky text-lp-azure transition-colors group-hover:bg-lp-navy group-hover:text-[#8FCDAF]">
                      <m.icon size={18} />
                    </div>
                    <span className="font-display text-[10px] font-medium uppercase tracking-[0.16em] text-lp-muted">{m.label}</span>
                  </div>
                  <div className="text-right">
                    <div className="font-display text-xl font-semibold tracking-[-0.03em]">
                        {item.feedback?.overallScore != null ? `${item.feedback.overallScore}%` : '—'}
                    </div>
                    {!item.feedback && (
                        <div className="font-display text-[10px] font-medium uppercase tracking-[0.14em] text-lp-muted">
                            {item.status === "checkpoint" ? "Autosaved" : item.scoringStatus === "insufficient" ? "Too short" : "Not scored"}
                        </div>
                    )}
                  </div>
                </div>
                ); })()}
                <DecisionBadge decision={item.feedback?.decision} />

                <div className="space-y-1.5">
                  <h3 className="font-bold text-sm text-lp-fg line-clamp-1">
                    {item.destination || 'Unknown'} – {item.visaType || 'N/A'}
                  </h3>
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center gap-2 text-[10px] text-lp-muted font-bold uppercase tracking-wider">
                        <Calendar size={12} className="shrink-0" />
                        {item.date ? format(new Date(item.date), 'MMM d, yyyy') : 'Unknown Date'}
                    </div>
                    <div className="flex items-center gap-2 text-[10px] text-lp-muted font-bold uppercase tracking-wider">
                        <Clock size={12} className="shrink-0" />
                        {item.date ? format(new Date(item.date), 'h:mm a') : ''}
                    </div>
                    {formatDuration(item.durationSec) && (
                        <div className="flex items-center gap-2 text-[10px] text-lp-muted font-bold uppercase tracking-wider">
                            <Timer size={12} className="shrink-0" />
                            {formatDuration(item.durationSec)}
                        </div>
                    )}
                  </div>
                </div>
              </div>

              {canRescore(item) ? (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); handleRescore(item.id) }}
                  disabled={rescoringId === item.id}
                  className="flex h-9 w-full items-center justify-center gap-2 rounded-full bg-lp-navy text-xs font-semibold text-white transition-colors hover:bg-lp-navy-2 disabled:opacity-60"
                >
                  {rescoringId === item.id ? <Loader2 size={14} className="animate-spin" /> : <RefreshCcw size={14} />}
                  {rescoringId === item.id ? "Scoring..." : "Score this interview"}
                </button>
              ) : (
              <button type="button" onClick={(event) => { event.stopPropagation(); setSelectedInterview(item) }}
                className="flex w-full items-center justify-between border-t border-lp-line pt-2 text-left">
                <span className="font-display text-[10px] font-medium uppercase tracking-[0.16em] text-lp-muted">
                  {item.feedback?.questions?.length ? "Review & practice" : "View details"}
                </span>
                <ChevronRight size={14} className="text-lp-muted/60 group-hover:text-lp-azure group-hover:translate-x-1 transition-all" />
              </button>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Details Dialog */}
      <Dialog open={!!selectedInterview} onOpenChange={(open) => !open && setSelectedInterview(null)}>
        <DialogContent data-lenis-prevent className="max-h-[90dvh] grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden rounded-2xl border-lp-line bg-lp-card p-0 text-lp-fg sm:max-w-[800px]">
          <DialogHeader className="border-b border-lp-line py-4 pr-12 pl-4 text-left sm:pl-6">
            <DialogTitle>Interview feedback</DialogTitle>
          </DialogHeader>
          {selectedInterview && (
             <div className="min-h-0 min-w-0 space-y-6 overflow-y-auto overscroll-contain p-4 md:p-6">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-lp-line pb-4">
                    <div>
                        <div className="flex flex-wrap items-center gap-2 mb-1">
                            <h3 className="font-display font-semibold text-lg tracking-[-0.02em] text-lp-fg">Session Details</h3>
                            <span className="font-display text-[10px] font-medium uppercase tracking-[0.16em] text-lp-muted">{modeMeta(selectedInterview.mode).label}{formatDuration(selectedInterview.durationSec) ? ` · ${formatDuration(selectedInterview.durationSec)}` : ""}</span>
                            {selectedInterview.status === 'completed' && (
                                <Badge variant="outline" className="bg-lp-sky text-lp-azure border-lp-azure/30 text-[10px] uppercase">
                                    Completed
                                </Badge>
                            )}
                        </div>
                        <p className="text-sm text-lp-muted">
                            {selectedInterview.destination} – {selectedInterview.visaType}
                        </p>
                    </div>
                    <div className="text-right">
                        <div className="flex items-center gap-2 text-xs font-medium text-lp-muted">
                            <Calendar size={14} />
                            {selectedInterview.date ? format(new Date(selectedInterview.date), 'MMM d, yyyy') : ''}
                        </div>
                        <div className="flex items-center gap-2 text-xs font-medium text-lp-muted mt-1">
                            <Clock size={14} />
                            {selectedInterview.date ? format(new Date(selectedInterview.date), 'h:mm a') : ''}
                        </div>
                    </div>
                </div>

                {selectedInterview.feedback ? (
                  <SessionInsights sessionId={selectedInterview.id} feedback={selectedInterview.feedback} />
                ) : (
                  <div className="flex flex-col items-center gap-3 rounded-2xl border border-lp-line bg-lp-card-2 p-8 text-center">
                    <p className="font-display text-lg font-semibold tracking-[-0.02em]">
                      {selectedInterview.status === "checkpoint" ? "Autosaved transcript. Partial interviews can be scored ten minutes after the last save." : selectedInterview.scoringStatus === "insufficient" ? "This session was too short to score" : "This session hasn't been scored yet"}
                    </p>
                    {canRescore(selectedInterview) && (
                      <Button
                        onClick={() => handleRescore(selectedInterview.id)}
                        disabled={rescoringId === selectedInterview.id}
                        className="h-11 rounded-full bg-lp-navy px-6 font-semibold text-white hover:bg-lp-navy-2"
                      >
                        {rescoringId === selectedInterview.id ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCcw className="mr-2 h-4 w-4" />}
                        Score this interview
                      </Button>
                    )}
                  </div>
                )}
                {/* Transcript last, after the feedback it supports */}
                <SessionInsights sessionId={selectedInterview.id} transcript={selectedInterview.transcript} />
             </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={!!deleteId} onOpenChange={(open) => !open && setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Are you sure?</AlertDialogTitle>
            <AlertDialogDescription>
              This action cannot be undone. This will permanently delete this interview session and its feedback from your history.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-red-600 hover:bg-red-700">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
