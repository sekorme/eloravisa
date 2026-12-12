"use client"

import React, { useEffect, useState } from "react"
import Link from "next/link"
import { onAuthStateChanged } from "firebase/auth"
import { deleteField, doc, onSnapshot, updateDoc } from "firebase/firestore"
import { deleteObject, getDownloadURL, ref, uploadBytes } from "firebase/storage"
import { AlertTriangle, ArrowRight, CheckCircle2, CircleHelp, Coins, FilePlus2, Loader2, RefreshCw, Trash2, Wallet, XCircle } from "lucide-react"
import { toast } from "sonner"
import { auth, db, storage } from "@/firebase/client"
import { EXTRA_STATEMENTS, STATEMENT_KEYS } from "@/utils/documentConfig"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { analyzeFinances, type FinanceInput, type FinancialAnalysis } from "@/action/finance"
import { TOKEN_COSTS } from "@/lib/billing/plans"
import type { CheckStatus, StatementCheck } from "@/lib/statementChecks"

const money = (amount: number | null | undefined, currency: string) => {
  if (amount === null || amount === undefined) return "—"
  try {
    return new Intl.NumberFormat("en-GB", { style: "currency", currency, maximumFractionDigits: 0 }).format(amount)
  } catch {
    return `${currency} ${Math.round(amount).toLocaleString()}`
  }
}

const SEVERITY = {
  high: "border-red-500/40 bg-red-500/10 text-red-800 dark:text-red-300",
  medium: "border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200",
  low: "border-lp-line bg-lp-card-2",
}

const CHECK_STYLE: Record<CheckStatus, { icon: typeof CheckCircle2; tone: string; label: string }> = {
  pass: { icon: CheckCircle2, tone: "text-emerald-600", label: "Pass" },
  warn: { icon: AlertTriangle, tone: "text-amber-600", label: "Warning" },
  fail: { icon: XCircle, tone: "text-red-600", label: "Fail" },
  unknown: { icon: CircleHelp, tone: "text-lp-muted", label: "Couldn't check" },
}

function Checklist({ checks, rules }: { checks: StatementCheck[]; rules?: FinancialAnalysis["rules"] }) {
  const counts = checks.reduce((acc, c) => ({ ...acc, [c.status]: (acc[c.status] ?? 0) + 1 }), {} as Partial<Record<CheckStatus, number>>)
  return (
    <div className="rounded-[1.5rem] border border-lp-line bg-lp-card p-6 lp-shadow">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-xl font-semibold">Statement checklist</h2>
        <p className="text-xs text-lp-muted">
          {counts.pass ?? 0} passed{counts.warn ? ` · ${counts.warn} warning${counts.warn === 1 ? "" : "s"}` : ""}{counts.fail ? ` · ${counts.fail} failed` : ""}
        </p>
      </div>
      <ul className="mt-4 divide-y divide-lp-line">
        {checks.map((c) => {
          const { icon: Icon, tone, label } = CHECK_STYLE[c.status]
          return (
            <li key={c.id} className="flex gap-3 py-3">
              <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${tone}`} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{c.title} <span className="sr-only">({label})</span></p>
                <p className="mt-0.5 text-sm text-lp-muted">{c.detail}</p>
                {c.fix && (c.status === "fail" || c.status === "warn") && (
                  <Link href={c.fix.href} className="mt-1.5 inline-flex items-center gap-1 text-sm font-medium text-lp-azure hover:underline">
                    {c.fix.label} <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                )}
              </div>
            </li>
          )
        })}
      </ul>
      {rules && (
        <p className="mt-3 text-xs text-lp-muted">
          {rules.source === "requirement"
            ? `History and recency rules come from the requirements for your destination: ${rules.months} months, under ${rules.maxAgeDays} days old.`
            : `Your destination's page doesn't state statement rules yet, so we used typical guidance: ${rules.months} months, under ${rules.maxAgeDays} days old. Check your embassy's own rules.`}
        </p>
      )}
    </div>
  )
}

type StoredDoc = { url: string; type?: string; name?: string; uploadedAt?: string }
const ACCEPTED = ["application/pdf", "image/jpeg", "image/png", "image/webp"]
const MAX_BYTES = 20 * 1024 * 1024

/**
 * Up to two more statements (another account, or a sponsor's), stored like
 * any document (users/{uid}.documents.financialStatement2/3, file under
 * users/{uid}/documents/) and read by the funds check with the main one.
 */
function ExtraStatements({ docs, hasMain }: { docs: Record<string, StoredDoc | undefined>; hasMain: boolean }) {
  const [busy, setBusy] = useState<string | null>(null)

  const upload = async (key: string, file: File | undefined) => {
    const user = auth.currentUser
    if (!user || !file) return
    if (!ACCEPTED.includes(file.type)) return toast.error("Upload a PDF or an image (JPG, PNG or WebP).")
    if (file.size > MAX_BYTES) return toast.error("That file is over 20MB.")
    setBusy(key)
    try {
      const fileRef = ref(storage, `users/${user.uid}/documents/${key}_${Date.now()}_${file.name.replace(/[^\w.-]+/g, "_").slice(-80)}`)
      await uploadBytes(fileRef, file, { contentType: file.type })
      const url = await getDownloadURL(fileRef)
      const previous = docs[key]?.url
      await updateDoc(doc(db, "users", user.uid), {
        [`documents.${key}`]: { url, type: file.type, name: file.name, uploadedAt: new Date().toISOString() },
      })
      if (previous) await deleteObject(ref(storage, previous)).catch(() => {})
      toast.success("Statement added. Run the check to include it.")
    } catch {
      toast.error("Upload failed. Please try again.")
    } finally {
      setBusy(null)
    }
  }

  const remove = async (key: string) => {
    const user = auth.currentUser
    const url = docs[key]?.url
    if (!user || !url) return
    setBusy(key)
    try {
      await deleteObject(ref(storage, url)).catch((err) => {
        if (err?.code !== "storage/object-not-found") throw err
      })
      await updateDoc(doc(db, "users", user.uid), { [`documents.${key}`]: deleteField() })
      toast.success("Statement removed")
    } catch {
      toast.error("Couldn't remove it. Please try again.")
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="rounded-[1.5rem] border border-lp-line bg-lp-card p-6">
      <p className="font-medium">More than one account?</p>
      <p className="mt-1 text-sm text-lp-muted">
        Add up to two more statements, such as a savings account or your sponsor&apos;s. We check each one and add the balances together.
      </p>
      <ul className="mt-4 space-y-2">
        {EXTRA_STATEMENTS.map(({ key, title }) => {
          const stored = docs[key]
          return (
            <li key={key} className="flex items-center gap-3 rounded-xl border border-lp-line p-3 text-sm">
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{title}</span>
                <span className="block truncate text-xs text-lp-muted">{stored ? stored.name ?? "Uploaded" : "Not added"}</span>
              </span>
              {busy === key ? (
                <Loader2 className="h-4 w-4 animate-spin text-lp-muted" aria-label="Working" />
              ) : stored ? (
                <Button type="button" variant="ghost" size="sm" onClick={() => remove(key)} aria-label={`Remove ${title.toLowerCase()}`}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              ) : (
                <label className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-lp-line px-3 py-1.5 text-xs font-medium hover:bg-lp-sky ${hasMain ? "" : "pointer-events-none opacity-50"}`}>
                  <FilePlus2 className="h-3.5 w-3.5" aria-hidden="true" /> Add
                  <input type="file" accept={ACCEPTED.join(",")} className="sr-only" disabled={!hasMain || busy !== null} onChange={(e) => { upload(key, e.target.files?.[0]); e.target.value = "" }} />
                </label>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

export default function FinancesPage() {
  const [analysis, setAnalysis] = useState<(FinancialAnalysis & { input?: FinanceInput }) | null>(null)
  const [hasStatement, setHasStatement] = useState<boolean | null>(null)
  const [statementUploadedAt, setStatementUploadedAt] = useState<number | null>(null)
  const [docs, setDocs] = useState<Record<string, StoredDoc | undefined>>({})
  const [input, setInput] = useState<FinanceInput>({ stayMonths: 12, extraCosts: 0, fundedBy: "self" })
  const [running, setRunning] = useState(false)

  useEffect(() => {
    let unsubDoc: (() => void) | undefined
    const unsub = onAuthStateChanged(auth, (user) => {
      unsubDoc?.()
      if (!user) return
      unsubDoc = onSnapshot(doc(db, "users", user.uid), (snap) => {
        const saved = snap.get("financialAnalysis") ?? null
        setAnalysis(saved)
        if (saved?.input) setInput(saved.input)
        setHasStatement(!!snap.get("documents.financialStatement"))
        const documents = (snap.get("documents") ?? {}) as Record<string, StoredDoc | string | undefined>
        setDocs(Object.fromEntries(STATEMENT_KEYS.map((k) => {
          const d = documents[k]
          return [k, typeof d === "string" ? { url: d } : d]
        })))
        // Newest statement upload, to spot a check that's out of date.
        const uploads = STATEMENT_KEYS.map((k) => Date.parse(String((documents[k] as StoredDoc | undefined)?.uploadedAt ?? ""))).filter(Number.isFinite)
        setStatementUploadedAt(uploads.length ? Math.max(...uploads) : null)
      })
    })
    return () => {
      unsub()
      unsubDoc?.()
    }
  }, [])

  const run = async (e: React.FormEvent) => {
    e.preventDefault()
    const user = auth.currentUser
    if (!user) return
    setRunning(true)
    try {
      const res = await analyzeFinances(await user.getIdToken(), input)
      if (res.success) toast.success("Funds check complete")
      else toast.error(res.error)
    } catch {
      toast.error("The funds check failed. Please try again.")
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-8 px-4 py-6 text-lp-fg md:px-8 md:py-10">
      <div className="space-y-3">
        <span className="inline-flex items-center gap-2 rounded-full border border-lp-line bg-lp-card px-3.5 py-1.5 font-display text-[10px] font-medium uppercase tracking-[0.18em] text-lp-muted">
          <Wallet className="h-3.5 w-3.5 text-lp-azure" /> Funds check
        </span>
        <h1 className="font-display text-4xl font-semibold tracking-[-0.045em] md:text-5xl">Will your bank statement pass?</h1>
        <p className="max-w-2xl text-lp-muted">
          We read your financial statement like a visa officer would: sudden deposits, low balances, irregular income, and whether you have enough for your stay.
        </p>
      </div>

      {hasStatement === false ? (
        <div className="rounded-[1.5rem] border border-lp-line bg-lp-card p-6">
          <p className="font-medium">Upload your financial statement first.</p>
          <Link href="/dashboard/application" className="mt-2 inline-block text-sm font-medium text-lp-azure underline">Go to My Application</Link>
        </div>
      ) : (
        <form onSubmit={run} className="grid gap-4 rounded-[1.5rem] border border-lp-line bg-lp-card p-6 lp-shadow sm:grid-cols-4 sm:items-end">
          <div className="space-y-1.5">
            <Label htmlFor="fc-months">Length of stay (months)</Label>
            <Input id="fc-months" type="number" min={1} max={120} value={input.stayMonths} onChange={(e) => setInput({ ...input, stayMonths: Number(e.target.value) })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="fc-extra">Fees still to pay (e.g. tuition)</Label>
            <Input id="fc-extra" type="number" min={0} value={input.extraCosts} onChange={(e) => setInput({ ...input, extraCosts: Number(e.target.value) })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="fc-funded">Who&apos;s paying</Label>
            <select id="fc-funded" className="h-9 w-full rounded-md border border-lp-line bg-transparent px-2 text-sm" value={input.fundedBy} onChange={(e) => setInput({ ...input, fundedBy: e.target.value as FinanceInput["fundedBy"] })}>
              <option value="self">Me</option>
              <option value="sponsor">A sponsor</option>
              <option value="both">Both</option>
            </select>
          </div>
          <Button type="submit" className="rounded-full" disabled={running || hasStatement === null}>
            {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Coins className="mr-1.5 h-4 w-4" /> Check ({TOKEN_COSTS.FINANCIAL_ANALYSIS} tokens)</>}
          </Button>
        </form>
      )}

      {hasStatement && <ExtraStatements docs={docs} hasMain={!!hasStatement} />}

      {analysis && statementUploadedAt !== null && statementUploadedAt > analysis.analysedAt && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-200">
          <RefreshCw className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>You changed your statements after this check. Run the check again to see results for them.</span>
        </div>
      )}

      {analysis && (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-2">
            {analysis.checks?.length ? <Checklist checks={analysis.checks} rules={analysis.rules} /> : (
              <p className="rounded-xl border border-lp-line bg-lp-card-2 p-4 text-sm text-lp-muted">Run the check again to get the new pass/fail checklist for your statement.</p>
            )}
            <div className="rounded-[1.5rem] border border-lp-line bg-lp-card p-6 lp-shadow">
              <p className="text-sm">{analysis.summary}</p>
              {analysis.statements && analysis.statements.length > 1 && (
                <div className="mt-5 overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <caption className="sr-only">Statements checked</caption>
                    <thead className="text-xs text-lp-muted">
                      <tr><th className="pb-2 font-medium">Statement</th><th className="pb-2 font-medium">Account holder</th><th className="pb-2 text-right font-medium">Closing balance</th></tr>
                    </thead>
                    <tbody className="divide-y divide-lp-line">
                      {analysis.statements.map((st) => (
                        <tr key={st.key}>
                          <td className="py-2">{st.label}</td>
                          <td className="py-2 text-lp-muted">{st.accountHolder ?? "—"}</td>
                          <td className="py-2 text-right tabular-nums">{money(st.closingBalance, st.currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                    {analysis.required && (
                      <tfoot>
                        <tr className="border-t border-lp-line font-medium">
                          <td className="pt-2" colSpan={2}>Together, in {analysis.required.currency}</td>
                          <td className="pt-2 text-right tabular-nums">{analysis.combinedInRequired != null ? `about ${money(analysis.combinedInRequired, analysis.required.currency)}` : "couldn't convert"}</td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                  <p className="mt-3 text-xs text-lp-muted">The balances below are from your main statement.</p>
                </div>
              )}
              <dl className="mt-5 grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
                {([
                  ["Closing balance", money(analysis.closingBalance, analysis.currency)],
                  ["Average balance", money(analysis.averageBalance, analysis.currency)],
                  ["Lowest balance", money(analysis.lowestBalance, analysis.currency)],
                  ["Monthly income", money(analysis.monthlyIncome, analysis.currency)],
                ] as const).map(([k, v]) => (
                  <div key={k}><dt className="text-lp-muted">{k}</dt><dd className="font-display text-lg font-semibold">{v}</dd></div>
                ))}
              </dl>
              <p className="mt-3 text-xs text-lp-muted">
                {analysis.periodStart && analysis.periodEnd ? `Statement covers ${analysis.periodStart} to ${analysis.periodEnd} (about ${analysis.monthsCovered} months).` : "Statement period not found."}
                {analysis.accountHolder && ` Account holder: ${analysis.accountHolder}.`}
              </p>
            </div>

            <div className="space-y-3">
              <h2 className="font-display text-xl font-semibold">What an officer might question</h2>
              {analysis.flags.length === 0 ? (
                <p className="flex items-center gap-2 text-sm text-emerald-600"><CheckCircle2 className="h-4 w-4" /> Nothing unusual found.</p>
              ) : analysis.flags.map((f, i) => (
                <div key={i} className={`flex gap-3 rounded-xl border p-4 text-sm ${SEVERITY[f.severity]}`}>
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <p>{f.detail}</p>
                    {(f.date || f.amount) && <p className="mt-1 text-xs opacity-80">{[f.date, f.amount !== undefined && money(f.amount, analysis.currency)].filter(Boolean).join(" · ")}</p>}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-6">
            <div className={`rounded-[1.5rem] border p-6 ${analysis.coverage === "covered" ? "border-emerald-500/40 bg-emerald-500/10" : analysis.coverage === "short" ? "border-red-500/40 bg-red-500/10" : "border-lp-line bg-lp-card"}`}>
              <p className="text-sm font-medium">Enough for your stay?</p>
              {analysis.required ? (
                <>
                  <p className="mt-1 font-display text-2xl font-semibold">
                    {analysis.coverage === "covered" ? "Yes" : analysis.coverage === "short" ? `Short by ${money(analysis.shortfall, analysis.required.currency)}` : "Can't tell"}
                  </p>
                  <p className="mt-2 text-xs text-lp-muted">Needed: about {money(analysis.required.amount, analysis.required.currency)} ({analysis.required.basis}).</p>
                  {analysis.coverage === "unknown" && <p className="mt-1 text-xs text-lp-muted">We couldn&apos;t convert {analysis.currency} to {analysis.required.currency} for this check. Compare the figures yourself, or run the check again later.</p>}
                </>
              ) : (
                <p className="mt-1 text-sm text-lp-muted">We don&apos;t have an official funds figure for your destination yet, so we can&apos;t compare. The flags still apply.</p>
              )}
            </div>
            {analysis.advice.length > 0 && (
              <div className="rounded-[1.5rem] border border-lp-line bg-lp-card p-6">
                <p className="mb-2 text-sm font-medium">What to do</p>
                <ul className="list-disc space-y-1.5 pl-5 text-sm">{analysis.advice.map((a) => <li key={a}>{a}</li>)}</ul>
              </div>
            )}
            <p className="text-xs text-lp-muted">Checked {new Date(analysis.analysedAt).toLocaleString()}. This is guidance, not a guarantee; embassies decide case by case.</p>
          </div>
        </div>
      )}
    </div>
  )
}
