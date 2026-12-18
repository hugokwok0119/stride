"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Activity, Bot, CalendarDays, CircleUserRound, TrendingUp, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  clearOwnerDrafts,
  createDraft,
  hasUnsavedDrafts,
  loadDrafts,
  saveDrafts,
  updateDraft,
  type JournalDraft,
} from "@/lib/drafts";
import { latestProgram } from "@/lib/program";
import { localDate } from "@/lib/plan-calendar";
import { runEngine } from "@/lib/engine/index";
import type {
  JournalAction,
  JournalBootstrap,
  JournalMutationResponse,
  PrescriptionSnapshot,
} from "@/lib/journal";
import {
  CoachView,
  ProfileView,
  TodayView,
  type Mutate,
  type QueueDraft,
  type SaveEntryDraft,
  type DiscardDraft,
} from "./components/journal-views";
import { ForecastView } from "./components/forecast-view";
import { PlanView } from "./components/plan-view";
import { ownerSignInPath } from "@/lib/owner";

export type View = "plan" | "forecast" | "coach" | "profile";

const SAMPLE_PRESCRIPTION: PrescriptionSnapshot = {
  exercises: [
    { id: "sample-squat", name: "Goblet squat", notes: "Move with control", sets: [8, 8, 8].map((reps) => ({ reps, weight: null, weightUnit: null, durationSeconds: null, distanceMeters: null, restSeconds: 75 })) },
    { id: "sample-row", name: "One-arm row", notes: null, sets: [10, 10, 10].map((reps) => ({ reps, weight: null, weightUnit: null, durationSeconds: null, distanceMeters: null, restSeconds: 60 })) },
    { id: "sample-carry", name: "Loaded carry", notes: null, sets: [{ reps: null, weight: null, weightUnit: null, durationSeconds: 45, distanceMeters: null, restSeconds: 60 }] },
  ],
  intervals: [],
};

const navItems = [
  { value: "plan" as const, label: "Plan", icon: CalendarDays },
  { value: "forecast" as const, label: "Forecast", icon: TrendingUp },
  { value: "coach" as const, label: "Coach", icon: Bot },
  { value: "profile" as const, label: "Profile", icon: CircleUserRound },
];

// Ruling U9: the plan uses the device's calendar date, so sessions fall on the athlete's weekdays.
function runEngineNow(data: JournalBootstrap) {
  const now = new Date().toISOString();
  return runEngine(data, now, localDate(now));
}

async function postAction(action: JournalAction) {
  const response = await fetch("/api/journal", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(action),
  });
  const body = await response.json() as JournalMutationResponse;
  if (!body.ok) throw new Error(body.error.message);
  if (!response.ok) throw new Error("The journal rejected this change.");
  return body.result;
}

export function JournalClient() {
  const [view, setView] = useState<View>("plan");
  // Today is not a tab: TodayView opens in a sheet over the Plan screen, for a session from its calendar, or with sessionId
  // null for a new workout, showing only a session started after `since` (from the sheet's own create options).
  const [sheet, setSheet] = useState<{ sessionId: string | null; since: string } | null>(null);
  const [coachRequest, setCoachRequest] = useState({ message: "", version: 0 });
  // `demo` is set when a visitor reads the synthetic journal; the server refuses their writes.
  const [data, setData] = useState<(JournalBootstrap & { demo?: boolean }) | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [drafts, setDrafts] = useState<JournalDraft[]>([]);
  const [recoveryUnavailable, setRecoveryUnavailable] = useState(false);
  const currentData = useRef(data);
  const currentView = useRef(view);

  useEffect(() => {
    currentData.current = data;
    currentView.current = view;
  }, [data, view]);

  async function refresh() {
    try {
      const response = await fetch("/api/journal", { cache: "no-store" });
      if (response.status === 401) {
        setAuthRequired(true);
        setData(null);
        return;
      }
      if (!response.ok) throw new Error("Journal unavailable");
      setData(await response.json() as JournalBootstrap);
      setAuthRequired(false);
      setNotice(null);
    } catch {
      setNotice("Your journal could not be loaded. Check your connection and try again.");
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0);
    return () => window.clearTimeout(timer);
  }, []);

  const activeSession = useMemo(
    () => {
      const sessions = data?.sessions ?? [];
      if (sheet?.sessionId === null) return sessions.filter(({ status, startedAt }) => status === "in_progress" && (startedAt ?? "") >= sheet.since).sort((a, b) => b.startedAt!.localeCompare(a.startedAt!))[0] ?? null;
      const started = sessions.find(({ id, status }) => id === sheet?.sessionId && status !== "completed");
      if (started) return started;
      const inProgress = sessions.filter(({ status }) => status === "in_progress").sort((a, b) => (b.startedAt ?? b.createdAt).localeCompare(a.startedAt ?? a.createdAt))[0];
      if (inProgress) return inProgress;
      const today = new Date().toDateString();
      return sessions.filter(({ status, scheduledAt }) => status === "planned" && scheduledAt && new Date(scheduledAt).toDateString() === today).sort((a, b) => (a.scheduledAt ?? "").localeCompare(b.scheduledAt ?? ""))[0] ?? null;
    },
    [data, sheet],
  );
  // Only the Plan and Forecast tabs need the engine (ruling R29); opening one recomputes it, so asOf is never a stale day.
  // Logging in the sheet refreshes the journal after every set, so the Plan under it waits until the sheet closes.
  const engine = useMemo(() => (data && !sheet && (view === "plan" || view === "forecast") ? runEngineNow(data) : null), [data, view, sheet]);
  const demo = data?.demo === true;
  const openSheet = (sessionId: string | null) => { if (demo) return; setView("plan"); setSheet({ sessionId, since: new Date().toISOString() }); };

  const ownerScope = data?.ownerScope;
  const activeSessionId = activeSession?.id;
  // The session whose drafts `drafts` holds; it changes with them, a tick after activeSession.
  const draftsSessionId = useRef<string | undefined>(undefined);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      draftsSessionId.current = activeSessionId;
      setDrafts(ownerScope && activeSessionId ? loadDrafts(localStorage, ownerScope, activeSessionId) : []);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [ownerScope, activeSessionId]);

  useEffect(() => {
    const modelContext = (document as Document & {
      modelContext?: {
        registerTool: (
          tool: {
            name: string;
            description: string;
            inputSchema: Record<string, unknown>;
            annotations?: { readOnlyHint: boolean };
            execute: (input: unknown) => unknown;
          },
          options: { signal: AbortSignal },
        ) => Promise<void>;
      };
    }).modelContext;
    if (!modelContext) return;
    const controller = new AbortController();
    try {
      Promise.resolve(modelContext.registerTool({
        name: "stride_visible_summary",
        description: "Read a private aggregate summary of the currently visible Stride journal view. Returns counts and status only, without profile values, symptom notes, set details, or AI context.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true },
        execute: (input: unknown) => {
          if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length !== 0) throw new Error("This tool accepts an empty object only.");
        const snapshot = currentData.current;
        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              view: currentView.current,
              loaded: Boolean(snapshot),
              activeSessionStatus: snapshot?.sessions.find(({ status }) => status !== "completed")?.status ?? null,
              completedSessionCount: snapshot?.sessions.filter(({ status }) => status === "completed").length ?? 0,
              pendingProposalCount: snapshot?.proposals.filter(({ status }) => status === "pending").length ?? 0,
            }),
          }],
        };
        },
      }, { signal: controller.signal })).catch(() => {});
    } catch { /* WebMCP may be policy-disabled. */ }
    return () => controller.abort();
  }, []);

  const mutate: Mutate = async (action, options) => {
    setNotice(null); setSavedNotice(null);
    try {
      const result = await postAction(action);
      if (action.action === "deleteAll" && data) {
        if (!clearOwnerDrafts(localStorage, data.ownerScope)) setRecoveryUnavailable(true);
        setDrafts([]);
      }
      if (action.action === "deleteSession" && data) {
        if (!saveDrafts(localStorage, data.ownerScope, action.sessionId, [])) setRecoveryUnavailable(true);
        if (draftsSessionId.current === action.sessionId) setDrafts([]);
        if (sheet?.sessionId === action.sessionId || activeSession?.id === action.sessionId) setSheet(null);
      }
      if (options?.refresh !== false) await refresh();
      if (action.action.startsWith("delete")) setSavedNotice("Entry deleted.");
      else if (action.action === "logSet" && action.set.supersedesId || action.action === "logInterval" && action.interval.supersedesId) setSavedNotice("Changes saved.");
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : "The change was not saved.";
      setNotice(message);
      return undefined;
    }
  };

  async function sendDraft(draft: JournalDraft) {
    if (!data) return;
    // The save can outlive a session switch, so drafts are written under the draft's own session, never the active one.
    const write = (change: (drafts: JournalDraft[]) => JournalDraft[]) => {
      const save = (updated: JournalDraft[]) => { if (!saveDrafts(localStorage, data.ownerScope, draft.sessionId, updated)) setRecoveryUnavailable(true); };
      if (draftsSessionId.current !== draft.sessionId) return save(change(loadDrafts(localStorage, data.ownerScope, draft.sessionId)));
      setDrafts((current) => {
        const updated = change(current);
        save(updated);
        return updated;
      });
    };
    const replace = (next: JournalDraft) => write((current) => current.map((item) => item.mutationId === next.mutationId ? next : item));
    replace(updateDraft(draft, "saving"));
    try {
      await postAction({ action: draft.action, mutationId: draft.mutationId, ...(draft.payload as object) } as JournalAction);
      replace(updateDraft(draft, "saved"));
      write((current) => current.filter(({ mutationId }) => mutationId !== draft.mutationId));
      await refresh();
    } catch (error) {
      const message = error instanceof Error ? error.message : "This entry is still pending.";
      replace(updateDraft(draft, "error", message));
    }
  }

  const queueDraft: QueueDraft = async (action, payload, mutationId) => {
    if (!data || !activeSession) return;
    const draft = createDraft(data.ownerScope, activeSession.id, action, payload, mutationId);
    setDrafts((current) => {
      const updated = [...current.filter((item) => item.mutationId !== draft.mutationId), draft];
      if (!saveDrafts(localStorage, data.ownerScope, activeSession.id, updated)) setRecoveryUnavailable(true);
      return updated;
    });
    await sendDraft(draft);
  };

  const saveEntryDraft: SaveEntryDraft = (action, entryKey, payload, mutationId) => {
    if (!data || !activeSession) return undefined;
    const draft = createDraft(data.ownerScope, activeSession.id, action, { ...payload, entryKey }, mutationId);
    setDrafts((current) => {
      const updated = [...current.filter((item) => item.mutationId !== draft.mutationId), draft];
      if (!saveDrafts(localStorage, data.ownerScope, activeSession.id, updated)) setRecoveryUnavailable(true);
      return updated;
    });
    return draft;
  };

  const discardDraft: DiscardDraft = (mutationId) => {
    if (!data || !activeSession) return;
    setDrafts((current) => {
      const updated = current.filter((draft) => draft.mutationId !== mutationId);
      if (!saveDrafts(localStorage, data.ownerScope, activeSession.id, updated)) setRecoveryUnavailable(true);
      return updated;
    });
  };

  if (authRequired) {
    return <div className="auth-screen">
      <span className="brand-mark"><Activity aria-hidden="true" /></span>
      <p className="eyebrow">PRIVATE JOURNAL</p>
      <h1>STRIDE</h1>
      <p>Sign in to open your private workout journal.</p>
      <Button className="lime-button" asChild><a href={ownerSignInPath("/")}>Owner sign in</a></Button>
    </div>;
  }

  async function prepareWithCoach() {
    if (!data) return;
    if (!latestProgram(data.plans)) {
      const result = await mutate({ action: "savePlanVersion", mutationId: crypto.randomUUID(), plan: { id: crypto.randomUUID(), planId: crypto.randomUUID(), version: 1, name: "Stride strength program", prescription: { exercises: [], intervals: [] } } });
      if (result === undefined) return;
    }
    setCoachRequest(previous => ({ version: previous.version + 1, message: "Prepare my strength program before today's session. Review my latest saved program and recent training, including the equipment recorded in it. Ask for essential missing information instead of guessing. If appropriate, propose the complete updated strength prescription with sets, reps, rest and any supported load targets. I will review and approve changes before starting. Do not log any performance." }));
    setSheet(null);
    setView("coach");
  }

  // Shown in the sheet while it is open, since it covers the page.
  const banners = <>
    {savedNotice && <div className="save-banner" role="status">{savedNotice}</div>}
    {notice && <div className="error-banner" role="alert"><span>{notice}</span><Button className="min-h-11" variant="outline" onClick={() => void refresh()}>Retry</Button></div>}
    {recoveryUnavailable && <div className="warning-banner" role="status">Device recovery is unavailable in this browser. Keep this tab open until pending entries are saved.</div>}
  </>;

  // Profile holds only owner tools (fact edits, import, export, sign out), so visitors do not get the tab.
  const tabs = demo ? navItems.filter(({ value }) => value !== "profile") : navItems;

  return <div className="min-h-dvh bg-background text-foreground">
    <div className="app-shell">
      <nav className="desktop-nav" aria-label="Primary navigation">
        <p className="eyebrow">WORKSPACE</p>
        {tabs.map(({ value, label, icon: Icon }) => <button key={value} className="nav-button" data-active={view === value} aria-current={view === value ? "page" : undefined} onClick={() => setView(value)}><Icon aria-hidden="true" /> {label}</button>)}
        <p className="nav-note">Original plans, live revisions, and completed work stay distinct.</p>
      </nav>
      <main className="main-canvas">
        {demo && <aside className="warning-banner" aria-label="Demo"><span>Demo: a synthetic athlete, read-only.</span><a className="pill-button" href={ownerSignInPath("/")}>Owner sign in</a></aside>}
        {!sheet && banners}
        {view === "plan" && <PlanView data={data} engine={engine} mutate={mutate} pending={drafts.length ? activeSession : null} onStartSession={openSheet} readOnly={demo} />}
        {view === "forecast" && <ForecastView data={data} engine={engine} mutate={mutate} readOnly={demo} />}
        {view === "coach" && <CoachView key={`${activeSession?.id ?? "no-session"}-${coachRequest.version}`} data={data} session={activeSession} mutate={mutate} initialMessage={coachRequest.message} onReady={() => openSheet(activeSession?.id ?? null)} />}
        {view === "profile" && <ProfileView data={data} mutate={mutate} onGoals={() => setView("forecast")} />}
      </main>
    </div>
    <nav className="mobile-nav" aria-label="Primary navigation">
      {tabs.map(({ value, label, icon: Icon }) => <button key={value} data-active={view === value} aria-current={view === value ? "page" : undefined} onClick={() => setView(value)}><Icon aria-hidden="true" /><span>{label}</span></button>)}
    </nav>
    <Dialog open={sheet !== null} onOpenChange={(open) => { if (!open) setSheet(null); }}>
      <DialogContent className="today-sheet" showCloseButton={false} aria-describedby={undefined}>
        <DialogTitle className="sr-only">Today</DialogTitle>
        <DialogClose asChild><button type="button" className="sheet-close" aria-label="Close Today"><X aria-hidden="true" /></button></DialogClose>
        {banners}
        <TodayView data={data} session={activeSession} sample={SAMPLE_PRESCRIPTION} drafts={drafts} unsaved={hasUnsavedDrafts(drafts)} mutate={mutate} queueDraft={queueDraft} saveEntryDraft={saveEntryDraft} discardDraft={discardDraft} retryDraft={sendDraft} onCoach={prepareWithCoach} />
      </DialogContent>
    </Dialog>
  </div>;
}
