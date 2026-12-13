export const MAX_REVISION_LENGTH = 1600

export interface SessionQuestion {
  question: string
  answer: string
  rating: number
  issue?: string
  betterAnswer?: string
}

export interface RevisionReview {
  rating: number
  comparison: string
  nextStep: string
}

// Keep the saved array index for the server even when a later answer comes first.
export function practiceOrder(questions: SessionQuestion[]) {
  return questions.map((question, index) => ({ question, index }))
    .sort((a, b) => a.question.rating - b.question.rating)
}

export function validRevision(sessionId: string, index: number, answer: string) {
  return typeof sessionId === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(sessionId)
    && Number.isInteger(index) && index >= 0 && index < 30
    && typeof answer === "string" && answer.length <= MAX_REVISION_LENGTH && !!answer.trim()
}

// A malformed model result should allow another attempt, never become a low score.
export function readRevisionReview(raw: unknown): RevisionReview | null {
  if (!raw || typeof raw !== "object") return null
  const { rating, comparison, nextStep } = raw as Partial<RevisionReview>
  if (typeof rating !== "number" || !Number.isInteger(rating) || rating < 1 || rating > 5 ||
      typeof comparison !== "string" || !comparison.trim() || typeof nextStep !== "string" || !nextStep.trim()) return null
  return { rating, comparison: comparison.trim().slice(0, 600), nextStep: nextStep.trim().slice(0, 400) }
}
