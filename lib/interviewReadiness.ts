import type { SessionFeedbackV2 } from "@/components/interview/SessionInsights"

export const skills = {
  clarityScore: "Answer clarity",
  consistencyScore: "Consistency",
  confidenceScore: "Directness",
  intentScore: "Intent to return",
  financialScore: "Funding explanation",
  tiesScore: "Ties to home country",
  purposeScore: "Purpose of travel",
} as const

export interface ReadinessSession {
  id: string
  date: string
  status?: string
  scoringStatus?: string
  feedback?: SessionFeedbackV2 | null
}

function validScore(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100
}

export function interviewReadiness<T extends ReadinessSession>(sessions: T[]) {
  const recent = sessions.flatMap(session => {
    const feedback = session.feedback
    if (session.status === "checkpoint" || (session.scoringStatus && session.scoringStatus !== "scored")
      || !Number.isFinite(Date.parse(session.date)) || !feedback || !validScore(feedback.overallScore)) return []
    return [{ session, feedback, score: feedback.overallScore }]
  }).sort((a, b) => Date.parse(b.session.date) - Date.parse(a.session.date)).slice(0, 7)
  const latest = recent[0]
  if (!latest) return null

  const recurring = (Object.keys(skills) as (keyof typeof skills)[]).flatMap(key => {
    const scores = recent.map(r => r.feedback[key]).filter(validScore)
    const count = scores.filter(score => score < 70).length
    return count >= 2 ? [{ label: skills[key], count, total: scores.length, latest: scores[0] }] : []
  }).sort((a, b) => b.count - a.count || a.latest - b.latest)

  // Show the coach's own words. A low score alone cannot establish a contradiction.
  const flag = recent.flatMap(({ feedback, session }) => {
    const notes = [feedback.redFlags, feedback.weaknesses].flatMap(list => Array.isArray(list) ? list : [])
    const issue = notes.find(note => typeof note === "string" &&
      /\b(inconsisten\w*|contradict\w*|conflicting|mismatch\w*|discrepanc\w*|doesn.t match|does not match)\b/i.test(note) &&
      !/\b(no|without|not)\b/i.test(note.replace(/does not match/gi, "")))
    return issue ? [{ issue, session }] : []
  })[0]

  const questions = latest.feedback.questions
  const practice = Array.isArray(questions) ? questions.map((q, index) => ({ q, index }))
    .filter(({ q }) => q?.question?.trim() && q.answer?.trim() && Number.isInteger(q.rating) && q.rating >= 1 && q.rating <= 5)
    .sort((a, b) => a.q.rating - b.q.rating)[0] : undefined
  return {
    latest, recurring, flag, practice,
    change: recent.length > 1 ? latest.score - recent[1].score : null,
    trend: recent.reverse(),
  }
}
