import { Link } from "wouter";
import { Moon, Sun } from "lucide-react";
import Logo from "./Logo";

interface HeaderProps {
  aiMode?: "live" | "sample";
  paymentsEnabled?: boolean;
  purchased?: boolean;
  onNewReport?: () => void;
}

export default function Header({ aiMode, paymentsEnabled, purchased, onNewReport }: HeaderProps) {
  return (
    <header className="no-print relative z-20 flex items-center justify-between gap-3 py-1">
      <Link href="/" className="group flex items-center gap-3 rounded-xl" aria-label="DeepDiver home">
        <Logo className="h-10 w-10 transition-transform duration-300 group-hover:scale-105" />
        <span className="flex flex-col leading-tight">
          <span className="font-display text-[19px] font-semibold tracking-tight text-mist-50">DeepDiver</span>
          <span className="eyebrow">Research engine</span>
        </span>
      </Link>

      <div className="flex items-center gap-2">
        {aiMode === "sample" && (
          <span className="chip chip-amber" title="No OpenAI key configured — reports are structured samples">
            Sample mode
          </span>
        )}
        {aiMode === "live" && (
          <span className="chip chip-mint hidden sm:inline-flex" title="Live model configured">
            Live AI
          </span>
        )}
        {paymentsEnabled && purchased && (
          <span className="chip chip-mint hidden sm:inline-flex">Pro</span>
        )}
        {onNewReport && (
          <button type="button" onClick={onNewReport} className="btn-ghost !min-h-[40px] !px-3 !text-[13px]">
            New report
          </button>
        )}
      </div>
    </header>
  );
}
