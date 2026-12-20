import { Link } from "wouter";
import { ArrowLeft, Compass } from "lucide-react";
import Backdrop from "@/components/Backdrop";
import Header from "@/components/Header";
import Footer from "@/components/Footer";

export default function NotFound() {
  return (
    <div className="relative min-h-[100dvh]">
      <Backdrop />
      <div className="safe-x safe-top relative z-10 mx-auto flex min-h-[100dvh] w-full max-w-3xl flex-col">
        <Header />
        <main id="main" className="flex flex-1 items-center justify-center pb-10">
          <div className="glass w-full max-w-lg p-6 text-center sm:p-8 animate-slide-up">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-orchid-500/15">
              <Compass className="h-7 w-7 text-orchid-400" aria-hidden="true" />
            </div>
            <p className="mt-5 font-mono text-sm text-mist-400">404</p>
            <h1 className="mt-1 font-display text-2xl font-semibold text-mist-50">This page doesn't exist</h1>
            <p className="mt-2 text-sm leading-relaxed text-mist-300">
              The link may be outdated, or the page may have moved.
            </p>
            <Link href="/" className="btn-primary mt-6">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to DeepDiver
            </Link>
          </div>
        </main>
        <Footer />
      </div>
    </div>
  );
}
