import { Link } from "wouter";

export default function Footer() {
  const year = new Date().getFullYear();
  return (
    <footer className="no-print relative z-10 mt-14 border-t border-ink-700/70 py-7 text-center">
      <p className="text-[13px] text-mist-400">
        © {year} DeepDiver. Reports are AI-generated — verify important claims before relying on them.
      </p>
      <nav aria-label="Footer" className="mt-2 flex flex-wrap items-center justify-center gap-x-2 text-[13px]">
        <Link href="/" className="inline-flex min-h-[44px] items-center rounded-lg px-2.5 text-mist-400 transition-colors hover:text-mint-400">
          Home
        </Link>
        <Link href="/checkout" className="inline-flex min-h-[44px] items-center rounded-lg px-2.5 text-mist-400 transition-colors hover:text-mint-400">
          Pricing
        </Link>
        <a href="/api/health" className="inline-flex min-h-[44px] items-center rounded-lg px-2.5 text-mist-400 transition-colors hover:text-mint-400">
          System status
        </a>
      </nav>
    </footer>
  );
}
