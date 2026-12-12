# Plan: Readiness score v2 and bank-statement review v2

Status: draft for review, 2026-12-12. Nothing here is built yet.

## Where we start

Both features already exist. This plan extends them; it does not rebuild them.

**Readiness score** (`lib/visaReadiness.ts`, pure functions, used by the dashboard
`ReadinessPanel`, the appointment reminder cron and `recordOutcome`):

- score = documents uploaded × 0.35 + AI review scores × 0.35 + last three interview scores × 0.3
- minus 10 points for each document that is expired or expires before the appointment
- ranked next steps (upload, review, improve, practise, renew, add appointment)

What it ignores: the funds check (`users/{uid}.financialAnalysis`), refusal history
(`onboarding.refused`, `refusalRecovery`), and the onboarding answers on funds and sponsor.
So a user with every document uploaded and a statement far short of the required funds
can still score well.

eloraadmin keeps a copy of this file that must stay identical. Only the header comment
differs today, but nothing enforces it.

**Bank-statement review** (`action/finance.ts` → `analyzeFinances`, page
`/dashboard/finances`):

- reads the uploaded `documents.financialStatement`, sends it to Gemini (`gemini-3.8-flash`,
  JSON schema output), charges 10 tokens and refunds on failure
- extracts period, balances, income and account holder, and flags large deposits, low
  balance, irregular income, short history and name mismatch
- compares the closing balance with `requiredFunds()` from the published country requirement
- saves the result to `users/{uid}.financialAnalysis`

Gaps:

- Coverage only converts between GHS and USD. Any other pair comes back as "unknown".
- Requirements have no "months of statements" or "statement age" field, so neither is checked.
- The name check doesn't know about sponsors. A parent-sponsored student gets a
  "name mismatch" flag instead of "add a sponsor letter".
- Nothing marks the analysis as out of date when the user uploads a new statement.
- The result never reaches the readiness score.

## Goals

1. One score that reflects the things that actually get visas refused: documents, money,
   interview and history. Each part shows its own number and the steps that raise it.
2. A statement check that gives a clear pass, warning or fail per rule, with the fix for each.
   It feeds the score.
3. Admins see the same numbers as users.

## Design

### 1. Readiness score v2

Keep `computeReadiness` pure and add two inputs:

```ts
finances?: { coverage: "covered" | "short" | "unknown"; checks: StatementCheck[]; stale: boolean } | null
history?: { refused: boolean; refusalAddressed: boolean; overstayed: boolean }
```

New weights (proposal, see open question 2):

| Part | Weight | Score source |
|---|---|---|
| Documents uploaded | 0.25 | unchanged |
| Document reviews | 0.25 | unchanged |
| Finances | 0.25 | statement checks: pass 100, warning 60, fail 0, averaged. No analysis yet = 0. |
| Interview | 0.25 | unchanged |

Then these adjustments, each shown as a line in the panel so the score is explainable:

- −10 for each expired document (unchanged)
- −10 if the user was refused before and hasn't completed refusal recovery
- −15 if they overstayed and the refusal plan doesn't address it
- the finances part is capped at 40 while the analysis is stale (a new statement was
  uploaded after `analysedAt`)

New next steps:

- "Run a funds check"
- "Your statement is £X short", linking to the statement builder
- "Add a sponsor letter"
- "Upload a newer statement (yours ends 3 Aug)"
- "Finish your refusal recovery plan"

**Version stamp.** Add `READINESS_VERSION = 2` and store it next to `readinessScore`
in `visa_outcomes`. Then old and new outcome data are never compared as if they were the same
scale. This matters for learning from outcomes later.

**One source for both apps.** Copy the file byte-for-byte to eloraadmin and add a CI step in
both repos. The step fails if the file's hash differs from a hash committed in the other
repo. The alternative, a shared npm package, is heavier than one file needs.

**Family.** `lib/family.ts` `APPLICANT_FIELDS` already includes `financialAnalysis` and
`refusalRecovery`, so member switching keeps working. Any new top-level field must be
added there.

### 2. Bank-statement review v2

**Requirement data.** Add two optional fields to `CountryRequirement` and the eloraadmin
editor:

- `statementMonths` (for example 6): months of history the embassy expects
- `statementMaxAgeDays` (for example 30): how recent the last entry must be at submission

When a requirement leaves them blank, use Elora defaults (6 and 30). The UI labels these as
"typical guidance", not official.

**Deterministic checks.** Move the rule logic out of the AI and into a pure, tested module,
`lib/statementChecks.ts`. Gemini only extracts facts. Code decides pass or fail, which
makes results consistent and explainable.

| Check | Pass | Warning | Fail |
|---|---|---|---|
| Funds | closing balance ≥ required | within 10% | below by more than 10% (shows the shortfall) |
| History length | months covered ≥ `statementMonths` | one month short | more than one month short |
| Recency | last entry within `statementMaxAgeDays` of the appointment, or of today if there's no appointment | – | too old |
| Account holder | name matches the profile | sponsor named in onboarding, so ask for a sponsor letter and the sponsor's ID | mismatch with no sponsor |
| Stability | no flags | a large deposit in the last 60 days, or irregular income: "be ready to explain it" | balance below the requirement for most of the period |
| Readability | all pages extracted | some fields missing | not a bank statement (refund, as today) |

**Currency.** Replace the GHS↔USD-only conversion with a general converter that uses the
existing exchange-rate provider (`EXCHANGE` is already set in production). Cache rates for
12 hours in the `cache` collection. Coverage is "unknown" only when no rate is available,
and the UI then says so.

**Staleness.** Store the statement's storage path and upload time inside
`financialAnalysis`. If `documents.financialStatement` changes afterwards, the panel shows
"Re-run the funds check" and the score caps the finances part.

**Several statements (phase 3).** Allow up to three files, for example two accounts or a
sponsor's account. Funds are summed per currency and each file is checked separately. This
needs an `extraStatements` document key and a change to the upload modal.

**UI.** The `/dashboard/finances` page gets a checklist with one row per check: a status
icon, a one-line reason and a fix button. The dashboard `ReadinessPanel` gets a
four-part breakdown. Both use the existing navy green tokens and components.

### Security and privacy

- **Review scores can be faked.** Firestore rules let the owner write
  `users/{uid}/reviews`, and those scores make up 25% of the readiness score. Move the
  write into the server action (`analyzeDocument` saves the review with the Admin SDK) and
  make `reviews` read-only for clients. This needs a production Firestore rules deploy, so
  it needs your approval.
- **Ownership check.** `action/ai.ts` has its own `isOwnStorageUrl`, which only checks the
  bucket, not that the file is under `users/{uid}/`. Switch it to the stricter
  `fetchOwnDocument` that `finance.ts` already uses.
- **Statement data.** Statements are financial data. Store only the extracted summary
  (balances, dates, flags), never transaction lists. Never log statement content. Keep the
  existing 20 MB, PDF/image-only limits. Confirm the Gemini key is on the paid tier, where
  prompts aren't used for training.
- **Abuse limits.** Keep the token charge, the refund on failure and the `aiGeneration`
  rate limit as they are.

### Tests

The project has no test runner yet. Add Vitest, run it in CI, and start with the two pure
modules:

- `computeReadiness`: weights, adjustments, staleness cap, step ordering, an empty profile,
  a perfect profile
- `statementChecks`: every row of the table, the sponsor case, an unknown currency, a missing
  appointment

## Phases

| Phase | Scope | Size | Needs approval |
|---|---|---|---|
| 1. Score v2 | Finances and history in `computeReadiness`, version stamp, staleness, new next steps, four-part panel, identical admin copy plus CI hash check, Vitest and score tests | 2–3 days | production deploy |
| 2. Statement checks | `statementChecks.ts` and tests, requirement fields and admin editor, general FX, sponsor-aware name check, checklist UI on the finances page | 3–4 days | production deploy of both apps |
| 3. Hardening and extras | Server-side review writes plus Firestore rules, stricter ownership check in `ai.ts`, multiple statements | 2–3 days | Firestore rules deploy to production |

Each phase ships on its own pull request with CI green and a preview deploy checked before
merge.

## Open questions

1. **Gating.** Today the funds check costs 10 tokens on any plan. Options:
   - (a) Keep tokens. Free users can buy a top-up.
   - (b) Premium plans get unlimited funds checks.
   - (c) The score and pass/fail are free, but the reasons and fixes need a paid plan.

   I'd keep (a) and make the score itself free for everyone. It's what brings people back
   to the dashboard.
2. **Weights.** Equal quarters is a starting guess. When there are 100+ outcomes stamped
   `readinessVersion: 2`, compare scores against approvals and adjust.
3. **Defaults.** Are 6 months and 30 days the right fallback for the countries where most of
   your users apply? Fill in the real values on the top destinations' requirement pages first.
4. **Existing scores.** Every user's score will move when v2 ships, and for some it will drop
   because finances now count. Do you want a one-time "Your score now includes your
   finances" notice on the dashboard?
