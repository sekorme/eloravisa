import { describe, expect, it } from "vitest"
import { checkStatement, combineChecks, namesMatch, statementRules, type CheckContext, type StatementFacts } from "./statementChecks"

const NOW = Date.parse("2026-12-01T00:00:00Z")
const DAY = 86_400_000

const facts = (over: Partial<StatementFacts> = {}): StatementFacts => ({
  currency: "GHS",
  periodStart: "2026-05-20",
  periodEnd: "2026-11-25",
  monthsCovered: 6,
  closingBalance: 200_000,
  averageBalance: 180_000,
  accountHolder: "KWAME A. MENSAH",
  flags: [],
  ...over,
})

const ctx = (over: Partial<CheckContext> = {}): CheckContext => ({
  required: { amount: 10_000, currency: "USD" },
  closingInRequired: 13_000,
  averageInRequired: 12_000,
  rules: { months: 6, maxAgeDays: 30, source: "default" },
  applicantName: "Kwame Mensah",
  sponsored: false,
  appointmentAt: null,
  now: NOW,
  ...over,
})

const run = (f: Partial<StatementFacts> = {}, c: Partial<CheckContext> = {}) =>
  Object.fromEntries(checkStatement(facts(f), ctx(c)).map((x) => [x.id, x]))

describe("statementRules", () => {
  it("uses the requirement's values, else the defaults", () => {
    expect(statementRules(null)).toEqual({ months: 6, maxAgeDays: 30, source: "default" })
    expect(statementRules({ statementMonths: 3, statementMaxAgeDays: null })).toEqual({ months: 3, maxAgeDays: 30, source: "requirement" })
    expect(statementRules({ statementMonths: 0, statementMaxAgeDays: 0 })).toEqual({ months: 6, maxAgeDays: 30, source: "default" })
  })
})

describe("checkStatement", () => {
  it("passes a good statement on every row, in display order", () => {
    const checks = checkStatement(facts(), ctx())
    expect(checks.map((c) => c.id)).toEqual(["funds", "history", "recency", "holder", "stability", "readability"])
    expect(checks.every((c) => c.status === "pass")).toBe(true)
  })

  it("funds: warns within 10%, fails beyond, unknown without a figure or rate", () => {
    expect(run({}, { closingInRequired: 9_500 }).funds.status).toBe("warn")
    const fail = run({}, { closingInRequired: 7_500 }).funds
    expect(fail.status).toBe("fail")
    expect(fail.detail).toContain("USD 2,500 short")
    expect(fail.fix?.href).toBe("/dashboard/statement-builder")
    expect(run({}, { required: null }).funds.status).toBe("unknown")
    expect(run({}, { closingInRequired: null }).funds.status).toBe("unknown")
    expect(run({ closingBalance: null }).funds.status).toBe("unknown")
  })

  it("history: one month short warns, more fails", () => {
    expect(run({ monthsCovered: 5 }).history.status).toBe("warn")
    expect(run({ monthsCovered: 3 }).history.status).toBe("fail")
    expect(run({ monthsCovered: 3 }, { rules: { months: 3, maxAgeDays: 30, source: "requirement" } }).history.status).toBe("pass")
    expect(run({ periodStart: null }).history.status).toBe("unknown")
  })

  it("recency without an appointment: judged against today", () => {
    expect(run({ periodEnd: "2026-11-05" }).recency.status).toBe("pass")
    expect(run({ periodEnd: "2026-10-01" }).recency.status).toBe("fail")
  })

  it("recency with an appointment: fine now but stale by then is a warning with the date to refresh", () => {
    const appt = NOW + 60 * DAY
    const r = run({ periodEnd: "2026-11-25" }, { appointmentAt: appt }).recency
    expect(r.status).toBe("warn")
    expect(r.detail).toContain("Get an updated statement after 31 Dec 2026")
    expect(run({ periodEnd: "2026-11-25" }, { appointmentAt: NOW + 10 * DAY }).recency.status).toBe("pass")
    expect(run({ periodEnd: "2026-09-01" }, { appointmentAt: appt }).recency.status).toBe("fail")
  })

  it("holder: sponsor's name warns with the sponsor letter, a stranger's name fails", () => {
    const sponsor = run({ accountHolder: "Ama Owusu" }, { sponsored: true }).holder
    expect(sponsor.status).toBe("warn")
    expect(sponsor.fix?.href).toBe("/dashboard/draft")
    expect(run({ accountHolder: "Ama Owusu" }).holder.status).toBe("fail")
    expect(run({ accountHolder: null }).holder.status).toBe("unknown")
    expect(run({ accountHolder: "Ama Owusu" }, { applicantName: null }).holder.status).toBe("unknown")
  })

  it("stability: a low average fails; flagged deposits warn; low-severity flags don't count", () => {
    expect(run({}, { averageInRequired: 3_000 }).stability.status).toBe("fail")
    const warn = run({ flags: [{ kind: "large_deposit", severity: "high", detail: "GHS 90,000 on 20 Nov." }] }).stability
    expect(warn.status).toBe("warn")
    expect(warn.detail).toContain("GHS 90,000 on 20 Nov.")
    expect(run({ flags: [{ kind: "large_deposit", severity: "low", detail: "x" }] }).stability.status).toBe("pass")
  })

  it("readability: lists what couldn't be read", () => {
    const r = run({ accountHolder: null, closingBalance: null }).readability
    expect(r.status).toBe("warn")
    expect(r.detail).toContain("the closing balance, the account holder")
  })
})

describe("namesMatch", () => {
  it.each([
    ["KWAME A. MENSAH", "Kwame Mensah", true],
    ["Mensah Kwame Asante", "Kwame Mensah", true],
    ["Mr. Kofi Mensah", "Kofi Mensah", true],
    ["Adèle Kouassi", "Adele Kouassi", true],
    ["Kwame Mensah", "Kwame Boateng", false],
    ["Ama Owusu", "Kwame Mensah", false],
    ["", "Kwame Mensah", false],
  ])("%s vs %s → %s", (a, b, want) => {
    expect(namesMatch(a, b)).toBe(want)
  })
})

describe("combineChecks", () => {
  const together = {
    funds: { id: "funds" as const, status: "pass" as const, title: "Funds", detail: "Together they cover it." },
    stability: { id: "stability" as const, status: "warn" as const, title: "Steady", detail: "Explain a deposit." },
  }

  it("uses the combined funds and stability rows for a single statement", () => {
    const own = checkStatement(facts(), ctx({ closingInRequired: 1 }))
    const out = combineChecks([{ label: "Bank statement", checks: own }], together)
    expect(out.map((c) => c.id)).toEqual(["funds", "history", "recency", "holder", "stability", "readability"])
    expect(out[0]).toBe(together.funds)
    expect(out[4]).toBe(together.stability)
    expect(out[1]).toEqual(own.find((c) => c.id === "history"))
  })

  it("shows the worst statement per row and names the ones needing attention", () => {
    const a = checkStatement(facts(), ctx())
    const b = checkStatement(facts({ monthsCovered: 2, accountHolder: "Ama Owusu" }), ctx({ sponsored: true }))
    const out = Object.fromEntries(combineChecks([{ label: "Bank statement", checks: a }, { label: "Second bank statement", checks: b }], together).map((c) => [c.id, c]))
    expect(out.history.status).toBe("fail")
    expect(out.history.detail.startsWith("Second bank statement: Covers about 2 months")).toBe(true)
    expect(out.history.fix?.href).toBe("/dashboard/application")
    expect(out.holder.status).toBe("warn")
    expect(out.recency).toMatchObject({ status: "pass", detail: "All 2 statements pass." })
  })
})
