import { useEffect, useState } from "react";
import { Link } from "wouter";
import { ArrowRight, CheckCircle2, Loader2, XCircle } from "lucide-react";
import Backdrop from "@/components/Backdrop";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { api, ApiError } from "@/lib/api";

type State =
  | { kind: "verifying" }
  | { kind: "success"; freeAccess: boolean }
  | { kind: "pending" }
  | { kind: "error"; message: string };

export default function CheckoutSuccess() {
  const [state, setState] = useState<State>({ kind: "verifying" });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get("session_id");
    let cancelled = false;

    const poll = async (attempt: number) => {
      if (cancelled) return;
      try {
        if (!sessionId) {
          // No Stripe session id: the deployment may be open access.
          const status = await api.purchaseStatus();
          if (cancelled) return;
          setState({ kind: "success", freeAccess: true });
          if (status.purchased) return;
          return;
        }
        const result = await api.verifyCheckout(sessionId);
        if (cancelled) return;
        if (result.purchased) {
          setState({ kind: "success", freeAccess: Boolean(result.freeAccess) });
          return;
        }
        if (result.status === "failed") {
          setState({ kind: "error", message: "The payment did not complete. You can try again from the checkout page." });
          return;
        }
        if (attempt >= 12) {
          setState({ kind: "pending" });
          return;
        }
        window.setTimeout(() => void poll(attempt + 1), 1500);
      } catch (err) {
        if (cancelled) return;
        setState({ kind: "error", message: err instanceof ApiError ? err.message : "Could not verify your payment." });
      }
    };

    void poll(0);
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="relative min-h-[100dvh]">
      <Backdrop />
      <div className="safe-x safe-top relative z-10 mx-auto flex min-h-[100dvh] w-full max-w-3xl flex-col">
        <Header />
        <main id="main" className="flex flex-1 items-center justify-center pb-10">
          <div className="glass w-full max-w-lg p-6 text-center sm:p-8 animate-slide-up" aria-live="polite">
            {state.kind === "verifying" && (
              <>
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-mint-400/10">
                  <Loader2 className="h-7 w-7 animate-spin text-mint-400" aria-hidden="true" />
                </div>
                <h1 className="mt-5 font-display text-2xl font-semibold text-mist-50">Confirming your payment…</h1>
                <p className="mt-2 text-sm text-mist-300">This usually takes a few seconds.</p>
              </>
            )}

            {state.kind === "success" && (
              <>
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-mint-400/15">
                  <CheckCircle2 className="h-8 w-8 text-mint-400" aria-hidden="true" />
                </div>
                <h1 className="mt-5 font-display text-2xl font-semibold text-mist-50">
                  {state.freeAccess ? "You're ready to go" : "Payment received"}
                </h1>
                <p className="mt-2 text-sm leading-relaxed text-mist-300">
                  {state.freeAccess
                    ? "This deployment is open access — no payment was needed."
                    : "Your account is unlocked. You can start generating reports right away."}
                </p>
                <Link href="/" className="btn-primary mt-6">
                  Start a report
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </>
            )}

            {state.kind === "pending" && (
              <>
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-400/15">
                  <Loader2 className="h-7 w-7 text-amber-400" aria-hidden="true" />
                </div>
                <h1 className="mt-5 font-display text-2xl font-semibold text-mist-50">Payment still processing</h1>
                <p className="mt-2 text-sm leading-relaxed text-mist-300">
                  Your bank is still confirming the payment. Access unlocks automatically as soon as it clears — reload this page in a
                  minute or two.
                </p>
                <Link href="/" className="btn-ghost mt-6">
                  Back to home
                </Link>
              </>
            )}

            {state.kind === "error" && (
              <>
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-danger-500/15">
                  <XCircle className="h-8 w-8 text-danger-400" aria-hidden="true" />
                </div>
                <h1 className="mt-5 font-display text-2xl font-semibold text-mist-50">We couldn't confirm that payment</h1>
                <p className="mt-2 text-sm leading-relaxed text-mist-300">{state.message}</p>
                <Link href="/checkout" className="btn-primary mt-6">
                  Back to checkout
                </Link>
              </>
            )}
          </div>
        </main>
        <Footer />
      </div>
    </div>
  );
}
