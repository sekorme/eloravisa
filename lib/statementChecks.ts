/**
 * Bank statement checks: pass, warning or fail per rule, with the fix.
 *
 * Gemini only extracts facts from the statement (action/finance.ts); this
 * module decides. Pure functions, no Firebase or network, so results are
 * consistent, explainable and tested (statementChecks.test.ts).
 */

export type CheckStatus = "pass" | "warn" | "fail" | "unknown"
export type CheckId = "funds" | "history" | "recency" | "holder" | "stability" | "readability"

export interface StatementCheck {
  id: CheckId
  status: CheckStatus
  title: string
  detail: string
  fix?: { label: string; href: string }
}

/** How much history and how recent, from the requirement or Elora's defaults. */
export interface StatementRules {
  months: number
  maxAgeDays: number
  /** "requirement": set on the country requirement; "default": typical guidance. */
  source: "requirement" | "default"
}

export const DEFAULT_STATEMENT_RULES = { months: 6, maxAgeDays: 30 } as const

export function statementRules(req: { statementMonths?: number | null; statementMaxAgeDays?: number | null } | null | undefined): StatementRules {
  const months = req?.statementMonths && req.statementMonths > 0 ? req.statementMonths : null
  const maxAgeDays = req?.statementMaxAgeDays && req.statementMaxAgeDays > 0 ? req.statementMaxAgeDays : null
  return {
    months: months ?? DEFAULT_STATEMENT_RULES.months,
    maxAgeDays: maxAgeDays ?? DEFAULT_STATEMENT_RULES.maxAgeDays,
    source: months !== null || maxAgeDays !== null ? "requirement" : "default",
  }
}

export interface StatementFacts {
  currency: string
  periodStart: string | null
  periodEnd: string | null
  monthsCovered: number
  closingBalance: number | null
  averageBalance: number | null
  accountHolder: string | null
  flags: { kind: string; severity: "high" | "medium" | "low"; detail: string }[]
}

export interface CheckContext {
  /** What the trip needs, or null when no official figure exists. */
  required: { amount: number; currency: string } | null
  /** Balances converted to required.currency; null when no rate was available. */
  closingInRequired: number | null
  averageInRequired: number | null
  rules: StatementRules
  applicantName: string | null
  /** Someone else pays (onboarding sponsor or the funds check's "who's paying"). */
  sponsored: boolean
  appointmentAt: number | null
  now: number
}

const DAY = 86_400_000
/** Within this fraction of the requirement is a warning, not a fail. */
const FUNDS_TOLERANCE = 0.1
/** Average below this fraction of the requirement suggests recently parked money. */
const LOW_AVERAGE = 0.5

const money = (amount: number, currency: string) => `${currency} ${Math.round(amount).toLocaleString("en-US")}`
const fmt = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
const toMs = (ymd: string | null) => (ymd && /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? Date.parse(`${ymd}T00:00:00Z`) : NaN)
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

/** Lower-case name words without accents, titles or initials. */
function nameTokens(name: string): string[] {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z\s'-]/g, " ")
    .split(/[\s'-]+/)
    .filter((t) => t.length > 1 && !["mr", "mrs", "ms", "miss", "dr", "prof", "rev", "and", "or"].includes(t))
}

/**
 * Same person, allowing for order, middle names and titles: every word of the
 * shorter name appears in the longer one, and at least two words match unless
 * one side has a single word.
 */
export function namesMatch(a: string, b: string): boolean {
  const x = nameTokens(a)
  const y = nameTokens(b)
  if (!x.length || !y.length) return false
  const [short, long] = x.length <= y.length ? [x, y] : [y, x]
  const longSet = new Set(long)
  const shared = short.filter((t) => longSet.has(t)).length
  return shared === short.length && (shared >= 2 || short.length === 1)
}

function fundsCheck(f: StatementFacts, c: CheckContext): StatementCheck {
  const title = "Enough money for the trip"
  if (!c.required) return { id: "funds", status: "unknown", title, detail: "There's no official funds figure for your destination yet, so we can't compare." }
  if (f.closingBalance === null) return { id: "funds", status: "unknown", title, detail: "We couldn't find a closing balance on the statement." }
  if (c.closingInRequired === null) {
    return { id: "funds", status: "unknown", title, detail: `We couldn't convert ${f.currency} to ${c.required.currency} right now. Compare ${money(f.closingBalance, f.currency)} with ${money(c.required.amount, c.required.currency)} yourself.` }
  }
  const need = money(c.required.amount, c.required.currency)
  const have = money(c.closingInRequired, c.required.currency)
  if (c.closingInRequired >= c.required.amount) return { id: "funds", status: "pass", title, detail: `Closing balance of about ${have} covers the ${need} needed.` }
  const gap = c.required.amount - c.closingInRequired
  const fix = { label: "Plan how to close the gap", href: "/dashboard/statement-builder" }
  if (gap <= c.required.amount * FUNDS_TOLERANCE) {
    return { id: "funds", status: "warn", title, detail: `About ${have}, just under the ${need} needed (${money(gap, c.required.currency)} short). Top up or add a sponsor's statement.`, fix }
  }
  return { id: "funds", status: "fail", title, detail: `About ${have} against ${need} needed: ${money(gap, c.required.currency)} short.`, fix }
}

function historyCheck(f: StatementFacts, c: CheckContext): StatementCheck {
  const title = `${plural(c.rules.months, "month")} of history`
  if (!f.periodStart || !f.periodEnd) return { id: "history", status: "unknown", title, detail: "We couldn't read the statement's start and end dates." }
  const fix = { label: `Get a ${c.rules.months}-month statement from your bank`, href: "/dashboard/application" }
  if (f.monthsCovered >= c.rules.months) return { id: "history", status: "pass", title, detail: `Covers about ${plural(f.monthsCovered, "month")}.` }
  if (f.monthsCovered >= c.rules.months - 1) {
    return { id: "history", status: "warn", title, detail: `Covers about ${plural(f.monthsCovered, "month")}; ${c.rules.months} are expected. Ask your bank for a statement starting a month earlier.`, fix }
  }
  return { id: "history", status: "fail", title, detail: `Covers about ${plural(f.monthsCovered, "month")}; ${c.rules.months} are expected.`, fix }
}

function recencyCheck(f: StatementFacts, c: CheckContext): StatementCheck {
  const title = `Recent: under ${c.rules.maxAgeDays} days old`
  const end = toMs(f.periodEnd)
  if (!Number.isFinite(end)) return { id: "recency", status: "unknown", title, detail: "We couldn't read the statement's end date." }
  const goodUntil = end + c.rules.maxAgeDays * DAY
  const fix = { label: "Upload a fresh statement", href: "/dashboard/application" }
  const ageToday = Math.max(0, Math.floor((c.now - end) / DAY))
  if (c.appointmentAt && c.appointmentAt > c.now) {
    if (goodUntil >= c.appointmentAt) return { id: "recency", status: "pass", title, detail: `Ends ${fmt(end)}, recent enough for your appointment on ${fmt(c.appointmentAt)}.` }
    if (goodUntil >= c.now) {
      return {
        id: "recency",
        status: "warn",
        title,
        detail: `Fine today, but too old by your appointment on ${fmt(c.appointmentAt)}. Get an updated statement after ${fmt(c.appointmentAt - c.rules.maxAgeDays * DAY)}.`,
      }
    }
    return { id: "recency", status: "fail", title, detail: `Ends ${fmt(end)}, ${plural(ageToday, "day")} ago. Get an updated statement after ${fmt(Math.max(c.now, c.appointmentAt - c.rules.maxAgeDays * DAY))}.`, fix }
  }
  if (goodUntil >= c.now) return { id: "recency", status: "pass", title, detail: `Ends ${fmt(end)}, ${plural(ageToday, "day")} ago.` }
  return { id: "recency", status: "fail", title, detail: `Ends ${fmt(end)}, ${plural(ageToday, "day")} ago. Get an updated one shortly before you submit.`, fix }
}

function holderCheck(f: StatementFacts, c: CheckContext): StatementCheck {
  const title = "Account holder"
  if (!f.accountHolder) return { id: "holder", status: "unknown", title, detail: "We couldn't find the account holder's name on the statement." }
  if (c.applicantName && namesMatch(f.accountHolder, c.applicantName)) return { id: "holder", status: "pass", title, detail: `In your name (${f.accountHolder}).` }
  const sponsorFix = { label: "Draft a sponsor letter", href: "/dashboard/draft" }
  if (c.sponsored) {
    return { id: "holder", status: "warn", title, detail: `In the name of ${f.accountHolder}, your sponsor. Include their signed letter of support, a copy of their ID and proof of your relationship.`, fix: sponsorFix }
  }
  if (!c.applicantName) return { id: "holder", status: "unknown", title, detail: `In the name of ${f.accountHolder}. Add your full name to your profile so we can compare.` }
  return {
    id: "holder",
    status: "fail",
    title,
    detail: `In the name of ${f.accountHolder}, not ${c.applicantName}. If someone else is paying, set "Who's paying" to a sponsor and add their letter; otherwise upload your own statement.`,
    fix: sponsorFix,
  }
}

function stabilityCheck(f: StatementFacts, c: CheckContext): StatementCheck {
  const title = "Steady balance and income"
  if (c.required && c.averageInRequired !== null && c.averageInRequired < c.required.amount * LOW_AVERAGE) {
    return {
      id: "stability",
      status: "fail",
      title,
      detail: `The average balance (about ${money(c.averageInRequired, c.required.currency)}) is well below what's needed, which suggests the money arrived recently. Officers often refuse for this.`,
      fix: { label: "Plan a steadier statement", href: "/dashboard/statement-builder" },
    }
  }
  const concerns = f.flags.filter((x) => ["large_deposit", "irregular_income", "low_balance"].includes(x.kind) && x.severity !== "low")
  if (concerns.length) {
    return { id: "stability", status: "warn", title, detail: `Be ready to explain: ${concerns.map((x) => x.detail).join(" ")}`.slice(0, 600) }
  }
  return { id: "stability", status: "pass", title, detail: "No sudden deposits or gaps in income found." }
}

function readabilityCheck(f: StatementFacts): StatementCheck {
  const title = "Readable statement"
  const missing = [
    !f.periodStart || !f.periodEnd ? "the dates" : null,
    f.closingBalance === null ? "the closing balance" : null,
    !f.accountHolder ? "the account holder" : null,
  ].filter(Boolean)
  if (!missing.length) return { id: "readability", status: "pass", title, detail: "Dates, balances and the account holder are all clear." }
  return {
    id: "readability",
    status: "warn",
    title,
    detail: `We couldn't read ${missing.join(", ")}. If an officer can't either, it may count against you. Upload the bank's original PDF or a clearer scan.`,
    fix: { label: "Upload a clearer copy", href: "/dashboard/application" },
  }
}

/** All checks, in the order shown. */
export function checkStatement(f: StatementFacts, c: CheckContext): StatementCheck[] {
  return [fundsCheck(f, c), historyCheck(f, c), recencyCheck(f, c), holderCheck(f, c), stabilityCheck(f, c), readabilityCheck(f)]
}

/** One statement's checks, labelled for display ("Second bank statement"). */
export interface CheckedStatement {
  label: string
  checks: StatementCheck[]
}

const SEVERITY: CheckStatus[] = ["fail", "warn", "unknown", "pass"]

/**
 * One checklist for several statements. Funds and stability come from the
 * statements together (balances summed after conversion); history, recency,
 * holder and readability are per statement, so each row shows the worst one
 * and names the statements that need attention.
 */
export function combineChecks(statements: CheckedStatement[], together: { funds: StatementCheck; stability: StatementCheck }): StatementCheck[] {
  const order: CheckId[] = ["funds", "history", "recency", "holder", "stability", "readability"]
  if (statements.length === 1) {
    const own = new Map(statements[0].checks.map((c) => [c.id, c]))
    return order.map((id) => (id === "funds" || id === "stability" ? together[id] : own.get(id)!))
  }
  return order.map((id) => {
    if (id === "funds" || id === "stability") return together[id]
    const rows = statements.map((s) => ({ label: s.label, check: s.checks.find((c) => c.id === id)! }))
    const worst = rows.reduce((a, b) => (SEVERITY.indexOf(b.check.status) < SEVERITY.indexOf(a.check.status) ? b : a))
    const needing = rows.filter((r) => r.check.status !== "pass")
    return {
      id,
      status: worst.check.status,
      title: worst.check.title,
      detail: needing.length
        ? needing.map((r) => `${r.label}: ${r.check.detail}`).join(" ")
        : `All ${statements.length} statements pass.`,
      ...(worst.check.fix ? { fix: worst.check.fix } : {}),
    }
  })
}
