"use client";

import { useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { AiCallRow, BudgetStatus } from "@/lib/ai-budget";

type Ops = { budget: BudgetStatus; calls: AiCallRow[] };

const time = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const count = (value: number | null) => value === null ? "—" : value.toLocaleString();

/** Gemini calls against the global daily cap; cache hits are not calls, so they are not listed. */
export function OpsPanel() {
  const [ops, setOps] = useState<Ops | null>(null);
  const [error, setError] = useState(false);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    fetch("/api/ai/ops", { cache: "no-store" }).then((r) => (r.ok ? r.json() as Promise<Ops> : Promise.reject(r.status))).then(setOps).catch((status) => (status === 404 ? setHidden(true) : setError(true)));
  }, []);

  // The route answers 404 to anyone who is not an operator, so the panel stays out of their view.
  if (hidden) return null;
  return <section className="support-card" aria-labelledby="ops-title"><div className="section-heading"><div><p className="eyebrow">OPS</p><h2 id="ops-title">AI usage today</h2></div></div>
    {error ? <p className="inline-error" role="alert">AI usage could not be loaded.</p> : !ops ? <p className="empty-inline" role="status"><LoaderCircle className="inline animate-spin" aria-hidden="true" /> Loading AI usage…</p> : <>
      <p>{ops.budget.used} of {ops.budget.limit} Gemini calls used today across all users, resets 00:00 UTC.</p>
      {ops.calls.length === 0 ? <p className="empty-inline">No Gemini calls recorded yet.</p> : <Table><caption className="sr-only">Last {ops.calls.length} Gemini calls, newest first</caption><TableHeader><TableRow><TableHead>Time</TableHead><TableHead>Purpose</TableHead><TableHead>Model</TableHead><TableHead className="text-right">Prompt tokens</TableHead><TableHead className="text-right">Output tokens</TableHead><TableHead className="text-right">Latency</TableHead><TableHead>Outcome</TableHead></TableRow></TableHeader>
        <TableBody>{ops.calls.map((call, index) => <TableRow key={`${call.createdAt}-${index}`}><TableCell>{time(call.createdAt)}</TableCell><TableCell>{call.purpose}</TableCell><TableCell>{call.model}</TableCell><TableCell className="text-right">{count(call.promptTokens)}</TableCell><TableCell className="text-right">{count(call.outputTokens)}</TableCell><TableCell className="text-right">{call.latencyMs === null ? "—" : `${count(call.latencyMs)} ms`}</TableCell><TableCell>{call.outcome.replace("_", " ")}</TableCell></TableRow>)}</TableBody></Table>}
    </>}
  </section>;
}
