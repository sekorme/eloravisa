import { describe, expect, it } from "vitest"
import {
  READINESS_VERSION,
  computeReadiness,
  financeScore,
  profileFacts,
  type FinanceFacts,
  type HistoryFacts,
  type ReadinessInput,
} from "./visaReadiness"

const NOW = Date.parse("2026-12-01T00:00:00Z")
const DAY = 86_400_000
const DOCS = [
  { key: "passport", title: "Passport" },
  { key: "financialStatement", title: "Financial statement" },
  { key: "homeTies", title: "Proof of home ties" },
  { key: "travelItinerary", title: "Travel itinerary" },
]
const CLEAN_HISTORY: HistoryFacts = { refused: false, overstayed: false, recoveryStarted: false, recoveryStepsDone: 0, recoverySteps: 0 }

const funds = (over: Partial<FinanceFacts> = {}): FinanceFacts => ({
  coverage: "covered",
  required: { amount: 10_000, currency: "USD" },
  shortfall: 0,
  currency: "USD",
  flags: [],
  sponsored: false,
  analysedAt: NOW - DAY,
  statementUploadedAt: NOW - 2 * DAY,
  ...over,
})

const input = (over: Partial<ReadinessInput> = {}): ReadinessInput => ({
  requiredDocuments: DOCS,
  uploadedKeys: [],
  reviews: [],
  interviewScores: [],
  appointmentAt: null,
  now: NOW,
  finances: null,
  history: CLEAN_HISTORY,
  ...over,
})

const perfect = (over: Partial<ReadinessInput> = {}) =>
  input({
    uploadedKeys: DOCS.map((d) => d.key),
    reviews: DOCS.map((d) => ({ id: d.key, score: 100 })),
    interviewScores: [100, 100, 100],
    appointmentAt: NOW + 20 * DAY,
    finances: funds(),
    ...over,
  })

const ids = (r: ReturnType<typeof computeReadiness>) => r.nextSteps.map((s) => s.id)

describe("computeReadiness v2", () => {
  it("stamps the formula version", () => {
    expect(computeReadiness(input()).version).toBe(READINESS_VERSION)
    expect(READINESS_VERSION).toBe(3)
  })

  it("scores an empty profile 0 and starts with uploads", () => {
    const r = computeReadiness(input())
    expect(r.score).toBe(0)
    expect(r.parts).toEqual({ documents: 0, review: 0, finances: 0, interview: 0 })
    expect(ids(r)[0]).toMatch(/^upload-/)
    expect(ids(r)).toContain("funds-check")
    expect(ids(r)).toContain("interview-first")
  })

  it("scores a complete profile 100 with no steps", () => {
    const r = computeReadiness(perfect())
    expect(r.score).toBe(100)
    expect(r.adjustments).toEqual([])
    expect(r.nextSteps).toEqual([])
  })

  it("weights the four parts equally", () => {
    // Everything perfect except no funds check: loses exactly a quarter.
    expect(computeReadiness(perfect({ finances: null })).score).toBe(75)
    expect(computeReadiness(perfect({ interviewScores: [] })).score).toBe(75)
  })

  it("keeps working for callers that pass no finances or history", () => {
    const v1: ReadinessInput = perfect()
    delete v1.finances
    delete v1.history
    const r = computeReadiness(v1)
    expect(r.parts.finances).toBe(0)
    expect(r.score).toBe(75)
  })

  it("sends users without a statement to upload one before the funds check", () => {
    const r = computeReadiness(input())
    expect(r.nextSteps.find((s) => s.id === "funds-check")?.href).toBe("/dashboard/application")
    const withStatement = computeReadiness(input({ uploadedKeys: ["financialStatement"] }))
    expect(withStatement.nextSteps.find((s) => s.id === "funds-check")?.href).toBe("/dashboard/finances")
  })

  it("orders steps by stage: documents, then funds, then refusal, then interview", () => {
    const r = computeReadiness(input({ history: { ...CLEAN_HISTORY, refused: true } }))
    const stage = (prefix: string) => ids(r).findIndex((id) => id.startsWith(prefix))
    expect(stage("upload-")).toBeLessThan(stage("funds-"))
    expect(stage("funds-")).toBeLessThan(stage("refusal-"))
    expect(stage("refusal-")).toBeLessThan(stage("interview-"))
  })
})

describe("finances", () => {
  it("gives partial credit for a shortfall, never full marks", () => {
    expect(financeScore(funds({ coverage: "short", shortfall: 2_500 }))).toBe(75)
    expect(financeScore(funds({ coverage: "short", shortfall: 1 }))).toBe(95)
    expect(financeScore(funds({ coverage: "short", shortfall: 20_000 }))).toBe(0)
    expect(financeScore(funds({ coverage: "short", shortfall: null }))).toBe(30)
  })

  it("gives partial credit when coverage is unknown", () => {
    expect(financeScore(funds({ coverage: "unknown" }))).toBe(60)
  })

  it("takes points off for unexplained warnings", () => {
    const flags = [
      { kind: "large_deposit", severity: "high" as const, detail: "GHS 40,000 on 2 Nov" },
      { kind: "irregular_income", severity: "medium" as const, detail: "" },
      { kind: "other", severity: "low" as const, detail: "" },
    ]
    expect(financeScore(funds({ flags }))).toBe(80)
  })

  it("doesn't penalise a name mismatch when a sponsor pays, and asks for a sponsor letter", () => {
    const flags = [{ kind: "name_mismatch", severity: "high" as const, detail: "Statement is in another name" }]
    expect(financeScore(funds({ flags, sponsored: true }))).toBe(100)
    expect(financeScore(funds({ flags, sponsored: false }))).toBe(85)
    const r = computeReadiness(perfect({ finances: funds({ flags, sponsored: true }) }))
    expect(ids(r)).toContain("funds-sponsor")
    expect(ids(r)).not.toContain("check-flag-name_mismatch")
  })

  it("caps a stale check at 40 and asks for a re-run", () => {
    const stale = funds({ statementUploadedAt: NOW, analysedAt: NOW - DAY })
    expect(financeScore(stale)).toBe(40)
    expect(ids(computeReadiness(perfect({ finances: stale })))).toContain("funds-recheck")
  })

  it("names the shortfall in the step", () => {
    const r = computeReadiness(perfect({ finances: funds({ coverage: "short", shortfall: 2_500 }) }))
    const step = r.nextSteps.find((s) => s.id === "funds-short")
    expect(step?.label).toBe("Your statement is USD 2,500 short")
    expect(step?.href).toBe("/dashboard/statement-builder")
  })

  it("asks the user to be ready to explain a large deposit", () => {
    const flags = [{ kind: "large_deposit", severity: "high" as const, detail: "GHS 40,000 on 2 Nov" }]
    const r = computeReadiness(perfect({ finances: funds({ flags }) }))
    expect(r.nextSteps.find((s) => s.id === "check-flag-large_deposit")?.detail).toBe("GHS 40,000 on 2 Nov")
  })
})

describe("history", () => {
  it("takes 10 off for a refusal not looked at, 5 while the plan is unfinished, none when done", () => {
    const refused = { ...CLEAN_HISTORY, refused: true }
    expect(computeReadiness(perfect({ history: refused })).score).toBe(90)
    expect(computeReadiness(perfect({ history: { ...refused, recoveryStarted: true, recoverySteps: 4, recoveryStepsDone: 1 } })).score).toBe(95)
    expect(computeReadiness(perfect({ history: { ...refused, recoveryStarted: true, recoverySteps: 4, recoveryStepsDone: 4 } })).score).toBe(100)
    // An analysis with no plan steps has nothing left to finish.
    expect(computeReadiness(perfect({ history: { ...refused, recoveryStarted: true } })).score).toBe(100)
  })

  it("explains each deduction", () => {
    const r = computeReadiness(perfect({ history: { ...CLEAN_HISTORY, refused: true } }))
    expect(r.adjustments).toEqual([{ id: "refusal", label: "Past refusal not looked at yet", points: -10 }])
    expect(ids(r)).toContain("refusal-start")
  })

  it("adds a step, not a penalty, for a past overstay", () => {
    const r = computeReadiness(perfect({ history: { ...CLEAN_HISTORY, overstayed: true } }))
    expect(r.score).toBe(100)
    expect(ids(r)).toEqual(["check-overstay"])
  })

  it("adds expiry penalties to the adjustments", () => {
    const r = computeReadiness(perfect({ reviews: [...DOCS.map((d) => ({ id: d.key, score: 100 })), { id: "passport", score: 100, expiryDate: "2026-11-01" }] }))
    expect(r.adjustments.map((a) => a.id)).toContain("invalid-passport")
    expect(r.score).toBe(90)
  })
})

describe("profileFacts", () => {
  it("handles an empty or missing profile", () => {
    expect(profileFacts(null)).toEqual({ finances: null, history: CLEAN_HISTORY })
    expect(profileFacts({})).toEqual({ finances: null, history: CLEAN_HISTORY })
  })

  it("reads the funds check and spots a newer statement", () => {
    const { finances } = profileFacts({
      documents: { financialStatement: { url: "x", uploadedAt: "2026-12-01T10:00:00.000Z" } },
      financialAnalysis: {
        coverage: "short",
        currency: "GHS",
        required: { amount: 150_000, currency: "GHS", basis: "" },
        shortfall: 20_000,
        flags: [{ kind: "large_deposit", severity: "high", detail: "d" }, { kind: "bogus", severity: "extreme" }],
        analysedAt: Date.parse("2026-11-20T00:00:00Z"),
        input: { fundedBy: "self" },
      },
    })
    expect(finances).toMatchObject({ coverage: "short", shortfall: 20_000, sponsored: false })
    expect(finances?.flags).toHaveLength(1)
    expect(finances!.statementUploadedAt! > finances!.analysedAt).toBe(true)
  })

  it("treats a sponsor named in onboarding or in the funds check as sponsored", () => {
    const fa = { coverage: "covered", analysedAt: 1, input: { fundedBy: "self" } }
    expect(profileFacts({ financialAnalysis: fa, onboarding: { sponsor: "Parent" } }).finances?.sponsored).toBe(true)
    expect(profileFacts({ financialAnalysis: { ...fa, input: { fundedBy: "sponsor" } } }).finances?.sponsored).toBe(true)
    expect(profileFacts({ financialAnalysis: fa, onboarding: { sponsor: "Self" } }).finances?.sponsored).toBe(false)
  })

  it("reads refusal history and recovery progress", () => {
    const { history } = profileFacts({
      onboarding: { refused: "yes", overstayed: "no" },
      refusalRecovery: { analysis: { plan: [{}, {}, {}] }, done: { 0: true, 1: false, 2: true } },
    })
    expect(history).toEqual({ refused: true, overstayed: false, recoveryStarted: true, recoveryStepsDone: 2, recoverySteps: 3 })
  })

  it("ignores a funds check without a timestamp", () => {
    expect(profileFacts({ financialAnalysis: { coverage: "covered" } }).finances).toBeNull()
  })
})

describe("finances from statement checks (v3)", () => {
  const checks = (statuses: ("pass" | "warn" | "fail" | "unknown")[]) =>
    statuses.map((status, i): NonNullable<FinanceFacts["checks"]>[number] => ({ id: ["funds", "history", "recency", "holder", "stability", "readability"][i], status, title: `T${i}`, detail: `D${i}` }))

  it("averages pass 100, warning 60, fail 0 and ignores unknown rows", () => {
    expect(financeScore(funds({ checks: checks(["pass", "pass", "pass", "pass", "pass", "pass"]) }))).toBe(100)
    expect(financeScore(funds({ checks: checks(["pass", "warn", "fail", "unknown", "unknown", "unknown"]) }))).toBe(53)
    expect(financeScore(funds({ checks: checks(["unknown", "unknown"]) }))).toBe(60)
  })

  it("still caps a stale check", () => {
    const stale = funds({ checks: checks(["pass", "pass"]), statementUploadedAt: NOW, analysedAt: NOW - DAY })
    expect(financeScore(stale)).toBe(40)
  })

  it("turns failed and warned rows into steps, using the check's fix", () => {
    const c = checks(["pass", "fail", "warn", "pass", "warn", "pass"])
    c[1].fix = { label: "Get a 6-month statement from your bank", href: "/dashboard/application" }
    const r = computeReadiness(perfect({ finances: funds({ checks: c }) }))
    expect(ids(r)).toEqual(["funds-history", "funds-recency", "funds-stability"])
    expect(r.nextSteps[0].label).toBe("Get a 6-month statement from your bank")
    expect(r.nextSteps.find((s) => s.id === "funds-recency")?.label).toBe("Get an updated statement before your appointment")
  })

  it("names the gap once when funds are short", () => {
    const c = checks(["fail", "pass", "pass", "pass", "pass", "pass"])
    const r = computeReadiness(perfect({ finances: funds({ coverage: "short", shortfall: 2_500, checks: c }) }))
    expect(ids(r)).toEqual(["funds-short"])
  })

  it("reads checks from the saved analysis and drops malformed rows and off-site links", () => {
    const { finances } = profileFacts({
      financialAnalysis: {
        coverage: "covered",
        analysedAt: 1,
        checks: [
          { id: "history", status: "fail", title: "t", detail: "d", fix: { label: "l", href: "/dashboard/application" } },
          { id: "holder", status: "warn", title: "t", detail: "d", fix: { label: "l", href: "https://evil.example" } },
          { id: "x", status: "bogus" },
        ],
      },
    })
    expect(finances?.checks).toHaveLength(2)
    expect(finances?.checks?.[0].fix?.href).toBe("/dashboard/application")
    expect(finances?.checks?.[1].fix).toBeUndefined()
  })
})

describe("staleness across statements", () => {
  it("uses the newest upload among all statements", () => {
    const fa = { coverage: "covered", analysedAt: Date.parse("2026-11-20T00:00:00Z") }
    const older = { uploadedAt: "2026-11-01T00:00:00.000Z" }
    const newer = { uploadedAt: "2026-11-25T00:00:00.000Z" }
    expect(profileFacts({ financialAnalysis: fa, documents: { financialStatement: older } }).finances?.statementUploadedAt).toBe(Date.parse(older.uploadedAt))
    expect(profileFacts({ financialAnalysis: fa, documents: { financialStatement: older, financialStatement3: newer } }).finances?.statementUploadedAt).toBe(Date.parse(newer.uploadedAt))
    expect(profileFacts({ financialAnalysis: fa, documents: {} }).finances?.statementUploadedAt).toBeNull()
  })
})

