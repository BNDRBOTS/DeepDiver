/**
 * Payments layer (Stripe).
 *
 * Invoices are tied to a user and a Stripe Checkout Session. Payments can
 * only move pending → completed | failed (enforced by a Postgres trigger), so
 * the success-page poll and the webhook can race safely — whichever arrives
 * first completes the payment, the other becomes a no-op.
 */
import Stripe from "stripe";
import type { AppConfig } from "./config";
import type { Storage } from "./storage";

export interface CheckoutSessionResult {
  url: string;
  sessionId: string;
  paymentId: number;
}

export interface PaymentVerification {
  status: "pending" | "completed" | "failed";
  purchased: boolean;
  userId: number | null;
}

export class PaymentService {
  private stripe: Stripe | null;

  constructor(private readonly config: AppConfig, private readonly storage: Storage) {
    this.stripe = config.stripeSecretKey ? new Stripe(config.stripeSecretKey) : null;
  }

  get enabled(): boolean {
    return this.stripe !== null;
  }

  private requireStripe(): Stripe {
    if (!this.stripe) throw new Error("Stripe is not configured (STRIPE_SECRET_KEY missing)");
    return this.stripe;
  }

  async createCheckout(email: string): Promise<CheckoutSessionResult> {
    const stripe = this.requireStripe();
    const user = await this.storage.ensureUser(email);
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      payment_method_types: ["card"],
      customer_email: email,
      line_items: [
        {
          price_data: {
            currency: this.config.productCurrency,
            product_data: {
              name: this.config.productName,
              description: "Unlimited AI research reports with citations and fact verification",
            },
            unit_amount: this.config.productPriceCents,
          },
          quantity: 1,
        },
      ],
      success_url: `${this.config.appUrl}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${this.config.appUrl}/checkout/cancel`,
      client_reference_id: String(user.id),
      metadata: { userId: String(user.id) },
    });
    if (!session.url) throw new Error("Stripe did not return a checkout URL");
    const payment = await this.storage.savePayment({
      userId: user.id,
      email,
      provider: "stripe",
      stripeSessionId: session.id,
      stripePaymentIntentId: typeof session.payment_intent === "string" ? session.payment_intent : null,
      amount: this.config.productPriceCents,
      currency: this.config.productCurrency,
      status: "pending",
    });
    return { url: session.url, sessionId: session.id, paymentId: payment.id };
  }

  /**
   * Verify a checkout session directly with Stripe and complete the purchase
   * idempotently. Used by the /checkout/success page and by the webhook.
   */
  async verifyAndComplete(sessionId: string): Promise<PaymentVerification> {
    const stripe = this.requireStripe();
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    const payment = await this.storage.getPaymentBySessionId(sessionId);

    if (session.payment_status === "paid") {
      const paymentIntent = typeof session.payment_intent === "string" ? session.payment_intent : null;
      const completed = await this.storage.completePayment(sessionId, paymentIntent);
      const uid = completed?.userId ?? payment?.userId ?? null;
      if (uid) await this.storage.markUserAsPaid(uid);
      return { status: "completed", purchased: true, userId: uid };
    }
    if (session.status === "expired") {
      await this.storage.failPayment(sessionId);
      return { status: "failed", purchased: false, userId: payment?.userId ?? null };
    }
    return { status: "pending", purchased: false, userId: payment?.userId ?? null };
  }

  /**
   * Validate and apply a Stripe webhook. Returns { received: true } even for
   * replays; throws only when the signature is invalid.
   */
  async handleWebhook(rawBody: Buffer | string, signature: string | undefined): Promise<{ received: true; duplicate?: boolean }> {
    const stripe = this.requireStripe();
    if (!this.config.stripeWebhookSecret) throw new Error("STRIPE_WEBHOOK_SECRET is not configured");
    if (!signature) throw new Error("Missing stripe-signature header");
    const event = stripe.webhooks.constructEvent(rawBody, signature, this.config.stripeWebhookSecret);

    // Idempotency: process each event id at most once.
    const isNew = await this.storage.recordWebhookEvent(event.id, event.type);
    if (!isNew) return { received: true, duplicate: true };

    if (event.type === "checkout.session.completed") {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.payment_status === "paid") {
        const paymentIntent = typeof session.payment_intent === "string" ? session.payment_intent : null;
        const payment = await this.storage.completePayment(session.id, paymentIntent);
        const uid = payment?.userId ?? (session.metadata?.userId ? Number.parseInt(session.metadata.userId, 10) : null);
        if (uid && Number.isFinite(uid)) await this.storage.markUserAsPaid(uid);
      }
    } else if (event.type === "checkout.session.expired" || event.type === "checkout.session.async_payment_failed") {
      const session = event.data.object as Stripe.Checkout.Session;
      await this.storage.failPayment(session.id);
    }
    return { received: true };
  }
}
