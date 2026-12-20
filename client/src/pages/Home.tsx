import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import {
  ArrowRight,
  BookOpenCheck,
  CheckCircle2,
  CircleDashed,
  Copy,
  Download,
  FileText,
  Loader2,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
} from "lucide-react";
import Backdrop from "@/components/Backdrop";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import ReportView from "@/components/ReportView";
import { api, ApiError, makeIdempotencyKey, type ConfigResponse, type PurchaseStatusResponse } from "@/lib/api";
import { formatDuration, formatEta, formatNumber } from "@/lib/format";
import { useToast } from "@/hooks/use-toast";
import type {
  GenerationStatus,
  ReportRequest,
  ResearchReport,
  VerificationLevel,
  VerificationStatus,
} from "@shared/research";

const FORM_KEY = "dd.lastRequest.v2";

interface FormState {
  topic: string;
  wordCount: number;
  additionalRequirements: string;
  includeReferences: boolean;
  enableFactVerification: boolean;
  verificationLevel: VerificationLevel;
}

const DEFAULT_FORM: FormState = {
  topic: "",
  wordCount: 1500,
  additionalRequirements: "",
  includeReferences: true,
  enableFactVerification: true,
  verificationLevel: "medium",
};

const WORD_PRESETS = [800, 1500, 2500, 4000, 8000];

const EXAMPLES = [
  "How do solid-state batteries compare with lithium-ion for grid storage?",
  "What does the evidence say about four-day work weeks and productivity?",
  "A practical history of how mRNA vaccines were developed",
  "Why do some cities cool faster at night than others?",
  "The economics of open-source software maintainership",
  "How does CRISPR gene editing actually work, step by step?",
];

const VERIFICATION_LEVELS: { value: VerificationLevel; label: string; hint: string }[] = [
  { value: "low", label: "Quick", hint: "Checks the top claims against a few sources" },
  { value: "medium", label: "Standard", hint: "Balanced depth and speed" },
  { value: "high", label: "Thorough", hint: "More claims checked against more sources" },
];

function loadSavedForm(): FormState {
  try {
    const raw = window.localStorage.getItem(FORM_KEY);
    if (!raw) return DEFAULT_FORM;
    const parsed = JSON.parse(raw) as Partial<FormState>;
    const level: VerificationLevel =
      parsed.verificationLevel === "low" || parsed.verificationLevel === "medium" || parsed.verificationLevel === "high"
        ? parsed.verificationLevel
        : "medium";
    return {
      topic: typeof parsed.topic === "string" ? parsed.topic.slice(0, 300) : "",
      wordCount:
        typeof parsed.wordCount === "number" && Number.isFinite(parsed.wordCount)
          ? Math.min(10000, Math.max(500, Math.round(parsed.wordCount)))
          : 1500,
      additionalRequirements: typeof parsed.additionalRequirements === "string" ? parsed.additionalRequirements.slice(0, 2000) : "",
      includeReferences: typeof parsed.includeReferences === "boolean" ? parsed.includeReferences : true,
      enableFactVerification: typeof parsed.enableFactVerification === "boolean" ? parsed.enableFactVerification : true,
      verificationLevel: level,
    };
  } catch {
    return DEFAULT_FORM;
  }
}

function saveForm(form: FormState): void {
  try {
    window.localStorage.setItem(FORM_KEY, JSON.stringify(form));
  } catch {
    /* non-critical */
  }
}

type Phase = "idle" | "generating" | "complete" | "error";

export default function Home() {
  const [, navigate] = useLocation();
  const { toast } = useToast();

  const [config, setConfig] = useState<ConfigResponse | null>(null);
  const [purchase, setPurchase] = useState<PurchaseStatusResponse | null>(null);
  const [form, setForm] = useState<FormState>(() => (typeof window === "undefined" ? DEFAULT_FORM : loadSavedForm()));
  const [errors, setErrors] = useState<Record<string, string>>({});

  const [phase, setPhase] = useState<Phase>("idle");
  const [status, setStatus] = useState<GenerationStatus | null>(null);
  const [report, setReport] = useState<ResearchReport | null>(null);
  const [verification, setVerification] = useState<VerificationStatus | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const idempotencyRef = useRef<string | null>(null);
  const pollAbortRef = useRef<AbortController | null>(null);
  const topicRef = useRef<HTMLTextAreaElement>(null);
  const reportHeadingRef = useRef<HTMLHeadingElement>(null);
  const stageStartRef = useRef<{ stage: string; at: number }>({ stage: "initializing", at: Date.now() });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [cfg, pur] = await Promise.all([api.config(), api.purchaseStatus()]);
        if (cancelled) return;
        setConfig(cfg);
        setPurchase(pur);
      } catch {
        if (!cancelled) {
          toast({ title: "Could not reach DeepDiver", description: "Check your connection and reload the page.", variant: "error" });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [toast]);

  useEffect(() => {
    if (phase === "complete" && reportHeadingRef.current) {
      reportHeadingRef.current.focus({ preventScroll: true });
    }
  }, [phase]);

  useEffect(() => () => pollAbortRef.current?.abort(), []);

  const requiresPayment = Boolean(config?.paymentsEnabled && purchase && !purchase.purchased && !purchase.freeAccess);

  const bounds = useMemo(
    () => ({
      minWords: config?.limits.minWords ?? 500,
      maxWords: config?.limits.maxWords ?? 10000,
      maxTopic: config?.limits.maxTopicChars ?? 300,
      maxAdditional: config?.limits.maxAdditionalChars ?? 2000,
    }),
    [config],
  );

  const validate = useCallback((): boolean => {
    const next: Record<string, string> = {};
    const topic = form.topic.trim();
    if (topic.length < 3) next.topic = "Enter a topic or question of at least 3 characters.";
    else if (topic.length > bounds.maxTopic) next.topic = `Keep the topic under ${bounds.maxTopic} characters.`;
    if (!Number.isFinite(form.wordCount) || form.wordCount < bounds.minWords || form.wordCount > bounds.maxWords) {
      next.wordCount = `Choose between ${formatNumber(bounds.minWords)} and ${formatNumber(bounds.maxWords)} words.`;
    }
    if (form.additionalRequirements.length > bounds.maxAdditional) {
      next.additionalRequirements = `Keep additional requirements under ${bounds.maxAdditional} characters.`;
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  }, [form, bounds]);

  const pollUntilDone = useCallback(async (sid: string) => {
    pollAbortRef.current?.abort();
    const controller = new AbortController();
    pollAbortRef.current = controller;
    let delay = 700;
    const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

    try {
      for (let attempt = 0; attempt < 400; attempt++) {
        const { status: s } = await api.researchStatus(sid, controller.signal);
        if (s.stage !== stageStartRef.current.stage) {
          stageStartRef.current = { stage: s.stage, at: Date.now() };
        }
        setStatus(s);

        if (s.status === "completed") {
          const [{ content }, ver] = await Promise.all([
            api.researchReport(sid, controller.signal),
            api.verificationStatus(sid, controller.signal).catch(() => ({ verification: null as VerificationStatus | null })),
          ]);
          setReport(content);
          setVerification(ver.verification);
          setPhase("complete");
          idempotencyRef.current = null;
          return;
        }
        if (s.status === "failed" || s.status === "cancelled") {
          setPhase("error");
          setErrorMessage(s.error || "The research run did not finish. Please try again.");
          idempotencyRef.current = null;
          return;
        }
        try {
          const ver = await api.verificationStatus(sid, controller.signal);
          if (ver.verification && ver.verification.status !== "unavailable") setVerification(ver.verification);
        } catch {
          /* verification status is best-effort while running */
        }
        delay = Math.min(delay + 250, 1800);
        await sleep(delay);
      }
      setPhase("error");
      setErrorMessage("This is taking longer than expected. Try again, or shorten the report.");
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      setPhase("error");
      setErrorMessage(err instanceof ApiError ? err.message : "Lost connection while generating.");
    }
  }, []);

  const startGeneration = useCallback(async () => {
    if (!validate()) {
      topicRef.current?.focus();
      return;
    }
    saveForm(form);
    setPhase("generating");
    setReport(null);
    setVerification(null);
    setStatus(null);
    setErrorMessage(null);
    stageStartRef.current = { stage: "initializing", at: Date.now() };
    if (!idempotencyRef.current) idempotencyRef.current = makeIdempotencyKey();

    const payload: ReportRequest = {
      topic: form.topic.trim(),
      wordCount: Math.round(form.wordCount),
      additionalRequirements: form.additionalRequirements.trim() || undefined,
      includeReferences: form.includeReferences,
      enableFactVerification: form.enableFactVerification,
      verificationLevel: form.verificationLevel,
    };

    try {
      const res = await api.generate(payload, idempotencyRef.current);
      setStatus(res.status);
      void pollUntilDone(res.sessionId);
    } catch (err) {
      if (err instanceof ApiError && err.code === "payment_required") {
        setPhase("idle");
        toast({ title: "Unlock DeepDiver first", description: "Purchase access to start generating reports.", variant: "default" });
        navigate("/checkout");
        return;
      }
      if (err instanceof ApiError && (err.code === "validation_failed" || err.code === "bad_request")) {
        setPhase("idle");
        setErrors({ topic: err.message });
        return;
      }
      setPhase("error");
      setErrorMessage(err instanceof ApiError ? err.message : "Could not start generation.");
    }
  }, [form, navigate, pollUntilDone, toast, validate]);

  const cancelRun = useCallback(() => {
    pollAbortRef.current?.abort();
    setPhase("idle");
    setStatus(null);
    idempotencyRef.current = null;
  }, []);

  const resetAll = useCallback(() => {
    pollAbortRef.current?.abort();
    setPhase("idle");
    setStatus(null);
    setReport(null);
    setVerification(null);
    setErrorMessage(null);
    idempotencyRef.current = null;
    window.setTimeout(() => topicRef.current?.focus(), 0);
  }, []);

  const isGenerating = phase === "generating";
  const canSubmit = !isGenerating && !requiresPayment;

  return (
    <div className="relative min-h-[100dvh]">
      <Backdrop />

      <div className="safe-x safe-top relative z-10 mx-auto flex min-h-[100dvh] w-full max-w-6xl flex-col">
        <Header
          aiMode={config?.aiMode}
          paymentsEnabled={config?.paymentsEnabled}
          purchased={purchase?.purchased}
          onNewReport={phase !== "idle" ? resetAll : undefined}
        />

        <main id="main" className="flex-1 pb-8">
          {phase === "idle" && (
            <>
              <section className="mx-auto max-w-3xl pt-10 text-center sm:pt-16 animate-slide-up">
                <span className="chip chip-orchid mb-5">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  Deep research, cited and checked
                </span>
                <h1 className="text-balance font-display text-[38px] font-bold leading-[1.08] tracking-tight sm:text-[54px]">
                  Ask a hard question.
                  <br />
                  <span className="text-gradient">Get a real research report.</span>
                </h1>
                <p className="mx-auto mt-5 max-w-xl text-pretty text-[16.5px] leading-relaxed text-mist-300">
                  DeepDiver plans an outline, writes each section with citations, and checks the key claims against
                  live references — so you can read it like a briefing, not a guess.
                </p>
              </section>

              <section aria-labelledby="form-heading" className="mx-auto mt-9 max-w-3xl">
                <h2 id="form-heading" className="sr-only">
                  Report settings
                </h2>
                <form
                  className="glass animate-slide-up p-5 sm:p-7"
                  style={{ animationDelay: "80ms" }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void startGeneration();
                  }}
                  noValidate
                >
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <label htmlFor="topic" className="text-sm font-semibold text-mist-100">
                      What should we research?
                    </label>
                    <span className="text-xs tabular-nums text-mist-400">
                      {form.topic.trim().length}/{bounds.maxTopic}
                    </span>
                  </div>
                  <textarea
                    id="topic"
                    ref={topicRef}
                    value={form.topic}
                    onChange={(e) => {
                      setForm((f) => ({ ...f, topic: e.target.value }));
                      if (errors.topic) setErrors((prev) => ({ ...prev, topic: "" }));
                    }}
                    rows={3}
                    maxLength={bounds.maxTopic}
                    placeholder="e.g. How do solid-state batteries compare with lithium-ion for grid storage?"
                    className="field min-h-[96px] resize-y"
                    aria-invalid={Boolean(errors.topic)}
                    aria-describedby={errors.topic ? "topic-error" : "topic-hint"}
                    autoComplete="off"
                    spellCheck={false}
                    disabled={isGenerating}
                  />
                  {errors.topic ? (
                    <p id="topic-error" role="alert" className="mt-2 text-sm text-danger-400">
                      {errors.topic}
                    </p>
                  ) : (
                    <p id="topic-hint" className="mt-2 text-xs text-mist-400">
                      A clear question or statement of scope works best.
                    </p>
                  )}

                  <div className="mt-3 flex flex-wrap gap-2">
                    {EXAMPLES.slice(0, 4).map((ex) => (
                      <button
                        key={ex}
                        type="button"
                        disabled={isGenerating}
                        onClick={() => {
                          setForm((f) => ({ ...f, topic: ex }));
                          setErrors((prev) => ({ ...prev, topic: "" }));
                        }}
                        className="inline-flex min-h-[40px] items-center rounded-full border border-ink-600/80 bg-ink-800/50 px-3.5 py-2 text-left text-xs text-mist-300 transition-colors hover:border-mint-400/40 hover:text-mist-100 disabled:opacity-50"
                      >
                        {ex.length > 46 ? `${ex.slice(0, 46)}…` : ex}
                      </button>
                    ))}
                  </div>

                  <div className="mt-6 grid gap-5 sm:grid-cols-2">
                    <div>
                      <div className="mb-2 flex items-center justify-between">
                        <label htmlFor="words" className="text-sm font-semibold text-mist-100">
                          Target length
                        </label>
                        <output htmlFor="words" className="text-sm font-medium tabular-nums text-mint-400">
                          {formatNumber(form.wordCount)} words
                        </output>
                      </div>
                      <input
                        id="words"
                        type="range"
                        min={bounds.minWords}
                        max={bounds.maxWords}
                        step={100}
                        value={form.wordCount}
                        onChange={(e) => setForm((f) => ({ ...f, wordCount: Number(e.target.value) }))}
                        disabled={isGenerating}
                        className="h-11 w-full cursor-pointer accent-mint-400"
                        aria-valuetext={`${form.wordCount} words`}
                      />
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {WORD_PRESETS.filter((n) => n >= bounds.minWords && n <= bounds.maxWords).map((n) => (
                          <button
                            key={n}
                            type="button"
                            disabled={isGenerating}
                            onClick={() => setForm((f) => ({ ...f, wordCount: n }))}
                            aria-pressed={form.wordCount === n}
                            className={`inline-flex min-h-[40px] min-w-[48px] items-center justify-center rounded-lg px-3 text-xs font-medium tabular-nums transition-colors ${
                              form.wordCount === n ? "bg-mint-400 text-ink-950" : "bg-ink-800/70 text-mist-300 hover:text-mist-100"
                            }`}
                          >
                            {formatNumber(n)}
                          </button>
                        ))}
                      </div>
                      {errors.wordCount && (
                        <p role="alert" className="mt-2 text-sm text-danger-400">
                          {errors.wordCount}
                        </p>
                      )}
                    </div>

                    <div>
                      <label htmlFor="additional" className="mb-2 block text-sm font-semibold text-mist-100">
                        Additional requirements <span className="font-normal text-mist-400">(optional)</span>
                      </label>
                      <textarea
                        id="additional"
                        value={form.additionalRequirements}
                        onChange={(e) => setForm((f) => ({ ...f, additionalRequirements: e.target.value }))}
                        rows={3}
                        maxLength={bounds.maxAdditional}
                        placeholder="Focus areas, sources to prioritize, things to avoid…"
                        className="field resize-y"
                        disabled={isGenerating}
                        aria-invalid={Boolean(errors.additionalRequirements)}
                      />
                      {errors.additionalRequirements && (
                        <p role="alert" className="mt-2 text-sm text-danger-400">
                          {errors.additionalRequirements}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="mt-5 grid gap-3 sm:grid-cols-2">
                    <div className="rounded-2xl border border-ink-700/70 bg-ink-850/50 p-4">
                      <label htmlFor="references" className="flex min-h-[44px] cursor-pointer select-none items-start gap-3">
                        <input
                          id="references"
                          type="checkbox"
                          checked={form.includeReferences}
                          onChange={(e) => setForm((f) => ({ ...f, includeReferences: e.target.checked }))}
                          disabled={isGenerating}
                          className="mt-0.5 h-6 w-6 shrink-0 cursor-pointer rounded accent-mint-400 sm:h-5 sm:w-5"
                        />
                        <span>
                          <span className="flex items-center gap-1.5 text-sm font-semibold text-mist-100">
                            <BookOpenCheck className="h-4 w-4 text-mint-400" aria-hidden="true" />
                            Include references
                          </span>
                          <span className="mt-0.5 block text-[13px] leading-relaxed text-mist-400">
                            Adds a numbered source list and inline citations.
                          </span>
                        </span>
                      </label>
                    </div>

                    <div className="rounded-2xl border border-ink-700/70 bg-ink-850/50 p-4">
                      <label htmlFor="verify" className="flex cursor-pointer select-none items-start gap-3">
                        <input
                          id="verify"
                          type="checkbox"
                          checked={form.enableFactVerification}
                          onChange={(e) => setForm((f) => ({ ...f, enableFactVerification: e.target.checked }))}
                          disabled={isGenerating}
                          className="mt-0.5 h-6 w-6 shrink-0 cursor-pointer rounded accent-mint-400 sm:h-5 sm:w-5"
                        />
                        <span>
                          <span className="flex items-center gap-1.5 text-sm font-semibold text-mist-100">
                            <ShieldCheck className="h-4 w-4 text-mint-400" aria-hidden="true" />
                            Fact-check key claims
                          </span>
                          <span className="mt-0.5 block text-[13px] leading-relaxed text-mist-400">
                            Checks main claims against live reference sources.
                          </span>
                        </span>
                      </label>
                    </div>
                  </div>

                  {form.enableFactVerification && (
                    <fieldset className="mt-4">
                      <legend className="mb-2 text-sm font-semibold text-mist-100">Fact-check depth</legend>
                      <div className="grid gap-2 sm:grid-cols-3">
                        {VERIFICATION_LEVELS.map((lvl) => (
                          <label
                            key={lvl.value}
                            className={`flex cursor-pointer flex-col rounded-xl border p-3 transition-colors ${
                              form.verificationLevel === lvl.value
                                ? "border-mint-400/60 bg-mint-400/10"
                                : "border-ink-700/70 bg-ink-850/40 hover:border-ink-600"
                            }`}
                          >
                            <span className="flex items-center gap-2 text-sm font-medium text-mist-100">
                              <input
                                type="radio"
                                name="verificationLevel"
                                value={lvl.value}
                                checked={form.verificationLevel === lvl.value}
                                onChange={() => setForm((f) => ({ ...f, verificationLevel: lvl.value }))}
                                disabled={isGenerating}
                                className="h-4 w-4 accent-mint-400"
                              />
                              {lvl.label}
                            </span>
                            <span className="mt-1 text-xs leading-snug text-mist-400">{lvl.hint}</span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}

                  {requiresPayment && (
                    <div className="mt-5 flex flex-col items-start gap-3 rounded-2xl border border-orchid-400/30 bg-orchid-500/10 p-4 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <p className="text-sm font-semibold text-mist-50">Unlock unlimited reports</p>
                        <p className="text-[13px] text-mist-300">One payment of {config?.price.formatted}, no subscription.</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigate("/checkout")}
                        className="btn-primary !min-h-[44px] !px-5 !py-2.5 !text-[14px]"
                      >
                        Unlock now
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  )}

                  <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <p className="order-2 text-xs leading-relaxed text-mist-400 sm:order-1 sm:max-w-sm">
                      {config?.aiMode === "sample"
                        ? "Running in sample mode — reports are illustrative and not model-generated."
                        : "AI-generated reports can contain mistakes. Check important claims before relying on them."}
                    </p>
                    <button
                      type="submit"
                      disabled={!canSubmit}
                      data-testid="generate-button"
                      className="btn-primary order-1 w-full sm:order-2 sm:w-auto"
                    >
                      {isGenerating ? (
                        <>
                          <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                          Researching…
                        </>
                      ) : (
                        <>
                          <Search className="h-5 w-5" aria-hidden="true" />
                          Start research
                        </>
                      )}
                    </button>
                  </div>
                </form>
              </section>

              <section aria-labelledby="how-heading" className="mx-auto mt-12 max-w-3xl">
                <h2 id="how-heading" className="sr-only">
                  How DeepDiver works
                </h2>
                <div className="grid gap-4 sm:grid-cols-3">
                  {[
                    {
                      icon: FileText,
                      title: "Plans a structure",
                      body: "Builds an outline with an introduction, focused sections, and a conclusion before it writes a word.",
                    },
                    {
                      icon: BookOpenCheck,
                      title: "Writes with citations",
                      body: "Every section is drafted against the outline and paired with numbered references you can inspect.",
                    },
                    {
                      icon: ShieldCheck,
                      title: "Checks its claims",
                      body: "Pulls out verifiable statements and compares them with live sources, flagging what it cannot confirm.",
                    },
                  ].map(({ icon: Icon, title, body }) => (
                    <div key={title} className="glass-soft p-4">
                      <Icon className="h-5 w-5 text-mint-400" aria-hidden="true" />
                      <h3 className="mt-3 text-[15px] font-semibold text-mist-50">{title}</h3>
                      <p className="mt-1 text-[13.5px] leading-relaxed text-mist-300">{body}</p>
                    </div>
                  ))}
                </div>
              </section>
            </>
          )}

          {isGenerating && (
            <section aria-labelledby="progress-heading" className="mx-auto mt-8 max-w-3xl animate-slide-up">
              <div className="glass p-5 sm:p-7">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="eyebrow">Researching</p>
                    <h1 id="progress-heading" className="mt-1 break-words font-display text-2xl font-semibold text-mist-50 sm:text-[28px]">
                      {form.topic.trim()}
                    </h1>
                  </div>
                  <button type="button" onClick={cancelRun} className="btn-ghost !min-h-[44px]">
                    <Square className="h-4 w-4" aria-hidden="true" />
                    Stop
                  </button>
                </div>

                <div className="mt-6" aria-live="polite">
                  <div className="mb-2 flex items-center justify-between gap-3 text-sm">
                    <span className="font-medium text-mist-100">{status?.currentTask || "Preparing the research plan…"}</span>
                    <span className="tabular-nums text-mint-400" data-testid="progress-percent">
                      {Math.round(status?.progress ?? 0)}%
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(status?.progress ?? 0)}
                    aria-label="Research progress"
                    className="h-2.5 w-full overflow-hidden rounded-full bg-ink-700"
                  >
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-mint-400 to-orchid-400 transition-[width] duration-500 ease-spring"
                      style={{ width: `${Math.max(4, Math.min(100, status?.progress ?? 4))}%` }}
                    />
                  </div>
                  <div className="mt-2 flex items-center justify-between text-xs text-mist-400">
                    <span>{status?.stage ? status.stage.replace(/_/g, " ") : "queued"}</span>
                    <span>{formatEta(status?.estimatedTimeRemaining)}</span>
                  </div>
                </div>

                <ol className="mt-6 space-y-2" aria-label="Research stages">
                  {STAGE_ORDER.map((stage) => {
                    const state = stageState(stage.id, status?.stage, status?.status);
                    return (
                      <li key={stage.id} className="flex items-center gap-3 text-sm">
                        {state === "done" ? (
                          <CheckCircle2 className="h-[18px] w-[18px] shrink-0 text-mint-400" aria-hidden="true" />
                        ) : state === "active" ? (
                          <Loader2 className="h-[18px] w-[18px] shrink-0 animate-spin text-orchid-400" aria-hidden="true" />
                        ) : (
                          <CircleDashed className="h-[18px] w-[18px] shrink-0 text-ink-500" aria-hidden="true" />
                        )}
                        <span className={state === "pending" ? "text-mist-500" : state === "active" ? "font-medium text-mist-50" : "text-mist-300"}>
                          {stage.label}
                        </span>
                        {state === "done" && <span className="ml-auto text-xs tabular-nums text-mist-500">done</span>}
                      </li>
                    );
                  })}
                </ol>

                {verification && verification.status !== "unavailable" && verification.enabled && (
                  <div className="mt-5 rounded-2xl border border-mint-400/20 bg-mint-400/[0.06] p-4 text-sm">
                    <p className="flex items-center gap-2 font-medium text-mist-50">
                      <ShieldCheck className="h-4 w-4 text-mint-400" aria-hidden="true" />
                      Fact-check {verification.status === "completed" ? "complete" : "in progress"}
                    </p>
                    <p className="mt-1 text-[13px] text-mist-300">
                      {verification.status === "completed"
                        ? `${verification.verifiedCount ?? 0} key claim${verification.verifiedCount === 1 ? "" : "s"} supported${verification.sourceCount ? ` · ${verification.sourceCount} source checks` : ""}.`
                        : `${Math.round((verification.progress ?? 0) * 100)}% checked`}
                    </p>
                  </div>
                )}
              </div>
            </section>
          )}

          {phase === "error" && (
            <section aria-labelledby="error-heading" className="mx-auto mt-10 max-w-xl animate-slide-up">
              <div className="glass p-6 text-center">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-danger-500/15">
                  <RotateCcw className="h-6 w-6 text-danger-400" aria-hidden="true" />
                </div>
                <h1 id="error-heading" className="mt-4 font-display text-xl font-semibold text-mist-50">
                  Something went wrong
                </h1>
                <p className="mt-2 text-sm text-mist-300">{errorMessage || "The research run failed."}</p>
                <button type="button" onClick={resetAll} className="btn-primary mt-6">
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  Try again
                </button>
              </div>
            </section>
          )}

          {phase === "complete" && report && (
            <section className="mx-auto mt-6 max-w-3xl animate-slide-up" aria-labelledby="report-heading">
              <div className="glass overflow-hidden">
                <div className="no-print flex flex-wrap items-center gap-2 border-b border-ink-700/70 p-4 sm:p-5">
                  <button type="button" onClick={resetAll} className="btn-ghost !min-h-[42px]">
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    New report
                  </button>
                  <DownloadButton report={report} />
                  <button
                    type="button"
                    onClick={() => {
                      if (typeof navigator !== "undefined" && navigator.clipboard) {
                        void navigator.clipboard.writeText(reportToPlainText(report)).then(
                          () => toast({ title: "Report copied", variant: "success" }),
                          () => toast({ title: "Could not copy", description: "Your browser blocked clipboard access.", variant: "error" }),
                        );
                      }
                    }}
                    className="btn-ghost !min-h-[42px]"
                  >
                    <Copy className="h-4 w-4" aria-hidden="true" />
                    Copy text
                  </button>
                </div>
                <div className="p-5 sm:p-8">
                  <h1
                    id="report-heading"
                    ref={reportHeadingRef}
                    tabIndex={-1}
                    className="break-words font-display text-[28px] font-bold leading-tight text-mist-50 outline-none sm:text-4xl"
                  >
                    {report.title}
                  </h1>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span className="chip">{formatNumber(report.word_count ?? 0)} words</span>
                    <span className="chip">{report.sections.length} sections</span>
                    <span className="chip">{report.references.length} references</span>
                    {report.sample && <span className="chip chip-amber">Sample output</span>}
                  </div>
                  <ReportView report={report} verification={verification} />
                </div>
              </div>
            </section>
          )}
        </main>

        <Footer />
      </div>
    </div>
  );
}

const STAGE_ORDER = [
  { id: "outline", label: "Planning the outline" },
  { id: "introduction", label: "Writing the introduction" },
  { id: "sections", label: "Drafting sections" },
  { id: "conclusion", label: "Writing the conclusion" },
  { id: "references", label: "Collecting references" },
  { id: "verification", label: "Fact-checking claims" },
] as const;

const STAGE_INDEX: Record<string, number> = {
  initializing: -1,
  outline: 0,
  introduction: 1,
  sections: 2,
  conclusion: 3,
  references: 4,
  verification: 5,
  completed: 6,
};

function stageState(stageId: string, currentStage: string | undefined, runStatus: string | undefined): "done" | "active" | "pending" {
  if (runStatus === "completed") return "done";
  const current = STAGE_INDEX[currentStage ?? "initializing"] ?? -1;
  const index = STAGE_INDEX[stageId] ?? 0;
  if (index < current) return "done";
  if (index === current) return "active";
  return "pending";
}

function reportToPlainText(report: ResearchReport): string {
  const parts: string[] = [report.title, "", report.executive_summary, ""];
  for (const section of report.sections) {
    parts.push(section.title, "", section.content, "");
    for (const sub of section.subsections ?? []) parts.push(sub.title, "", sub.content, "");
  }
  parts.push("Conclusion", "", report.conclusion, "");
  if (report.references.length) {
    parts.push("References");
    report.references.forEach((r, i) => parts.push(`[${i + 1}] ${r}`));
  }
  return parts.join("\n");
}

function DownloadButton({ report }: { report: ResearchReport }) {
  const download = () => {
    const md: string[] = [
      `# ${report.title}`,
      "",
      `*${report.word_count ?? 0} words · ${report.sections.length} sections · ${report.references.length} references*`,
      "",
      "## Executive summary",
      "",
      report.executive_summary,
      "",
      "## Introduction",
      "",
      report.introduction,
      "",
    ];
    for (const section of report.sections) {
      md.push(`## ${section.title}`, "", section.content, "");
      for (const sub of section.subsections ?? []) md.push(`### ${sub.title}`, "", sub.content, "");
    }
    md.push("## Conclusion", "", report.conclusion, "");
    if (report.references.length) {
      md.push("## References", "");
      report.references.forEach((r, i) => md.push(`${i + 1}. ${r}`));
    }
    const blob = new Blob([md.join("\n")], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${report.title.replace(/[^\w\- ]+/g, "").trim().slice(0, 60) || "report"}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };
  return (
    <button type="button" onClick={download} className="btn-ghost !min-h-[42px]">
      <Download className="h-4 w-4" aria-hidden="true" />
      Download .md
    </button>
  );
}
