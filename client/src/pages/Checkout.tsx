import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { ArrowLeft, ArrowRight, Check, CreditCard, Loader2, Lock, ShieldCheck } from "lucide-react";
import Backdrop from "@/components/Backdrop";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { api, ApiError, type ConfigResponse, type PurchaseStatusResponse } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export default function Checkout() {
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const [config, setConfig] = useState<ConfigResponse | null>(null);
  const [purchase, setPurchase] = useState<PurchaseStatusResponse | null>(null);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [cfg, pur] = await Promise.all([api.config(), api.purchaseStatus()]);
        if (cancelled) return;
        setConfig(cfg);
        setPurchase(pur);
        if (pur.email) setEmail(pur.email);
      } catch {
        /* config stays null; page still renders a retry-friendly state */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const freeAccess = purchase?.freeAccess ?? (config ? !config.paymentsEnabled : false);
  const alreadyPurchased = Boolean(purchase?.purchased);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = email.trim().toLowerCase();
    if (!EMAIL_RE.test(trimmed)) {
      setError("Enter a valid email address so we can send your receipt.");
      emailRef.current?.focus();
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const { url } = await api.createCheckout(trimmed);
      window.location.assign(url);
    } catch (err) {
      setSubmitting(false);
      const message = err instanceof ApiError ? err.message : "Could not start checkout.";
      setError(message);
      toast({ title: "Checkout unavailable", description: message, variant: "error" });
    }
  };

  return (
    <div className="relative min-h-[100dvh]">
      <Backdrop />
      <div className="safe-x safe-top relative z-10 mx-auto flex min-h-[100dvh] w-full max-w-3xl flex-col">
        <Header aiMode={config?.aiMode} paymentsEnabled={config?.paymentsEnabled} purchased={purchase?.purchased} />

        <main id="main" className="flex-1 pb-8">
          <div className="animate-slide-up pt-8 sm:pt-12">
            <Link href="/" className="inline-flex items-center gap-1.5 text-sm text-mist-400 transition-colors hover:text-mint-400">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to research
            </Link>

            <h1 className="mt-4 text-balance font-display text-[32px] font-bold leading-tight tracking-tight sm:text-[42px]">
              {alreadyPurchased ? "You're all set." : freeAccess ? "DeepDiver is open here." : "Unlock DeepDiver."}
            </h1>

            {alreadyPurchased ? (
              <div className="glass mt-6 p-6">
                <span className="chip chip-mint">
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  Access active
                </span>
                <p className="mt-3 text-[15px] leading-relaxed text-mist-300">
                  Your account {purchase?.email ? <span className="text-mist-100">({purchase.email})</span> : null} has full access.
                  Head back and start a report whenever you're ready.
                </p>
                <button type="button" onClick={() => navigate("/")} className="btn-primary mt-6">
                  Start a report
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            ) : freeAccess ? (
              <div className="glass mt-6 p-6">
                <p className="text-[15px] leading-relaxed text-mist-300">
                  Payments are not configured on this deployment, so reports are open to everyone. No account or card needed.
                </p>
                <button type="button" onClick={() => navigate("/")} className="btn-primary mt-6">
                  Start a report
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <div className="mt-6 grid gap-5 sm:grid-cols-5">
                {/* plan card */}
                <section aria-labelledby="plan-heading" className="glass p-5 sm:col-span-3 sm:p-6">
                  <h2 id="plan-heading" className="sr-only">
                    Plan
                  </h2>
                  <div className="flex items-end justify-between gap-3">
                    <div>
                      <p className="eyebrow">Lifetime access</p>
                      <p className="mt-1 font-display text-4xl font-bold tracking-tight text-mist-50">
                        {config?.price.formatted ?? "$19.99"}
                      </p>
                      <p className="mt-1 text-[13px] text-mist-400">One-time payment. No subscription.</p>
                    </div>
                    <span className="chip chip-orchid">Lifetime</span>
                  </div>

                  <ul className="mt-5 space-y-2.5 text-[14px] leading-relaxed text-mist-200">
                    {[
                      "Unlimited research reports up to 12,000 words",
                      "Structured outlines, citations, and reference lists",
                      "Claim-by-claim fact checking against live sources",
                      "Download reports as Markdown or copy as text",
                    ].map((item) => (
                      <li key={item} className="flex items-start gap-2.5">
                        <Check className="mt-0.5 h-4 w-4 shrink-0 text-mint-400" aria-hidden="true" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>

                  <div className="mt-5 flex items-center gap-2 rounded-xl border border-ink-700/70 bg-ink-850/50 p-3 text-[12.5px] text-mist-400">
                    <ShieldCheck className="h-4 w-4 shrink-0 text-mint-400" aria-hidden="true" />
                    Payments are processed by Stripe. DeepDiver never sees your card details.
                  </div>
                </section>

                {/* email + pay */}
                <section aria-labelledby="pay-heading" className="glass p-5 sm:col-span-2 sm:p-6">
                  <h2 id="pay-heading" className="font-display text-lg font-semibold text-mist-50">
                    Checkout
                  </h2>
                  <form onSubmit={(e) => void submit(e)} noValidate className="mt-4">
                    <label htmlFor="email" className="mb-2 block text-sm font-semibold text-mist-100">
                      Email address
                    </label>
                    <input
                      id="email"
                      ref={emailRef}
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        if (error) setError(null);
                      }}
                      placeholder="you@example.com"
                      className="field"
                      aria-invalid={Boolean(error)}
                      aria-describedby={error ? "email-error" : "email-hint"}
                      disabled={submitting}
                      maxLength={254}
                    />
                    {error ? (
                      <p id="email-error" role="alert" className="mt-2 text-sm text-danger-400">
                        {error}
                      </p>
                    ) : (
                      <p id="email-hint" className="mt-2 text-xs text-mist-400">
                        We use this for your receipt and to restore access on this device.
                      </p>
                    )}

                    <button type="submit" disabled={submitting} className="btn-primary mt-5 w-full">
                      {submitting ? (
                        <>
                          <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                          Redirecting to Stripe…
                        </>
                      ) : (
                        <>
                          <CreditCard className="h-5 w-5" aria-hidden="true" />
                          Pay {config?.price.formatted ?? "$19.99"}
                        </>
                      )}
                    </button>

                    <p className="mt-3 flex items-center justify-center gap-1.5 text-xs text-mist-500">
                      <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                      Secure checkout hosted by Stripe
                    </p>
                  </form>
                </section>
              </div>
            )}
          </div>
        </main>

        <Footer />
      </div>
    </div>
  );
}
