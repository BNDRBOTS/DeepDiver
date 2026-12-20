import { useEffect } from "react";
import { Route, Switch, useLocation } from "wouter";
import Home from "@/pages/Home";
import Checkout from "@/pages/Checkout";
import CheckoutSuccess from "@/pages/CheckoutSuccess";
import CheckoutCancel from "@/pages/CheckoutCancel";
import NotFound from "@/pages/NotFound";
import Toaster from "@/components/ui/Toaster";

/** Per-route document title + description for SEO and orientation. */
const META: Record<string, { title: string; description: string }> = {
  "/": {
    title: "DeepDiver — AI research reports with sources and fact checks",
    description:
      "Turn any question into a structured research report: executive summary, cited sections, references, and claim-by-claim fact verification.",
  },
  "/checkout": {
    title: "Unlock DeepDiver — one-time access",
    description: "One payment unlocks unlimited AI research reports with citations and fact checking.",
  },
  "/checkout/success": {
    title: "Payment confirmed — DeepDiver",
    description: "Confirming your DeepDiver access.",
  },
  "/checkout/cancel": {
    title: "Checkout cancelled — DeepDiver",
    description: "No charge was made.",
  },
};

function useRouteMeta() {
  const [location] = useLocation();
  useEffect(() => {
    const meta = META[location] ?? { title: "Page not found — DeepDiver", description: "This page doesn't exist." };
    document.title = meta.title;
    let tag = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    if (!tag) {
      tag = document.createElement("meta");
      tag.name = "description";
      document.head.appendChild(tag);
    }
    tag.content = meta.description;
    let canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement("link");
      canonical.rel = "canonical";
      document.head.appendChild(canonical);
    }
    canonical.href = `${window.location.origin}${location === "/" ? "/" : location}`;
  }, [location]);
}

export default function App() {
  useRouteMeta();
  return (
    <>
      <Switch>
        <Route path="/" component={Home} />
        <Route path="/checkout" component={Checkout} />
        <Route path="/checkout/success" component={CheckoutSuccess} />
        <Route path="/checkout/cancel" component={CheckoutCancel} />
        <Route component={NotFound} />
      </Switch>
      <Toaster />
    </>
  );
}
