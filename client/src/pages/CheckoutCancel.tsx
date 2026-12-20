import { Link } from "wouter";
import { ArrowLeft, XCircle } from "lucide-react";
import Backdrop from "@/components/Backdrop";
import Header from "@/components/Header";
import Footer from "@/components/Footer";

export default function CheckoutCancel() {
  return (
    <div className="relative min-h-[100dvh]">
      <Backdrop />
      <div className="safe-x safe-top relative z-10 mx-auto flex min-h-[100dvh] w-full max-w-3xl flex-col">
        <Header />
        <main id="main" className="flex flex-1 items-center justify-center pb-10">
          <div className="glass w-full max-w-lg p-6 text-center sm:p-8 animate-slide-up">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-ink-700">
              <XCircle className="h-7 w-7 text-mist-300" aria-hidden="true" />
            </div>
            <h1 className="mt-5 font-display text-2xl font-semibold text-mist-50">Checkout cancelled</h1>
            <p className="mt-2 text-sm leading-relaxed text-mist-300">
              No charge was made. You can come back to checkout whenever you're ready.
            </p>
            <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
              <Link href="/checkout" className="btn-primary">
                Try again
              </Link>
              <Link href="/" className="btn-ghost !min-h-[52px]">
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                Back to research
              </Link>
            </div>
          </div>
        </main>
        <Footer />
      </div>
    </div>
  );
}
