"use client";

/**
 * The builder workspace: live store preview on the left, chat on the right.
 *
 *   Build    reads the idea and drafts the store
 *   Verify   runs the checks
 *   Iterate  the owner asks for changes in chat; checks re-run after every change
 *   Publish  opens once nothing is failing
 *
 * State lives on the server (projects.state). Intake turns and builds go through the API and the
 * worker; once the store exists, chat changes run here and are saved back through the state API.
 */

import { PlanCard } from "./PlanCard";
import { parsePlan } from "@/lib/builder/plan-card";
import { parseReview } from "@/lib/builder/review-card";
import { ReviewCard } from "./ReviewCard";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent, ReactNode } from "react";
import StorePreview from "./StorePreview";
import SitePane from "./SitePane";
import SiteReadyCard from "./SiteReadyCard";
import SiteChangeCard, { type ChangeAction } from "./SiteChangeCard";
import { changeMsgs, isMaking, isOpen, isQuestion, MAX_REVISIONS, siteIsLive } from "@/lib/builder/site-change";
import { summarize, verify, type Check } from "@/lib/builder/verify";
import { accentHex } from "@/lib/builder/interpret";
import { BUILD_STEPS, iterateTurn, optionsFor, pushMsg, undoState } from "@/lib/workspace/state";
import type { StoreConfig } from "@/lib/builder/storeConfig";
import type { WorkspaceState } from "@/lib/workspace/types";
import { AGENT_NAME, DOCS_URL } from "@/lib/brand";
import ProjectProgress from "./ProjectProgress";
import { siteProgress } from "@/lib/builder/project-progress";

type Props = {
  projectId: string;
  initial: WorkspaceState;
  homeHref: string;
  /** The project's saved title, shown at the top until the brief names the site. */
  title?: string;
  publishNote?: string;
  /** "site" runs the website interview; the default is the store builder. */
  kind?: "store" | "site";
  /** RP (ADMIN_EMAILS): also sees the internal design stages, such as the style tile (APP-43). */
  admin?: boolean;
};

type StepState = "todo" | "active" | "done";


const STEP_LABELS = ["Build", "Verify", "Iterate", "Publish"];
const ROLES = ["Store owner", "Investor", "Just exploring"];

const SUGGESTIONS: { label: string; send?: string; fill?: string }[] = [
  { label: "Rename it", fill: "Rename it to " },
  { label: "Sage green", send: "Use sage green" },
  { label: "More modern", send: "Make it more modern" },
  { label: "Warmer tone", send: "Make the tone warmer" },
  { label: "Dark mode", send: "Dark mode" },
  { label: "Undo", send: "undo" },
];

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground";

/* ---------- Small pieces ---------- */

const STATUS_STYLE = {
  pass: { color: "text-[#1b6b3a]", word: "Passed", path: "M5 12.5l4.5 4.5L19 7.5" },
  warn: { color: "text-[#8a5a00]", word: "Note", path: "M12 7v6M12 16.5v.5" },
  fail: { color: "text-[#b3261e]", word: "Needs a fix", path: "M7 7l10 10M17 7L7 17" },
} as const;

function StatusIcon({ status }: { status: Check["status"] }) {
  const s = STATUS_STYLE[status];
  return (
    <span className={`mt-0.5 shrink-0 ${s.color}`}>
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9.5" strokeWidth="1.6" />
        <path d={s.path} />
      </svg>
      <span className="sr-only">{s.word}: </span>
    </span>
  );
}

function ChecksList({ results }: { results: Check[] }) {
  return (
    <ul className="space-y-2.5">
      {results.map((c) => (
        <li key={c.id} className="flex gap-2.5">
          <StatusIcon status={c.status} />
          <div className="min-w-0">
            <p className="text-sm text-foreground">{c.label}</p>
            <p className="text-xs leading-relaxed text-foreground/72">{c.detail}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** The assistant's avatar: a small compass mark in a rounded square. Original artwork, no image file needed. */
function AgentAvatar() {
  return (
    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-foreground text-background" aria-hidden="true">
      <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="9" />
        <path d="M15.5 8.5l-2 5-5 2 2-5z" />
      </svg>
    </span>
  );
}

function AgentLabel() {
  return (
    <p className="mb-1 flex items-center gap-2 text-xs font-medium text-foreground/72">
      <AgentAvatar />
      {AGENT_NAME}
    </p>
  );
}

/** Shown while the model is working on a reply. */
function Typing() {
  return (
    <div data-testid="typing">
      <AgentLabel />
      <p className="flex items-center gap-1.5 text-sm text-foreground/72">
        <span className="flex gap-1" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <span key={i} className="h-1.5 w-1.5 rounded-full bg-foreground/40 motion-safe:animate-bounce" style={{ animationDelay: `${i * 150}ms` }} />
          ))}
        </span>
        <span>{AGENT_NAME} is thinking…</span>
      </p>
    </div>
  );
}

function Spinner() {
  return <span className="inline-block h-3.5 w-3.5 rounded-full border-2 border-foreground/20 border-t-foreground motion-safe:animate-spin" aria-hidden="true" />;
}

function BuildCard({ step }: { step: number }) {
  return (
    <ul className="space-y-2 rounded-2xl border border-foreground/10 p-3" aria-label="Build progress">
      {BUILD_STEPS.map((s, i) => (
        <li key={s} className={`flex items-center gap-2.5 text-sm ${i <= step ? "text-foreground" : "text-foreground/40"}`}>
          <span className="grid h-4 w-4 place-items-center">
            {i < step ? (
              <svg viewBox="0 0 24 24" className="h-4 w-4 text-[#1b6b3a]" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>
            ) : i === step ? (
              <Spinner />
            ) : (
              <span className="h-1.5 w-1.5 rounded-full bg-foreground/25" />
            )}
          </span>
          {s}
          {i < step && <span className="sr-only"> (done)</span>}
        </li>
      ))}
    </ul>
  );
}

function SummarySection({ label, items }: { label: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div>
      <p className="text-[11px] uppercase tracking-wide text-foreground/60">{label}</p>
      <ul className="mt-1 list-disc space-y-1 pl-4 text-sm leading-relaxed text-foreground/90">
        {items.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
    </div>
  );
}

function Stepper({ states }: { states: StepState[] }) {
  return (
    <ol aria-label="Progress" className="flex items-center text-sm">
      {STEP_LABELS.map((label, i) => {
        const st = states[i];
        return (
          <li key={label} aria-current={st === "active" ? "step" : undefined} className="flex items-center">
            {i > 0 && <span aria-hidden="true" className="mx-1 h-px w-3 bg-foreground/20 sm:w-8" />}
            <span
              className={`flex items-center gap-2 rounded-full px-2.5 py-1.5 transition-colors sm:px-3 ${
                st === "active" ? "bg-foreground text-background" : st === "done" ? "text-foreground" : "text-foreground/55"
              }`}
            >
              <span
                className={`grid h-5 w-5 place-items-center rounded-full border text-[11px] ${
                  st === "active" ? "border-background/40" : st === "done" ? "border-foreground bg-foreground text-background" : "border-foreground/25"
                }`}
              >
                {st === "done" ? (
                  <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                  </svg>
                ) : (
                  i + 1
                )}
              </span>
              <span className={st === "active" ? "" : "max-sm:sr-only"}>{label}</span>
              {st === "done" && <span className="sr-only"> (done)</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function Summary({ results }: { results: Check[] }) {
  const s = summarize(results);
  return s.fail > 0 ? (
    <span className="text-[#b3261e]">{s.fail} to fix</span>
  ) : (
    <span>
      {s.pass} passed · {s.warn} {s.warn === 1 ? "note" : "notes"}
    </span>
  );
}

/* ---------- Publish dialog ---------- */

function PublishDialog({
  config,
  note,
  onClose,
  onSubmit,
  done,
  email,
}: {
  config: StoreConfig;
  note?: string;
  onClose: () => void;
  onSubmit: (email: string, role: string) => Promise<string | null>;
  done: boolean;
  email: string;
}) {
  const [addr, setAddr] = useState("");
  const [role, setRole] = useState(ROLES[0]);
  const [error, setError] = useState("");

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(addr.trim())) {
      setError("Enter an email address like you@example.com.");
      return;
    }
    const err = await onSubmit(addr.trim(), role);
    if (err) setError(err);
  }

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-foreground/40 p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div role="dialog" aria-modal="true" aria-labelledby="publish-title" className="w-full max-w-md rounded-3xl bg-white p-6 shadow-xl">
        <h2 id="publish-title" className="text-2xl">
          {done ? "You're on the list" : `Publish ${config.name}`}
        </h2>
        {done ? (
          <>
            <p className="mt-3 text-sm leading-relaxed text-foreground/80">
              We'll send your plan to {email}, with a link to launch this store when publishing opens.
            </p>
            {note && <p className="mt-2 text-xs text-foreground/60">{note}</p>}
            <button type="button" onClick={onClose} className={`mt-6 rounded-xl bg-foreground px-4 py-2 text-sm text-background ${focusRing}`}>
              Back to my store
            </button>
          </>
        ) : (
          <form onSubmit={submit} noValidate className="mt-3">
            <p className="text-sm leading-relaxed text-foreground/80">
              Publishing isn't open yet. Leave your email and we'll send your plan and a link when it is. Your store is saved as you left it.
            </p>
            <label htmlFor="publish-email" className="mt-5 block text-sm text-foreground">
              Email
            </label>
            <input
              id="publish-email"
              type="email"
              autoFocus
              value={addr}
              onChange={(e) => {
                setAddr(e.target.value);
                setError("");
              }}
              placeholder="you@example.com"
              aria-describedby={error ? "publish-error" : undefined}
              aria-invalid={error ? true : undefined}
              className="mt-1.5 w-full rounded-xl border border-foreground/20 bg-transparent px-3 py-2.5 text-base outline-none focus:border-foreground"
            />
            {error && (
              <p id="publish-error" className="mt-1.5 text-sm text-[#b3261e]">
                {error}
              </p>
            )}
            <fieldset className="mt-4">
              <legend className="text-sm text-foreground">I am a</legend>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {ROLES.map((r) => (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={role === r}
                    onClick={() => setRole(r)}
                    className={`rounded-full border px-3 py-1.5 text-sm transition-colors ${focusRing} ${
                      role === r ? "border-foreground bg-foreground text-background" : "border-foreground/20 hover:border-foreground/50"
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </fieldset>
            <div className="mt-6 flex items-center gap-3">
              <button type="submit" className={`rounded-xl bg-foreground px-4 py-2 text-sm text-background ${focusRing}`}>
                Send me the plan
              </button>
              <button type="button" onClick={onClose} className={`rounded-xl px-3 py-2 text-sm text-foreground/80 hover:text-foreground ${focusRing}`}>
                Not now
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

/** Shows **bold** in a chat message as bold text. Everything else stays plain text (no HTML is ever built from it). */
function boldText(text: string) {
  return text.split(/(\*\*[^*\n]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") && part.length > 4 ? <strong key={i}>{part.slice(2, -2)}</strong> : part,
  );
}

/* ---------- Workspace ---------- */

export default function BuilderWorkspace({ projectId, initial, homeHref, title, publishNote, kind = "store", admin = false }: Props) {
  const site = kind === "site";
  const [st, setSt] = useState<WorkspaceState>(initial);
  /** Pictures attached to the message being written (live sites only). They are uploaded as soon as they are picked. */
  const [attached, setAttached] = useState<{ id: string; name: string }[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const sheetRef = useRef<HTMLInputElement>(null);
  const [input, setInput] = useState("");
  const [device, setDevice] = useState<"desktop" | "phone">("desktop");
  const [pane, setPane] = useState<"chat" | "preview">("chat");
  const [checksOpen, setChecksOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [sentTo, setSentTo] = useState("");
  const [pending, setPending] = useState(false);
  const [starting, setStarting] = useState(false);
  const [expanded, setExpanded] = useState(false);

  // A per-viewer convenience: remember the chat size. Storage can be missing or blocked, so every access is guarded.
  useEffect(() => {
    try {
      if (localStorage.getItem("builder-chat-expanded") === "1") setExpanded(true);
    } catch {}
  }, []);
  function toggleExpanded() {
    setExpanded((v) => {
      try {
        localStorage.setItem("builder-chat-expanded", v ? "0" : "1");
      } catch {}
      return !v;
    });
  }

  const dirty = useRef(false);
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const publishBtn = useRef<HTMLButtonElement>(null);

  const { phase, msgs, history, buildStep, published } = st;
  /** In the larger chat, the conversation stays a readable width in the middle. */
  const column = expanded ? "mx-auto w-full max-w-[640px]" : "";
  const cur: StoreConfig | undefined = history[history.length - 1];
  const results = useMemo(() => (cur ? verify(cur) : []), [cur]);
  const sum = summarize(results);
  /** A change is being made or revised: the owner waits. A change that is only being checked and deployed after approval does not hold them back. */
  const changeRunning = site && changeMsgs(st).some(isMaking);
  /** Any change still busy on the worker, including the checks and deploy after approval: keep following it so the card updates. */
  const changeOpen = site && changeMsgs(st).some(isOpen);
  /** Once the site is live, the chat asks what to change instead of interviewing. */
  /** A change waiting in its preview: what the owner types now is a revision of it. */
  const reviewing = site ? changeMsgs(st).find((c) => c.status === "review") : undefined;
  const editing = site && siteIsLive(st) && !changeRunning;
  const busy = phase === "build" || phase === "verify" || pending || changeRunning;
  const canPublish = phase === "iterate" && Boolean(cur) && sum.fail === 0;

  /** Change the state in the browser and mark it for saving (iterate phase only). */
  const edit = useCallback((fn: (s: WorkspaceState) => WorkspaceState) => {
    dirty.current = true;
    setSt(fn);
  }, []);

  /** Website projects: queue the build for the worker, then watch it in the side pane. */
  const startBuild = useCallback(async (mode?: "publish") => {
    if (starting) return;
    setStarting(true);
    try {
      const r = await fetch(`/api/projects/${projectId}/build`, {
        method: "POST",
        ...(mode ? { headers: { "content-type": "application/json" }, body: JSON.stringify({ mode }) } : {}),
      });
      const j = (await r.json().catch(() => ({}))) as { state?: WorkspaceState; error?: string };
      if (r.ok && j.state) {
        setSt(j.state);
        setPane("preview");
      } else {
        setSt((s) => pushMsg(s, { kind: "bot", text: j.error ?? "I couldn't start the build. Try again in a moment." }));
      }
    } catch {
      setSt((s) => pushMsg(s, { kind: "bot", text: "I couldn't reach the server just now. Try again in a moment." }));
    } finally {
      setStarting(false);
    }
  }, [projectId, starting]);

  // While a build runs on the worker, follow it. This also resumes after the tab was closed.
  useEffect(() => {
    if (phase !== "build" && phase !== "verify" && !changeOpen) return;
    const t = setInterval(async () => {
      try {
        const r = await fetch(`/api/projects/${projectId}`, { cache: "no-store" });
        if (r.ok) setSt((await r.json()).state as WorkspaceState);
      } catch {
        /* try again on the next tick */
      }
    }, 1000);
    return () => clearInterval(t);
  }, [phase, projectId, changeOpen]);

  // APP-49: once a showcase brief is saved at review, and each time it changes, the server writes the design brief in the
  // background. Nothing is shown and nothing waits on it; the server skips a brief it already has.
  const siteBrief = st.site?.brief as { site?: { kind?: string } } | undefined;
  const reviewBrief = phase === "summary" && (siteBrief?.site?.kind === "product-showcase" || siteBrief?.site?.kind === "saas-showcase") ? JSON.stringify(siteBrief) : null;
  useEffect(() => {
    if (!reviewBrief) return;
    void fetch(`/api/projects/${projectId}/design-brief`, { method: "POST" }).catch(() => {});
  }, [reviewBrief, projectId]);

  // Save iterate-phase changes shortly after they happen.
  useEffect(() => {
    if (phase !== "iterate" || !dirty.current) return;
    const t = setTimeout(() => {
      dirty.current = false;
      void fetch(`/api/projects/${projectId}/state`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(st),
      });
    }, 300);
    return () => clearTimeout(t);
  }, [st, phase, projectId]);

  // Leaving the page right after a change still saves it.
  const latest = useRef(st);
  useEffect(() => {
    latest.current = st;
  }, [st]);
  useEffect(() => {
    const flush = () => {
      if (!dirty.current || latest.current.phase !== "iterate") return;
      dirty.current = false;
      void fetch(`/api/projects/${projectId}/state`, {
        method: "PUT",
        keepalive: true,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(latest.current),
      });
    };
    const onHide = () => document.visibilityState === "hidden" && flush();
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [projectId]);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs.length, buildStep, pending]);

  async function serverTurn(text: string) {
    setPending(true);
    setSt((s) => pushMsg(s, { kind: "user", text }));
    try {
      const r = await fetch(`/api/projects/${projectId}/turn`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "Request failed");
      setSt(j.state as WorkspaceState);
      setPane("chat");
    } catch {
      setSt((s) => pushMsg(s, { kind: "bot", text: "I couldn't reach the server just now. Try sending that again." }));
    } finally {
      setPending(false);
    }
  }

  /** A restaurant with a saved brief that is not built yet can take its menu from a spreadsheet (.csv or .xlsx). */
  const canMenuFile = (st.site?.brief as { site?: { kind?: string } } | undefined)?.site?.kind === "local-business" && !st.site?.build && !editing;

  async function sendMenuFile(files: FileList | null) {
    const f = files?.[0];
    if (sheetRef.current) sheetRef.current.value = "";
    if (!f) return;
    setPending(true);
    try {
      const form = new FormData();
      form.append("file", f);
      const r = await fetch(`/api/projects/${projectId}/menu-file`, { method: "POST", body: form });
      const j = await r.json().catch(() => ({}));
      if (r.ok) setSt(j.state as WorkspaceState);
      else setSt((s) => pushMsg(s, { kind: "bot", text: j.error ?? "I could not read that file. Try again in a moment." }));
      setPane("chat");
    } catch {
      setSt((s) => pushMsg(s, { kind: "bot", text: "I couldn't reach the server just now. Try attaching it again." }));
    } finally {
      setPending(false);
    }
  }

  /** Changes to the live site: propose (text), then confirm or cancel with the buttons on the card. */
  async function changeAction(body: ChangeAction) {
    setPending(true);
    try {
      const r = await fetch(`/api/projects/${projectId}/change`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = await r.json();
      if (r.ok) setSt(j.state as WorkspaceState);
      else setSt((s) => pushMsg(s, { kind: "bot", text: j.error ?? "I couldn't start that change. Try again in a moment." }));
      setPane("chat");
    } catch {
      setSt((s) => pushMsg(s, { kind: "bot", text: "I couldn't reach the server just now. Try sending that again." }));
    } finally {
      setPending(false);
    }
  }

  async function attachFiles(files: FileList | null) {
    const list = Array.from(files ?? []).slice(0, 3 - attached.length);
    if (!list.length) return;
    setUploading(true);
    setUploadError("");
    for (const file of list) {
      const form = new FormData();
      form.append("file", file);
      try {
        const r = await fetch(`/api/projects/${projectId}/assets`, { method: "POST", body: form });
        const j = await r.json().catch(() => ({}));
        if (r.ok && j.id) setAttached((a) => [...a, { id: j.id as string, name: String(j.name ?? file.name) }]);
        else setUploadError(j.error ?? "I could not attach that picture.");
      } catch {
        setUploadError("I couldn't reach the server just now. Try attaching it again.");
      }
    }
    setUploading(false);
    if (fileRef.current) fileRef.current.value = "";
  }

  function send(raw: string) {
    const text = raw.trim();
    if (!text || busy) return;
    setInput("");
    if (site && siteIsLive(st)) {
      // Show the message at once. The server's state replaces this when the reply (or the change card) comes back,
      // and it holds the same message, so it is never shown twice.
      // A question (with no picture attached) goes to Scout to answer, and the preview keeps waiting.
      const asking = isQuestion(text) && !attached.length;
      const revising = reviewing && !asking && (reviewing.revisions ?? 0) < MAX_REVISIONS;
      // An adjustment is shown on its change card, not as a chat message after it.
      if (!revising) setSt((s) => pushMsg(s, { kind: "user", text }));
      setPane("chat");
      const assetIds = attached.map((a) => a.id);
      setAttached([]);
      setUploadError("");
      const extra = assetIds.length ? { assetIds } : {};
      // A preview is waiting: what is typed now adjusts that change instead of starting a new one (a question is answered instead).
      if (reviewing && revising) void changeAction({ revise: reviewing.id, text, ...extra });
      else void changeAction({ text, ...extra });
      return;
    }
    if (phase === "iterate" && !/^\s*(start over|reset)\b/i.test(text)) {
      edit((s) => iterateTurn(s, text));
      setPane("chat");
      return;
    }
    void serverTurn(text);
  }

  function undo() {
    edit(undoState);
  }

  /** The server takes at most this many characters per message. Past it the box turns red and nothing is sent. */
  const MAX_CHARS = 2000;
  const overBy = input.length - MAX_CHARS;

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (overBy > 0) return;
    send(input);
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (overBy > 0) return;
      send(input);
    }
  }

  /** "I've saved it": the server removes the password from the saved message. */
  async function ackPassword() {
    try {
      const r = await fetch(`/api/projects/${projectId}/ack-password`, { method: "POST" });
      if (r.ok) setSt(((await r.json()) as { state: WorkspaceState }).state);
    } catch {
      /* the button stays; try again */
    }
  }

  const closePublish = useCallback(() => {
    setPublishOpen(false);
    publishBtn.current?.focus();
  }, []);

  async function requestPublish(email: string, role: string): Promise<string | null> {
    try {
      const r = await fetch(`/api/projects/${projectId}/publish`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, role }),
      });
      if (!r.ok) return (await r.json().catch(() => ({}))).error ?? "That didn't go through. Try again.";
      setSentTo(email);
      edit((s) => ({ ...s, published: true }));
      return null;
    } catch {
      return "That didn't go through. Try again.";
    }
  }

  const states: StepState[] = [
    phase === "idle" || phase === "intake" || phase === "summary" || phase === "build" ? "active" : "done",
    phase === "verify" ? "active" : phase === "iterate" ? "done" : "todo",
    published ? "done" : phase === "iterate" && !publishOpen ? "active" : "todo",
    published ? "done" : publishOpen ? "active" : "todo",
  ];

  const lastMsg = msgs[msgs.length - 1];
  const qOptions = lastMsg?.kind === "bot" && lastMsg.free ? lastMsg.options ?? [] : optionsFor(st.qid);
  const chips: { label: string; send?: string; fill?: string }[] =
    site
      ? []
      : phase === "intake"
      ? [...qOptions.map((o) => ({ label: o, send: o })), { label: "Just build it", send: "just build it" }]
      : phase === "summary"
        ? [{ label: "Build it", send: "build it" }, { label: "Change the name", send: "change the name" }, { label: "Change the look", send: "change the look" }]
        : phase === "iterate"
          ? SUGGESTIONS
          : [];

  const lastSummaryId = [...msgs].reverse().find((m) => m.kind === "summary")?.id;
  const lastRecapId = [...msgs].reverse().find((m) => m.kind === "recap")?.id;
  const lastChangeId = [...msgs].reverse().find((m) => m.kind === "change")?.id;

  const back: ReactNode = (
    <span className="flex items-center gap-2 text-sm text-foreground/80 hover:text-foreground">
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M15 6l-6 6 6 6" />
      </svg>
      Your projects
    </span>
  );

  return (
    <div className="flex h-[100dvh] min-h-[40rem] flex-col bg-background text-foreground">
      <h1 className="sr-only">{site ? "Website builder" : "Store builder"}</h1>

      <header className={site ? "grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 px-4 py-3 md:grid-cols-[1fr_auto_1fr]" : "flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3"}>
        <a href={homeHref} className={`justify-self-start rounded-lg ${focusRing}`}>
          {back}
        </a>
        <div className={site ? "order-last col-span-2 flex justify-center md:order-none md:col-span-1" : "order-last flex w-full justify-center md:order-none md:w-auto"}>
          {site ? (
            <ProjectProgress
              name={(st.site?.brief as { site?: { name?: string } } | undefined)?.site?.name || title || "New website"}
              progress={siteProgress(st)}
            />
          ) : (
            <Stepper states={states} />
          )}
        </div>
        <div className="flex items-center gap-3 justify-self-end">
          <a
            href={DOCS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={`rounded-lg px-2 py-1.5 text-sm text-foreground/75 transition-colors hover:text-foreground ${focusRing}`}
          >
            Help
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
          <button
            ref={publishBtn}
            hidden={site}
            type="button"
            disabled={!canPublish}
            onClick={() => setPublishOpen(true)}
            title={!cur ? "Describe your store first" : sum.fail > 0 ? `Fix ${sum.fail} ${sum.fail === 1 ? "issue" : "issues"} first` : undefined}
            className={`rounded-xl bg-foreground px-4 py-2 text-sm text-background transition-opacity disabled:cursor-not-allowed disabled:opacity-35 ${focusRing}`}
          >
            Publish
          </button>
        </div>
      </header>

      {/* Phone only: switch between the two panels */}
      <div role="tablist" aria-label="Panels" className="mx-4 mb-3 inline-flex self-start rounded-full bg-foreground/[0.06] p-1 lg:hidden">
        {(["chat", "preview"] as const).map((p) => (
          <button
            key={p}
            role="tab"
            type="button"
            aria-selected={pane === p}
            onClick={() => setPane(p)}
            className={`rounded-full px-4 py-1.5 text-sm capitalize ${focusRing} ${pane === p ? "bg-white shadow-sm" : "text-foreground/72"}`}
          >
            {p}
          </button>
        ))}
      </div>

      <div className={`grid min-h-0 flex-1 gap-3 px-3 pb-3 ${expanded ? "lg:grid-cols-[minmax(0,3fr)_minmax(0,1fr)]" : "lg:grid-cols-[minmax(340px,430px)_minmax(0,1fr)]"}`}>
        {site ? (
          <SitePane st={st} projectId={projectId} busy={busy} visible={pane === "preview"} onBuild={startBuild} starting={starting} admin={admin} />
        ) : (
          <>
        <section aria-label="Store preview" className={`${pane === "preview" ? "flex" : "hidden"} relative min-h-0 flex-col overflow-hidden rounded-3xl border border-foreground/10 bg-white lg:flex`}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-foreground/10 px-4 py-2.5">
            <p className="flex items-center gap-2 text-sm text-foreground/72">
              Preview
              {cur && (
                <span className="rounded-full bg-foreground/[0.06] px-2 py-0.5 text-xs text-foreground" data-testid="version">
                  v{history.length}
                </span>
              )}
            </p>
            <div className="flex items-center gap-2">
              {cur && (
                <button
                  type="button"
                  aria-expanded={checksOpen}
                  onClick={() => setChecksOpen((o) => !o)}
                  className={`rounded-full border border-foreground/15 px-3 py-1 text-xs text-foreground/88 hover:border-foreground/50 ${focusRing}`}
                >
                  <span className="sr-only">Checks: </span>
                  <Summary results={results} />
                </button>
              )}
              <div role="group" aria-label="Preview size" className="inline-flex rounded-full bg-foreground/[0.06] p-0.5">
                {(["desktop", "phone"] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={device === d}
                    onClick={() => setDevice(d)}
                    className={`rounded-full px-3 py-1 text-xs capitalize ${focusRing} ${device === d ? "bg-white shadow-sm" : "text-foreground/72"}`}
                  >
                    {d}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto bg-foreground/[0.04]">
            {cur ? (
              device === "desktop" ? (
                <StorePreview config={cur} />
              ) : (
                <div data-testid="phone-frame" className="mx-auto my-4 w-[390px] max-w-[calc(100%-2rem)] overflow-hidden rounded-3xl border border-foreground/15 bg-white shadow-sm">
                  <StorePreview config={cur} />
                </div>
              )
            ) : (
              <div className="grid h-full min-h-48 place-items-center p-6 text-center text-sm text-foreground/60">
                {busy ? "Drawing your store…" : "Your store appears here."}
              </div>
            )}
          </div>

          {checksOpen && cur && (
            <div className="absolute inset-x-0 bottom-0 max-h-[65%] overflow-y-auto border-t border-foreground/10 bg-white p-4 shadow-[0_-12px_28px_rgba(0,0,0,0.08)]">
              <div className="mb-3 flex items-center justify-between">
                <p className="text-sm text-foreground">
                  Checks: <Summary results={results} />
                </p>
                <button type="button" onClick={() => setChecksOpen(false)} className={`rounded-lg px-2 py-1 text-xs text-foreground/80 hover:text-foreground ${focusRing}`}>
                  Close
                </button>
              </div>
              <ChecksList results={results} />
            </div>
          )}
        </section>
          </>
        )}

        {/* Chat: first on wide screens (Scout on the left, the preview on the right); one pane at a time on phones. */}
        <section aria-label="Chat" className={`${pane === "chat" ? "flex" : "hidden"} min-h-0 flex-col lg:order-first overflow-hidden rounded-3xl border border-foreground/10 bg-white lg:flex`}>
          <div className="hidden items-center justify-between border-b border-foreground/10 px-4 py-2 lg:flex">
            <p className="text-sm text-foreground/72">Chat with {AGENT_NAME}</p>
            <button
              type="button"
              onClick={toggleExpanded}
              aria-pressed={expanded}
              aria-label={expanded ? "Make chat smaller" : "Make chat larger"}
              title={expanded ? "Make chat smaller" : "Make chat larger"}
              className={`grid h-8 w-8 place-items-center rounded-lg text-foreground/72 hover:bg-foreground/[0.06] hover:text-foreground ${focusRing}`}
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d={expanded ? "M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" : "M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"} />
              </svg>
            </button>
          </div>
          <div ref={logRef} role="log" aria-live="polite" className="min-h-0 flex-1 overflow-y-auto p-4">
            <div className={`space-y-4 ${column}`}>
            {msgs.map((m, idx) => {
              switch (m.kind) {
                case "user":
                  return (
                    <div key={m.id} className="flex justify-end">
                      <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-none bg-foreground px-3.5 py-2 text-md text-background">{m.text}</p>
                    </div>
                  );
                case "bot": {
                  // Website interview messages carry what Scout understood and the question apart (APP-45). Older messages only have text.
                  const main = m.question ?? m.text;
                  const plan = site ? parsePlan(main) : null;
                  // Scout's review (and short updates to it) as a card. The text itself is unchanged.
                  const review = site && !plan ? parseReview(main) : null;
                  const latest = m.id === msgs[msgs.length - 1]?.id && !busy;
                  return (
                    <div key={m.id} className="max-w-[92%]">
                      {msgs[idx - 1]?.kind !== "bot" && <AgentLabel />}
                      {m.understood && (
                        <div className="mb-2.5 rounded-xl border border-foreground/10 bg-foreground/[0.03] px-3 py-2" data-testid="understood">
                          <p className="text-xs font-medium text-foreground/65">What I understood</p>
                          <p className="mt-0.5 whitespace-pre-wrap text-md text-foreground/88">{boldText(m.understood)}</p>
                        </div>
                      )}
                      {plan ? (
                        <>
                          {plan.before && <p className="whitespace-pre-wrap text-md text-foreground">{boldText(plan.before)}</p>}
                          <PlanCard plan={plan} active={m.id === msgs[msgs.length - 1]?.id && !busy} onSend={(t) => send(t)} />
                          {plan.after && <p className="mt-2 whitespace-pre-wrap text-md text-foreground">{boldText(plan.after)}</p>}
                        </>
                      ) : review ? (
                        <>
                          {review.before && <p className="whitespace-pre-wrap text-md text-foreground">{boldText(review.before)}</p>}
                          <ReviewCard review={review} active={latest && (phase === "intake" || phase === "summary")} onSend={(t) => send(t)} />
                          {review.after && <p className="mt-2 whitespace-pre-wrap text-md text-foreground" data-testid={m.question ? "question" : undefined}>{boldText(review.after)}</p>}
                        </>
                      ) : (
                        <p className="whitespace-pre-wrap text-md text-foreground" data-testid={m.question ? "question" : undefined}>{boldText(main)}</p>
                      )}
                      {m.parts && m.parts.length > 0 && (
                        <ul className="mt-1.5 space-y-1" data-testid="question-parts">
                          {m.parts.map((part, i) => (
                            <li key={i} className="flex gap-2 text-md text-foreground">
                              <span className="select-none text-foreground/40" aria-hidden="true">•</span>
                              <span className="min-w-0">{boldText(part)}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                      {m.hint && <p className="mt-0.5 text-xs leading-relaxed text-foreground/65">{m.hint}</p>}
                      {m.palette && m.id === msgs[msgs.length - 1]?.id && phase === "intake" && (
                        <div className="mt-2 flex flex-wrap gap-2" data-testid="palette">
                          {m.palette.map((name) => (
                            <button
                              key={name}
                              type="button"
                              onClick={() => send(name)}
                              className={`flex w-[72px] flex-col items-center gap-1.5 rounded-xl border border-foreground/10 bg-white px-2 py-2.5 text-xs capitalize text-foreground hover:border-foreground/30 ${focusRing}`}
                            >
                              <span className="h-9 w-9 rounded-full" style={{ background: accentHex(name) ?? "#999" }} aria-hidden="true" />
                              {name}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                }
                case "site_ready":
                  return (
                    <div key={m.id}>
                      <AgentLabel />
                      <SiteReadyCard
                        name={m.name}
                        url={m.url}
                        adminUrl={m.adminUrl}
                        ownerEmail={m.ownerEmail}
                        password={m.password}
                        checks={m.checks}
                        onSaved={ackPassword}
                      />
                    </div>
                  );
                case "site_change":
                  return (
                    <div key={m.id}>
                      <AgentLabel />
                      <SiteChangeCard
                        msg={m}
                        projectId={projectId}
                        siteUrl={st.site?.build?.url}
                        busy={busy}
                        onAction={(body) => void changeAction(body)}
                      />
                    </div>
                  );
                case "recap":
                  // Only the latest recap is shown, so the chat does not repeat itself.
                  if (m.id !== lastRecapId || phase !== "intake") return null;
                  return (
                    <div key={m.id} className="max-w-[92%] rounded-2xl bg-foreground/[0.04] px-3 py-2.5" data-testid="recap">
                      <p className="text-xs text-foreground/72">What I know so far</p>
                      <ul className="mt-1 space-y-0.5 text-sm leading-relaxed text-foreground">
                        {m.items.map((it) => (
                          <li key={it.label}>
                            <span className="text-foreground/72">{it.label}:</span> {it.value}
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                case "summary": {
                  const s = m.data;
                  const live = phase === "summary" && m.id === lastSummaryId;
                  return (
                    <div key={m.id} className="space-y-3 rounded-2xl border border-foreground/10 p-3" data-testid="brief-summary">
                      <p className="text-sm text-foreground">What I'll build for {s.title}</p>
                      <SummarySection label="Your store" items={s.build} />
                      {s.notYet.length > 0 && <SummarySection label="Not available yet" items={s.notYet.map((n) => `${n.label}. ${n.note}`)} />}
                      <SummarySection label="What I'm assuming" items={s.assume} />
                      <SummarySection label="What I need from you" items={s.need} />
                      <SummarySection label="Worth knowing" items={s.flags} />
                      {live && (
                        <button type="button" onClick={() => send("build it")} className={`rounded-xl bg-foreground px-4 py-2 text-sm text-background ${focusRing}`}>
                          Build it
                        </button>
                      )}
                    </div>
                  );
                }
                case "build":
                  return <BuildCard key={m.id} step={buildStep} />;
                case "checks":
                  return (
                    <div key={m.id} className="rounded-2xl border border-foreground/10 p-3">
                      <p className="mb-3 text-sm text-foreground">
                        Checks: <Summary results={m.results} />
                      </p>
                      <ChecksList results={m.results} />
                      <p className="mt-3 text-xs text-foreground/65">Ask for a change below. I'll re-run these after each one.</p>
                    </div>
                  );
                case "change": {
                  const bad = m.results.filter((c) => c.status === "fail");
                  return (
                    <div key={m.id} className="rounded-2xl border border-foreground/10 p-3">
                      <div className="flex items-center justify-between gap-3">
                        <p className="text-sm text-foreground">Version {m.version}</p>
                        <p className="text-xs text-foreground/72">
                          Checks: <Summary results={m.results} />
                        </p>
                      </div>
                      <ul className="mt-2 space-y-1 text-sm text-foreground/88">
                        {m.lines.map((l) => (
                          <li key={l}>{l}</li>
                        ))}
                      </ul>
                      {bad.length > 0 && (
                        <div className="mt-3 border-t border-foreground/10 pt-3">
                          <ChecksList results={bad} />
                        </div>
                      )}
                      {m.id === lastChangeId && history.length > 1 && (
                        <button type="button" onClick={undo} className={`mt-3 rounded-lg border border-foreground/20 px-3 py-1 text-xs hover:border-foreground ${focusRing}`}>
                          Undo
                        </button>
                      )}
                    </div>
                  );
                }
              }
            })}
            {pending && phase !== "build" && phase !== "verify" && <Typing />}
            {phase === "build" && (
              <p className="text-xs leading-relaxed text-foreground/65" data-testid="step-away">
                This takes a minute or so. You can close this tab. The build keeps running, and your project will be waiting in Your projects.
              </p>
            )}
            </div>
          </div>

          {chips.length > 0 && (
            <div className="border-t border-foreground/10 px-3 pt-3">
            <div className={`flex flex-wrap gap-2 ${column}`}>
              {chips.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => {
                    if (s.send) send(s.send);
                    else {
                      setInput(s.fill ?? "");
                      inputRef.current?.focus();
                    }
                  }}
                  className={`rounded-full border border-foreground/15 px-3 py-1 text-xs text-foreground/88 transition-colors hover:border-foreground/50 hover:text-foreground ${focusRing}`}
                >
                  {s.label}
                </button>
              ))}
            </div>
            </div>
          )}

          <form onSubmit={onSubmit} className="p-3">
            <div
              className={`mx-auto w-full cursor-text rounded-2xl border bg-white transition-colors ${overBy > 0 ? "border-red-600 focus-within:border-red-600" : "border-foreground/15 focus-within:border-foreground/50"} ${expanded ? "lg:max-w-[640px]" : ""}`}
              onClick={(e) => {
                if (!(e.target as HTMLElement).closest("button")) inputRef.current?.focus();
              }}
            >
              <label htmlFor="builder-input" className="sr-only">
                {phase === "intake" || site ? "Your answer" : cur ? "Ask for a change" : "Describe your store"}
              </label>
              <textarea
                id="builder-input"
                ref={inputRef}
                rows={1}
                value={input}
                disabled={busy}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={onKey}
                placeholder={busy ? (changeRunning ? "Making your change…" : "Working on it…") : editing ? (reviewing ? "Adjust the change, ask a question, or press Approve…" : "Tell me what to change on your site…") : site ? "Type your answer…" : phase === "intake" ? "Type your answer…" : phase === "summary" ? "Say “build it” or what to change…" : cur ? "Ask for a change…" : "Describe your store…"}
                className="field-sizing-content block max-h-48 min-h-12 w-full resize-none bg-transparent px-4 pb-1 pt-3 text-base leading-snug outline-none placeholder:text-foreground/40 disabled:opacity-60"
              />
              {(attached.length > 0 || uploading || uploadError) && (
                <div className="flex flex-wrap items-center gap-2 px-3 pb-1">
                  {attached.map((a) => (
                    <span key={a.id} className="flex items-center gap-2 rounded-lg border border-foreground/15 py-1 pl-1 pr-2 text-xs">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={`/api/projects/${projectId}/assets/${a.id}`} alt="" className="h-8 w-8 rounded object-cover" />
                      <span className="max-w-40 truncate">{a.name}</span>
                      <button type="button" aria-label={`Remove ${a.name}`} onClick={() => setAttached((x) => x.filter((y) => y.id !== a.id))} className={`text-foreground/60 hover:text-foreground ${focusRing}`}>
                        ×
                      </button>
                    </span>
                  ))}
                  {uploading && <span className="text-xs text-foreground/72">Attaching…</span>}
                  {uploadError && (
                    <span role="alert" className="text-xs text-red-700">
                      {uploadError}
                    </span>
                  )}
                </div>
              )}
              <div className="flex items-center justify-between px-2 pb-2">
                <div className="flex items-center gap-0.5">
                  <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => void attachFiles(e.target.files)} />
                  <button
                    type="button"
                    disabled={!editing || busy || uploading || attached.length >= 3}
                    onClick={() => fileRef.current?.click()}
                    title={editing ? "Attach a picture (JPG, PNG or WebP, up to 3 MB)" : "You can attach pictures once your site is live"}
                    aria-label="Attach a picture"
                    className={`grid h-8 w-8 place-items-center rounded-lg ${editing && !busy && !uploading && attached.length < 3 ? "text-foreground/72 hover:bg-foreground/5" : "text-foreground/30"} ${focusRing}`}
                  >
                    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
                    </svg>
                  </button>
                  {canMenuFile && (
                    <>
                      <input ref={sheetRef} type="file" accept=".csv,.tsv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={(e) => void sendMenuFile(e.target.files)} />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => sheetRef.current?.click()}
                        title="Add your menu from a spreadsheet (.csv or .xlsx). Columns: Section, Dish, Price, Description"
                        aria-label="Add your menu from a spreadsheet"
                        className={`grid h-8 w-8 place-items-center rounded-lg ${busy ? "text-foreground/30" : "text-foreground/72 hover:bg-foreground/5"} ${focusRing}`}
                      >
                        <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <rect x="3" y="4" width="18" height="16" rx="2" />
                          <path d="M3 10h18M3 15h18M9 4v16" />
                        </svg>
                      </button>
                    </>
                  )}
                  <button type="button" disabled title="Talk instead of typing (coming soon)" aria-label="Talk instead of typing (coming soon)" className="grid h-8 w-8 place-items-center rounded-lg text-foreground/30">
                    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3zM19 10v2a7 7 0 0 1-14 0v-2M12 19v3" />
                    </svg>
                  </button>
                </div>
                {overBy > 0 && (
                  <p role="alert" className="mr-2 ml-auto text-xs text-red-700">
                    {overBy.toLocaleString()} over the {MAX_CHARS.toLocaleString()} character limit. Shorten it, or send it in two parts.
                  </p>
                )}
                <button
                  type="submit"
                  disabled={busy || !input.trim() || overBy > 0}
                  aria-label="Send"
                  className={`grid h-9 w-9 shrink-0 place-items-center rounded-full bg-foreground text-background transition-opacity disabled:opacity-30 ${focusRing}`}
                >
                  <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 19V5M6 11l6-6 6 6" />
                  </svg>
                </button>
              </div>
            </div>
          </form>
        </section>
      </div>

      {publishOpen && cur && (
        <PublishDialog config={cur} note={publishNote} done={Boolean(sentTo)} email={sentTo} onClose={closePublish} onSubmit={requestPublish} />
      )}
    </div>
  );
}
