import { useMemo, useState } from "react";
import { marked } from "marked";
import DOMPurify from "dompurify";
import { Check, ChevronDown, ExternalLink, ShieldCheck, ShieldQuestion } from "lucide-react";
import type { ResearchReport, VerificationStatus } from "@shared/research";
import { formatDate, formatNumber } from "@/lib/format";

/**
 * Renders a report. All model-produced text passes through `marked` and then
 * DOMPurify with a strict allow-list before it is injected — no raw HTML from
 * the model or the network ever reaches the DOM.
 */

const ALLOWED_TAGS = ["h1", "h2", "h3", "h4", "h5", "h6", "p", "br", "hr", "strong", "em", "b", "i", "u", "s", "code", "pre", "blockquote", "ul", "ol", "li", "a", "table", "thead", "tbody", "tr", "th", "td", "sup", "sub"];
const ALLOWED_ATTR = ["href", "title", "class"];

function sanitizeMarkdown(md: string): string {
  const raw = marked.parse(md, { async: false, gfm: true, breaks: false }) as string;
  return DOMPurify.sanitize(raw, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    FORBID_TAGS: ["style", "script", "iframe", "object", "embed", "form", "input", "img", "svg", "math"],
    FORBID_ATTR: ["style", "onerror", "onclick", "onload"],
  });
}

/** Markdown content block: memoized, sanitized, with external links hardened. */
function Markdown({ content, className = "" }: { content: string; className?: string }) {
  const html = useMemo(() => sanitizeMarkdown(content), [content]);
  return (
    <div
      className={`report-prose ${className}`}
      // Sanitized via DOMPurify with an allow-list above.
      dangerouslySetInnerHTML={{ __html: html }}
      onClick={(e) => {
        // Open links in a new tab safely.
        const anchor = (e.target as HTMLElement).closest("a");
        if (anchor?.href && /^https?:/i.test(anchor.href)) {
          e.preventDefault();
          window.open(anchor.href, "_blank", "noopener,noreferrer");
        }
      }}
    />
  );
}

function ReferenceList({ references }: { references: string[] }) {
  if (references.length === 0) return null;
  return (
    <section aria-labelledby="references-heading" className="mt-10 border-t border-ink-700/70 pt-8">
      <h2 id="references-heading" className="font-display text-xl font-semibold text-mist-50">
        References
      </h2>
      <ol className="mt-4 space-y-2.5 text-[14px] leading-relaxed text-mist-300">
        {references.map((ref, i) => {
          const urlMatch = ref.match(/https?:\/\/[^\s)]+/);
          const url = urlMatch?.[0];
          const label = url ? ref.replace(url, "").replace(/[\s—–-]+$/, "").trim() : ref;
          return (
            <li key={`${i}-${ref.slice(0, 24)}`} className="flex gap-3">
              <span className="mt-0.5 inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-md bg-ink-700 px-1.5 text-[11px] font-semibold tabular-nums text-mint-400">
                {i + 1}
              </span>
              <span className="min-w-0 break-words">
                {url ? (
                  <>
                    {label && <span className="text-mist-200">{label} </span>}
                    <a href={url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 break-all text-mint-400 underline decoration-mint-400/40 underline-offset-2 hover:decoration-mint-400">
                      {url.replace(/^https?:\/\//, "").slice(0, 64)}
                      {url.replace(/^https?:\/\//, "").length > 64 ? "…" : ""}
                      <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                    </a>
                  </>
                ) : (
                  ref
                )}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function VerificationPanel({ verification }: { verification: VerificationStatus | null }) {
  const [open, setOpen] = useState(false);
  if (!verification || verification.status === "unavailable" || !verification.enabled) return null;
  const verified = verification.verifiedCount ?? 0;
  const total = verification.sourceCount ?? 0;
  const hasSummary = Boolean(verification.summary);

  return (
    <section aria-labelledby="verification-heading" className="mt-6 rounded-2xl border border-mint-400/20 bg-mint-400/[0.05]">
      <div className="flex items-center justify-between gap-3 p-4">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-mint-400/15">
            <ShieldCheck className="h-4.5 w-4.5 h-[18px] w-[18px] text-mint-400" aria-hidden="true" />
          </span>
          <div>
            <h2 id="verification-heading" className="text-sm font-semibold text-mist-50">
              Fact-check
            </h2>
            <p className="mt-0.5 text-[13px] leading-relaxed text-mist-300">
              {verification.status === "completed"
                ? `${verified} of ${total} claim${total === 1 ? "" : "s"} checked and supported by live sources.`
                : verification.status === "failed"
                  ? "Fact-check could not complete, but the report is ready."
                  : "Fact-check in progress…"}
            </p>
          </div>
        </div>
        {hasSummary && (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-controls="verification-details"
            className="btn-ghost !min-h-[40px] shrink-0 !px-3"
          >
            Details
            <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
          </button>
        )}
      </div>
      {hasSummary && open && (
        <div id="verification-details" className="border-t border-mint-400/15 px-4 py-3">
          <div className="report-prose !text-[13.5px]">
            <Markdown content={verification.summary ?? ""} />
          </div>
        </div>
      )}
    </section>
  );
}

interface ReportViewProps {
  report: ResearchReport;
  verification: VerificationStatus | null;
}

export default function ReportView({ report, verification }: ReportViewProps) {
  const tocItems = [
    { id: "executive-summary", label: "Executive summary" },
    { id: "introduction", label: "Introduction" },
    ...report.sections.map((s, i) => ({ id: `section-${i}`, label: s.title })),
    { id: "conclusion", label: "Conclusion" },
    ...(report.references.length ? [{ id: "references-heading", label: "References" }] : []),
  ];

  return (
    <article id="report-content" className="mt-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-mist-400">
        <time dateTime={report.generated_date}>{formatDate(report.generated_date)}</time>
        {report.reading_minutes && <span>{report.reading_minutes} min read</span>}
        {report.word_count ? <span>{formatNumber(report.word_count)} words</span> : null}
      </div>

      {report.sample && (
        <div className="mt-4 rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-[13px] leading-relaxed text-mist-200">
          <strong className="font-semibold text-amber-400">Sample mode.</strong> No language model was configured on this
          server, so this report was assembled from a built-in template to demonstrate the flow. Set{" "}
          <code className="rounded bg-ink-800 px-1.5 py-0.5 font-mono text-[12px]">OPENAI_API_KEY</code> for live reports.
        </div>
      )}

      {/* table of contents */}
      <nav aria-label="Table of contents" className="no-print mt-5 rounded-2xl border border-ink-700/70 bg-ink-850/50 p-4">
        <p className="eyebrow mb-2">Contents</p>
        <ol className="grid gap-1 text-[13.5px] sm:grid-cols-2">
          {tocItems.map((item, i) => (
            <li key={item.id}>
              <a
                href={`#${item.id}`}
                className="group flex items-start gap-2 rounded-lg px-2 py-1 text-mist-300 transition-colors hover:bg-ink-800/70 hover:text-mist-50"
              >
                <span className="mt-0.5 text-[11px] tabular-nums text-mist-500">{i + 1}</span>
                <span className="min-w-0 truncate">{item.label}</span>
              </a>
            </li>
          ))}
        </ol>
      </nav>

      {/* executive summary */}
      <section id="executive-summary" aria-labelledby="exec-heading" className="mt-8 scroll-mt-6">
        <h2 id="exec-heading" className="font-display text-2xl font-semibold text-mist-50">
          Executive summary
        </h2>
        <Markdown content={report.executive_summary} className="mt-3" />
      </section>

      {/* introduction */}
      <section id="introduction" aria-labelledby="intro-heading" className="mt-9 scroll-mt-6">
        <h2 id="intro-heading" className="font-display text-2xl font-semibold text-mist-50">
          Introduction
        </h2>
        <Markdown content={report.introduction} className="mt-3" />
      </section>

      {/* sections */}
      {report.sections.map((section, i) => (
        <section key={`${i}-${section.title}`} id={`section-${i}`} aria-labelledby={`section-heading-${i}`} className="mt-10 scroll-mt-6">
          <div className="flex items-baseline gap-3">
            <span className="font-mono text-xs tabular-nums text-orchid-400">{String(i + 1).padStart(2, "0")}</span>
            <h2 id={`section-heading-${i}`} className="break-words font-display text-2xl font-semibold text-mist-50">
              {section.title}
            </h2>
          </div>
          <Markdown content={section.content} className="mt-3" />
          {section.subsections?.map((sub, j) => (
            <div key={`${j}-${sub.title}`} className="mt-6 border-l-2 border-ink-700 pl-4 sm:pl-5">
              <h3 className="break-words font-display text-lg font-semibold text-mist-100">{sub.title}</h3>
              <Markdown content={sub.content} className="mt-2" />
              {sub.citations?.length ? (
                <p className="mt-2 text-xs text-mist-400">
                  Sources:{" "}
                  {sub.citations.map((c) => (
                    <span key={c} className="mr-1.5 inline-flex items-center gap-0.5 rounded bg-ink-800 px-1.5 py-0.5 font-mono text-[11px] text-mint-400">
                      <Check className="h-2.5 w-2.5" aria-hidden="true" />
                      {c}
                    </span>
                  ))}
                </p>
              ) : null}
            </div>
          ))}
        </section>
      ))}

      {/* conclusion */}
      <section id="conclusion" aria-labelledby="conclusion-heading" className="mt-10 scroll-mt-6">
        <h2 id="conclusion-heading" className="font-display text-2xl font-semibold text-mist-50">
          Conclusion
        </h2>
        <Markdown content={report.conclusion} className="mt-3" />
      </section>

      <VerificationPanel verification={verification} />

      <ReferenceList references={report.references} />

      <p className="mt-8 text-xs leading-relaxed text-mist-500">
        <ShieldQuestion className="mr-1 inline h-3.5 w-3.5 align-[-2px]" aria-hidden="true" />
        Generated by DeepDiver on {formatDate(report.generated_date)}. AI reports can be wrong — verify anything important.
      </p>
    </article>
  );
}

