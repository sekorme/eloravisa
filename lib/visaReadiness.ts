/**
 * Visa readiness: one score per user, what to fix next, and whether each
 * document is still valid on the day of the embassy appointment.
 *
 * Pure functions, no Firebase: the dashboard computes this in the browser,
 * the reminder cron on the server, and the admin app on its server. The
 * user app (eloravisa) and the admin app (eloraadmin) keep byte-identical
 * copies of this file so admins see the same numbers as users; the admin
 * app's CI fails when its copy differs from the user app's main branch.
 * Change the user app first, then copy the file across.
 */

/**
 * Bump when the formula changes. Stored with every visa outcome so scores
 * from different formulas are never compared as if on one scale.
 *   1: documents 35%, reviews 35%, interview 30%
 *   2: documents, reviews, finances and interview 25% each, refusal penalty
 *   3: finances from the statement checks (pass/warning/fail) when present
 */
export const READINESS_VERSION = 3

export interface RequiredDocument {
  key: string
  title: string
}

/** The parts of a reviews/{docKey} doc this needs (written by the AI review). */
export interface ReviewFacts {
  id: string
  score?: number
  improvement_suggestions?: string[]
  /** YYYY-MM-DD, extracted by the AI review when the document shows one. */
  issueDate?: string | null
  expiryDate?: string | null
}

/** The funds check (users/{uid}.financialAnalysis), as far as the score needs it. */
export interface FinanceFacts {
  coverage: "covered" | "short" | "unknown"
  required: { amount: number; currency: string } | null
  shortfall: number | null
  currency: string
  flags: { kind: string; severity: "high" | "medium" | "low"; detail: string }[]
  sponsored: boolean
  analysedAt: number
  /** Newest upload among the statements on file; after analysedAt means the check is out of date. */
  statementUploadedAt: number | null
  /** Per-rule results (lib/statementChecks.ts); absent on funds checks run before they existed. */
  checks?: { id: string; status: "pass" | "warn" | "fail" | "unknown"; title: string; detail: string; fix?: { label: string; href: string } }[]
}

/** Visa history from onboarding and the refusal recovery plan. */
export interface HistoryFacts {
  refused: boolean
  overstayed: boolean
  /** Refusal letter analysed (users/{uid}.refusalRecovery). */
  recoveryStarted: boolean
  recoveryStepsDone: number
  recoverySteps: number
}

export interface ReadinessInput {
  requiredDocuments: RequiredDocument[]
  uploadedKeys: string[]
  reviews: ReviewFacts[]
  /** overallScore of scored mock interviews, newest first. */
  interviewScores: number[]
  /** Embassy appointment, ms since epoch. */
  appointmentAt: number | null
  now: number
  /** null: no funds check yet. */
  finances?: FinanceFacts | null
  history?: HistoryFacts
}

export type ValidityStatus = "expired" | "expires_before_appointment" | "short_validity" | "expiring_soon" | "ok"

export interface DocumentValidity {
  key: string
  title: string
  validUntil: string // YYYY-MM-DD
  status: ValidityStatus
  message: string
}

export interface NextStep {
  id: string
  label: string
  detail: string
  /** Rough points the score would gain; orders steps within a stage. */
  impact: number
  href: string
}

/** Points taken off the weighted total, each shown to the user. */
export interface Adjustment {
  id: string
  label: string
  points: number
}

export interface ReadinessResult {
  version: number
  score: number
  parts: { documents: number; review: number; finances: number; interview: number }
  adjustments: Adjustment[]
  nextSteps: NextStep[]
  validity: DocumentValidity[]
  uploadedRequired: number
  reviewedRequired: number
  missing: RequiredDocument[]
}

const DAY = 24 * 60 * 60 * 1000

/**
 * The order an applicant should work in. Steps sort by stage first, so a new
 * user is told to upload documents before a mock interview (which uses their
 * reviewed documents), even though one interview adds more points than one
 * upload. Unknown ids sort last.
 */
const STAGES = ["renew", "upload", "review", "improve", "funds", "refusal", "check", "interview", "add"]
const stageOf = (id: string) => {
  const i = STAGES.indexOf(id.split("-")[0])
  return i === -1 ? STAGES.length : i
}
const WEIGHTS = { documents: 0.25, review: 0.25, finances: 0.25, interview: 0.25 }
const GOOD_SCORE = 70
/** Points off the total per document that won't be valid in time. */
const VALIDITY_PENALTY = 10
/** Points off for a past refusal: none analysed yet, or the plan unfinished. */
const REFUSAL_PENALTY = { notStarted: 10, unfinished: 5 }
/** Points off the finances part per unexplained warning on the statement. */
const FLAG_PENALTY = { high: 15, medium: 5, low: 0 }
/** The finances part can't go above this while the funds check is out of date. */
const STALE_FINANCES_CAP = 40
/** Coverage unknown (e.g. no exchange rate): partial credit for having checked. */
const UNKNOWN_COVERAGE_SCORE = 60
/** Statement check results as points; unknown rows don't count either way. */
const CHECK_POINTS = { pass: 100, warn: 60, fail: 0 } as const

/**
 * How long a document stays acceptable, by key. Embassies differ; these are
 * the common rules, and the messages tell users to check theirs.
 */
const VALIDITY_RULES: Record<string, { freshForDays?: number; validBeyondDays?: number }> = {
  // Most embassies want 6 months of validity left on the travel date.
  passport: { validBeyondDays: 182 },
  // Statements are usually expected to be under 3 months old.
  financialStatement: { freshForDays: 90 },
  // Police certificates are usually accepted for about 6 months.
  policeCertificate: { freshForDays: 182 },
}

const toMs = (ymd: string | null | undefined) => {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null
  const t = Date.parse(`${ymd}T00:00:00Z`)
  return Number.isFinite(t) ? t : null
}
const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const fmt = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })

/** When a document stops being acceptable, or null if unknown. */
function validUntilMs(key: string, review: ReviewFacts): number | null {
  const rule = VALIDITY_RULES[key] ?? {}
  const expiry = toMs(review.expiryDate)
  const issued = toMs(review.issueDate)
  const fromFreshness = issued !== null && rule.freshForDays ? issued + rule.freshForDays * DAY : null
  if (expiry !== null && fromFreshness !== null) return Math.min(expiry, fromFreshness)
  return expiry ?? fromFreshness
}

export function documentValidity(input: Pick<ReadinessInput, "requiredDocuments" | "reviews" | "appointmentAt" | "now">): DocumentValidity[] {
  const titles = new Map(input.requiredDocuments.map((d) => [d.key, d.title]))
  const deadline = input.appointmentAt ?? input.now
  const out: DocumentValidity[] = []
  for (const review of input.reviews) {
    const until = validUntilMs(review.id, review)
    if (until === null) continue
    const title = titles.get(review.id) ?? review.id
    const beyond = (VALIDITY_RULES[review.id]?.validBeyondDays ?? 0) * DAY
    let status: ValidityStatus = "ok"
    let message = `Valid until ${fmt(until)}.`
    if (until < input.now) {
      status = "expired"
      message = `Expired on ${fmt(until)}. Get a new one before you apply.`
    } else if (input.appointmentAt && until < input.appointmentAt) {
      status = "expires_before_appointment"
      message = `Runs out on ${fmt(until)}, before your appointment. Renew it first.`
    } else if (beyond && until < deadline + beyond) {
      status = "short_validity"
      message = `Valid until ${fmt(until)}. Many embassies need 6 months left after you travel; check yours and renew if needed.`
    } else if (until < input.now + 30 * DAY) {
      status = "expiring_soon"
      message = `Runs out on ${fmt(until)}, within 30 days.`
    }
    out.push({ key: review.id, title, validUntil: ymd(until), status, message })
  }
  const order: ValidityStatus[] = ["expired", "expires_before_appointment", "short_validity", "expiring_soon", "ok"]
  return out.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || a.validUntil.localeCompare(b.validUntil))
}

const money = (amount: number, currency: string) => `${currency} ${Math.round(amount).toLocaleString("en-US")}`

/** True when the statement's account holder can be someone else (a sponsor). */
const isNameFlagExplained = (flag: { kind: string }, f: FinanceFacts) => flag.kind === "name_mismatch" && f.sponsored

/** 0-100 for the finances part, from the latest funds check. */
export function financeScore(f: FinanceFacts | null | undefined): number {
  if (!f) return 0
  if (f.checks?.length) {
    const known = f.checks.filter((c) => c.status !== "unknown") as { status: keyof typeof CHECK_POINTS }[]
    const score = known.length ? Math.round(known.reduce((s, c) => s + CHECK_POINTS[c.status], 0) / known.length) : UNKNOWN_COVERAGE_SCORE
    return isStale(f) ? Math.min(score, STALE_FINANCES_CAP) : score
  }
  let base: number
  if (f.coverage === "covered") base = 100
  else if (f.coverage === "short" && f.required && f.required.amount > 0 && typeof f.shortfall === "number") {
    // Partial credit for how much of the requirement is there, never full marks.
    base = Math.min(95, Math.max(0, Math.round(100 * (1 - f.shortfall / f.required.amount))))
  } else if (f.coverage === "short") base = 30
  else base = UNKNOWN_COVERAGE_SCORE
  const penalty = f.flags.reduce((sum, flag) => sum + (isNameFlagExplained(flag, f) ? 0 : FLAG_PENALTY[flag.severity] ?? 0), 0)
  const score = Math.max(0, Math.min(100, base - penalty))
  return isStale(f) ? Math.min(score, STALE_FINANCES_CAP) : score
}

const isStale = (f: FinanceFacts) => f.statementUploadedAt !== null && f.statementUploadedAt > f.analysedAt

export function computeReadiness(input: ReadinessInput): ReadinessResult {
  const required = input.requiredDocuments
  const uploaded = new Set(input.uploadedKeys)
  const reviews = new Map(input.reviews.map((r) => [r.id, r]))
  const missing = required.filter((d) => !uploaded.has(d.key))
  const present = required.filter((d) => uploaded.has(d.key))
  const reviewed = present.filter((d) => typeof reviews.get(d.key)?.score === "number")
  const finances = input.finances ?? null
  const history = input.history

  const documents = required.length ? (present.length / required.length) * 100 : 0
  // Unreviewed uploads count as 0 so reviewing them raises the score.
  const review = present.length
    ? present.reduce((s, d) => s + (reviews.get(d.key)?.score ?? 0), 0) / present.length
    : 0
  const funds = financeScore(finances)
  const recent = input.interviewScores.slice(0, 3)
  const interview = recent.length ? recent.reduce((s, x) => s + x, 0) / recent.length : 0

  const validity = documentValidity(input)
  const invalid = validity.filter((v) => v.status === "expired" || v.status === "expires_before_appointment")

  const adjustments: Adjustment[] = invalid.map((v) => ({ id: `invalid-${v.key}`, label: `${v.title} won't be valid in time`, points: -VALIDITY_PENALTY }))
  if (history?.refused) {
    const finished = history.recoveryStarted && history.recoveryStepsDone >= history.recoverySteps
    if (!history.recoveryStarted) adjustments.push({ id: "refusal", label: "Past refusal not looked at yet", points: -REFUSAL_PENALTY.notStarted })
    else if (!finished) adjustments.push({ id: "refusal", label: "Refusal recovery plan unfinished", points: -REFUSAL_PENALTY.unfinished })
  }

  const raw = documents * WEIGHTS.documents + review * WEIGHTS.review + funds * WEIGHTS.finances + interview * WEIGHTS.interview
  const score = Math.max(0, Math.min(100, Math.round(raw + adjustments.reduce((s, a) => s + a.points, 0))))

  const steps: NextStep[] = []
  for (const v of invalid) {
    steps.push({ id: `renew-${v.key}`, label: `Renew your ${v.title}`, detail: v.message, impact: VALIDITY_PENALTY + 5, href: "/dashboard/application" })
  }
  const perDoc = required.length ? (100 / required.length) * WEIGHTS.documents : 0
  for (const d of missing) {
    steps.push({ id: `upload-${d.key}`, label: `Upload your ${d.title}`, detail: "It's on your required list and not uploaded yet.", impact: perDoc, href: "/dashboard/application" })
  }
  const perReview = present.length ? (WEIGHTS.review * 100) / present.length : 0
  for (const d of present) {
    const r = reviews.get(d.key)
    if (typeof r?.score !== "number") {
      steps.push({ id: `review-${d.key}`, label: `Run an AI review on your ${d.title}`, detail: "Catch problems before the visa officer does.", impact: perReview, href: "/dashboard/application" })
    } else if (r.score < GOOD_SCORE) {
      steps.push({
        id: `improve-${d.key}`,
        label: `Improve your ${d.title} (scored ${r.score})`,
        detail: r.improvement_suggestions?.[0] ?? "See the review for what to fix, then upload a new version.",
        impact: (perReview * (GOOD_SCORE - r.score)) / 100,
        href: "/dashboard/application",
      })
    }
  }

  const fundsGain = (to: number) => Math.max(0, (to - funds) * WEIGHTS.finances)
  if (!finances) {
    const hasStatement = uploaded.has("financialStatement")
    steps.push({
      id: "funds-check",
      label: "Run a funds check on your bank statement",
      detail: hasStatement
        ? "See whether your balance covers what the embassy asks for, and what an officer would question."
        : "Upload your bank statement, then check it against what the embassy asks for.",
      impact: fundsGain(100),
      href: hasStatement ? "/dashboard/finances" : "/dashboard/application",
    })
  } else {
    if (isStale(finances)) {
      steps.push({ id: "funds-recheck", label: "Re-run your funds check", detail: "You uploaded a new statement after your last check.", impact: fundsGain(100), href: "/dashboard/finances" })
    }
    if (finances.checks?.length) {
      const known = finances.checks.filter((c) => c.status !== "unknown").length || 1
      for (const c of finances.checks) {
        if (c.status !== "fail" && c.status !== "warn") continue
        if (c.id === "funds" && finances.coverage === "short") continue // funds-short below names the gap
        const label =
          c.fix?.label ??
          (c.id === "recency" ? "Get an updated statement before your appointment"
            : c.id === "stability" ? "Be ready to explain your statement"
            : c.title)
        steps.push({
          id: `funds-${c.id}`,
          label,
          detail: c.detail,
          impact: ((CHECK_POINTS.pass - CHECK_POINTS[c.status]) / known) * WEIGHTS.finances,
          href: c.fix?.href ?? "/dashboard/finances",
        })
      }
    }
    if (finances.coverage === "short") {
      const gap = finances.shortfall && finances.shortfall > 0 ? money(finances.shortfall, finances.required?.currency ?? finances.currency) : null
      steps.push({
        id: "funds-short",
        label: gap ? `Your statement is ${gap} short` : "Your statement doesn't cover the required funds",
        detail: "Plan how to close the gap, or add a sponsor's statement, with the statement builder.",
        impact: fundsGain(100),
        href: "/dashboard/statement-builder",
      })
    } else if (finances.coverage === "unknown" && !finances.checks?.length) {
      steps.push({
        id: "check-funds-currency",
        label: "Check your balance against the requirement",
        detail: "We couldn't convert your statement's currency, so compare the closing balance with the requirement yourself.",
        impact: 3,
        href: "/dashboard/finances",
      })
    }
    if (!finances.checks?.length && finances.flags.some((f) => isNameFlagExplained(f, finances))) {
      steps.push({
        id: "funds-sponsor",
        label: "Add a sponsor letter",
        detail: "The statement isn't in your name, so include a signed letter from your sponsor and a copy of their ID.",
        impact: 4,
        href: "/dashboard/draft",
      })
    }
    for (const flag of finances.checks?.length ? [] : finances.flags.filter((f) => f.severity === "high" && !isNameFlagExplained(f, finances))) {
      steps.push({
        id: `check-flag-${flag.kind}`,
        label: flag.kind === "large_deposit" ? "Be ready to explain a large deposit" : "Be ready to explain your statement",
        detail: flag.detail,
        impact: FLAG_PENALTY.high * WEIGHTS.finances,
        href: "/dashboard/finances",
      })
    }
  }

  if (history?.refused) {
    if (!history.recoveryStarted) {
      steps.push({ id: "refusal-start", label: "Find out why you were refused", detail: "Upload your refusal letter and get a plan to fix each reason before you reapply.", impact: REFUSAL_PENALTY.notStarted, href: "/dashboard/refusal" })
    } else if (history.recoveryStepsDone < history.recoverySteps) {
      steps.push({
        id: "refusal-finish",
        label: `Finish your refusal recovery plan (${history.recoveryStepsDone} of ${history.recoverySteps} done)`,
        detail: "Officers look for what changed since the last refusal.",
        impact: REFUSAL_PENALTY.unfinished,
        href: "/dashboard/refusal",
      })
    }
  }
  if (history?.overstayed) {
    steps.push({ id: "check-overstay", label: "Prepare to explain your past overstay", detail: "Declare it honestly and be ready to say why it happened and why it won't again.", impact: 3, href: "/dashboard/draft" })
  }

  if (!recent.length) {
    steps.push({ id: "interview-first", label: "Take a mock interview", detail: "Practise the questions you're likely to be asked.", impact: WEIGHTS.interview * 60, href: "/dashboard/ai-mock-interview" })
  } else if (interview < GOOD_SCORE) {
    steps.push({ id: "interview-again", label: `Practise your interview again (averaging ${Math.round(interview)})`, detail: "Aim for 70 or more across your last three sessions.", impact: (WEIGHTS.interview * (GOOD_SCORE - interview)), href: "/dashboard/ai-mock-interview" })
  }
  for (const v of validity.filter((x) => x.status === "short_validity" || x.status === "expiring_soon")) {
    steps.push({ id: `check-${v.key}`, label: `Check your ${v.title}'s validity`, detail: v.message, impact: 3, href: "/dashboard/application" })
  }
  if (!input.appointmentAt) {
    steps.push({ id: "add-appointment", label: "Add your embassy appointment", detail: "Get reminders and a countdown, and we'll check your documents are valid on the day.", impact: 2, href: "/dashboard/appointment" })
  }

  return {
    version: READINESS_VERSION,
    score,
    parts: { documents: Math.round(documents), review: Math.round(review), finances: Math.round(funds), interview: Math.round(interview) },
    adjustments,
    nextSteps: steps.sort((a, b) => stageOf(a.id) - stageOf(b.id) || b.impact - a.impact),
    validity,
    uploadedRequired: present.length,
    reviewedRequired: reviewed.length,
    missing,
  }
}

/**
 * Finance and history facts from a user doc, or from a family member's
 * stash (lib/family.ts APPLICANT_FIELDS), which has the same fields.
 * Tolerates missing and malformed fields: old docs predate some of them.
 */
export function profileFacts(profile: Record<string, unknown> | null | undefined): { finances: FinanceFacts | null; history: HistoryFacts } {
  const p = (profile ?? {}) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  const onboarding = p.onboarding ?? {}
  const fa = p.financialAnalysis
  const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null)
  // Newest upload among the statements the funds check reads (utils/documentConfig.ts STATEMENT_KEYS).
  const uploads = ["financialStatement", "financialStatement2", "financialStatement3"]
    .map((k) => Date.parse(String(p.documents?.[k]?.uploadedAt ?? "")))
    .filter(Number.isFinite)
  const uploadedAt = uploads.length ? Math.max(...uploads) : Number.NaN

  let finances: FinanceFacts | null = null
  if (fa && typeof fa === "object" && num(fa.analysedAt) !== null) {
    const coverage = fa.coverage === "covered" || fa.coverage === "short" ? fa.coverage : "unknown"
    const req = fa.required && num(fa.required.amount) !== null ? { amount: fa.required.amount as number, currency: String(fa.required.currency ?? "") } : null
    finances = {
      coverage,
      required: req,
      shortfall: num(fa.shortfall),
      currency: String(fa.currency ?? ""),
      flags: (Array.isArray(fa.flags) ? fa.flags : [])
        .filter((f: any) => f && (f.severity === "high" || f.severity === "medium" || f.severity === "low")) // eslint-disable-line @typescript-eslint/no-explicit-any
        .map((f: any) => ({ kind: String(f.kind ?? "other"), severity: f.severity, detail: String(f.detail ?? "") })), // eslint-disable-line @typescript-eslint/no-explicit-any
      // The funds check asks who pays; onboarding asks too. Either naming a sponsor counts.
      sponsored: Boolean((fa.input?.fundedBy && fa.input.fundedBy !== "self") || (typeof onboarding.sponsor === "string" && onboarding.sponsor !== "" && onboarding.sponsor !== "Self")),
      analysedAt: fa.analysedAt,
      statementUploadedAt: Number.isFinite(uploadedAt) ? uploadedAt : null,
      ...(Array.isArray(fa.checks)
        ? {
            checks: fa.checks
              .filter((c: any) => c && typeof c.id === "string" && ["pass", "warn", "fail", "unknown"].includes(c.status)) // eslint-disable-line @typescript-eslint/no-explicit-any
              .map((c: any) => ({ // eslint-disable-line @typescript-eslint/no-explicit-any
                id: c.id,
                status: c.status,
                title: String(c.title ?? ""),
                detail: String(c.detail ?? ""),
                ...(c.fix && typeof c.fix.href === "string" && c.fix.href.startsWith("/") ? { fix: { label: String(c.fix.label ?? ""), href: c.fix.href } } : {}),
              })),
          }
        : {}),
    }
  }

  const rr = p.refusalRecovery
  const plan = Array.isArray(rr?.analysis?.plan) ? rr.analysis.plan.length : 0
  const done = rr?.done && typeof rr.done === "object" ? Object.values(rr.done).filter((v) => v === true).length : 0
  const history: HistoryFacts = {
    refused: onboarding.refused === "yes" || onboarding.appStatus === "Previously refused" || !!rr,
    overstayed: onboarding.overstayed === "yes",
    recoveryStarted: !!rr?.analysis,
    recoveryStepsDone: Math.min(done, plan),
    recoverySteps: plan,
  }
  return { finances, history }
}

/** Interview scores newest first, from interview_sessions docs. */
export function interviewScoresFrom(sessions: { date?: unknown; feedback?: { overallScore?: number } }[]): number[] {
  return sessions
    .filter((s) => typeof s.feedback?.overallScore === "number")
    .sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")))
    .map((s) => s.feedback!.overallScore!)
}

/** Things to bring on the day: the fixed basics plus the user's documents. */
export function appointmentChecklist(requiredDocuments: RequiredDocument[]): { key: string; label: string }[] {
  return [
    { key: "passport-original", label: "Your original passport, plus any old passports with previous visas" },
    { key: "confirmation", label: "Printed appointment confirmation" },
    { key: "application-form", label: "Visa application form confirmation page, printed" },
    { key: "photos", label: "Passport photos that meet the embassy's size rules" },
    { key: "fee-receipt", label: "Visa fee payment receipt" },
    ...requiredDocuments
      .filter((d) => d.key !== "passport")
      .map((d) => ({ key: `doc-${d.key}`, label: `${d.title}: original and a photocopy` })),
    { key: "arrive-early", label: "Plan to arrive 30 minutes early; most embassies don't allow phones or bags inside" },
  ]
}
