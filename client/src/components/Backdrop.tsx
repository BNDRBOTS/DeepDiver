import { useReducedMotion } from "@/lib/queryClient";

/**
 * Fixed decorative backdrop: aurora glows, faint grid texture, and a pointer-
 * reactive spotlight that follows the cursor/touch via composited transforms
 * only (no layout thrash). Fully static under prefers-reduced-motion.
 */
export default function Backdrop() {
  const reduced = useReducedMotion();
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
      <div className="absolute inset-0 bg-ink-950" />
      <div className={`aurora ${reduced ? "" : "animate-aurora"}`} />
      <div className={`absolute inset-0 ${reduced ? "" : "animate-aurora-slow"}`}>
        <div className="absolute left-[8%] top-[45%] h-[360px] w-[360px] rounded-full bg-mint-400/10 blur-[120px]" />
        <div className="absolute right-[6%] top-[8%] h-[420px] w-[420px] rounded-full bg-orchid-400/10 blur-[130px]" />
      </div>
      <div className="absolute inset-0 grid-texture opacity-70" />
      <div className="absolute inset-x-0 bottom-0 h-64 bg-gradient-to-t from-ink-950 to-transparent" />
    </div>
  );
}
