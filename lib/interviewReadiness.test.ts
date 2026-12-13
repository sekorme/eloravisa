import { describe, expect, it } from "vitest"
import { interviewReadiness } from "./interviewReadiness"

const session = (day: number, overallScore = 70) => ({
  id: String(day), date: new Date(2026, 1, day).toISOString(), feedback: { overallScore },
})

describe("interview readiness", () => {
  it("excludes checkpoints, failed scores, missing dates and invalid scores", () => {
    expect(interviewReadiness([
      { ...session(1), status: "checkpoint" }, { ...session(1), scoringStatus: "failed" },
      { ...session(1), date: "" }, session(1, NaN), session(1, 101), { ...session(1), feedback: null },
    ])).toBeNull()
  })

  it("keeps a real zero without inventing a prior score", () => {
    const result = interviewReadiness([session(1, 0)])
    expect(result?.latest.score).toBe(0)
    expect(result?.change).toBeNull()
  })

  it("orders the latest seven attempts and compares the last two", () => {
    const result = interviewReadiness([session(8, 55), ...Array.from({ length: 7 }, (_, i) => session(i + 1))])
    expect(result?.trend.map(r => r.session.id)).toEqual(["2", "3", "4", "5", "6", "7", "8"])
    expect(result?.change).toBe(-15)
  })

  it("counts only recorded skill scores below 70 and preserves the original practice index", () => {
    const result = interviewReadiness([
      session(1), ...[0, 69, 70].map((financialScore, i) => ({
        ...session(i + 2), feedback: { overallScore: 80, financialScore, questions: [
          { question: "Where?", answer: "London", rating: 4 },
          { question: "Who pays?", answer: "I do", rating: 2 },
        ] },
      })),
    ])
    expect(result?.recurring).toEqual([{ label: "Funding explanation", count: 2, total: 3, latest: 70 }])
    expect(result?.practice?.index).toBe(1)
    expect(result?.flag).toBeUndefined()
  })

  it("attributes an explicit concern to the right session and skips negated feedback", () => {
    const result = interviewReadiness(["Conflicting travel dates", "No inconsistencies found"].map((note, i) => ({
      ...session(i + 1), feedback: { overallScore: 80, redFlags: [note] },
    })))
    expect(result?.flag?.session.id).toBe("1")
  })
})
