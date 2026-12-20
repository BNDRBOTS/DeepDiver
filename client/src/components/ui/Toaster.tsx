import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { useToast, dismissToast, type ToastVariant } from "@/hooks/use-toast";

const ICONS: Record<ToastVariant, typeof Info> = {
  default: Info,
  success: CheckCircle2,
  error: AlertTriangle,
};

const TONES: Record<ToastVariant, string> = {
  default: "border-mint/30 text-mist-100",
  success: "border-mint/50 text-mist-50",
  error: "border-danger-500/60 text-mist-50",
};

export default function Toaster() {
  const { toasts } = useToast();
  return (
    <div
      aria-live="assertive"
      aria-atomic="false"
      className="no-print pointer-events-none fixed inset-x-0 bottom-0 z-[80] flex flex-col items-center gap-2 px-4 pb-[calc(var(--safe-bottom)+16px)] sm:items-end sm:px-6"
    >
      {toasts.map((t) => {
        const Icon = ICONS[t.variant];
        return (
          <div
            key={t.id}
            role="status"
            data-testid="toast"
            className={`pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-2xl border bg-ink-850/95 p-4 shadow-glow backdrop-blur-xl animate-toast-in ${TONES[t.variant]}`}
          >
            <Icon
              className={`mt-0.5 h-5 w-5 shrink-0 ${t.variant === "error" ? "text-danger-400" : t.variant === "success" ? "text-mint-400" : "text-mist-300"}`}
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold leading-snug">{t.title}</p>
              {t.description && <p className="mt-1 text-[13px] leading-relaxed text-mist-300 break-words">{t.description}</p>}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              aria-label="Dismiss notification"
              className="-m-1 rounded-lg p-1.5 text-mist-400 transition-colors hover:text-mist-100"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
