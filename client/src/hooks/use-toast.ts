/**
 * Toast store: tiny external store + hook. Toasts auto-dismiss after a
 * variant-appropriate duration and are announced via aria-live.
 */
import { useEffect, useState } from "react";

export type ToastVariant = "default" | "success" | "error";

export interface ToastItem {
  id: number;
  title: string;
  description?: string;
  variant: ToastVariant;
}

let nextId = 1;
let items: ToastItem[] = [];
const listeners = new Set<(items: ToastItem[]) => void>();

function emit() {
  for (const l of listeners) l(items);
}

export function dismissToast(id: number): void {
  items = items.filter((t) => t.id !== id);
  emit();
}

export function pushToast(toast: Omit<ToastItem, "id"> & { duration?: number }): number {
  const id = nextId++;
  const item: ToastItem = { id, title: toast.title, description: toast.description, variant: toast.variant };
  items = [...items.slice(-3), item];
  emit();
  const duration = toast.duration ?? (toast.variant === "error" ? 7000 : 4500);
  window.setTimeout(() => dismissToast(id), duration);
  return id;
}

export function useToast() {
  const [state, setState] = useState<ToastItem[]>(items);
  useEffect(() => {
    listeners.add(setState);
    setState(items);
    return () => {
      listeners.delete(setState);
    };
  }, []);
  return { toasts: state, toast: pushToast, dismiss: dismissToast };
}
