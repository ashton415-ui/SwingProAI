import { createClient, getServerSession } from "@/utils/supabase/server";
import { redirect } from "next/navigation";
import { CheckCircle, CreditCard, Zap } from "lucide-react";
import { CheckoutButton } from "@/components/CheckoutButton";
import { canManageBilling } from "@/lib/billing/manage-billing-eligibility";
import { CHECKOUT_AVAILABLE } from "@/lib/billing/checkout-availability";

// Only capabilities the server actually grants per tier are listed. Putting
// analysis and putting suggestions are server-gated to Birdie and Eagle; plan
// details beyond that are being revised and are not promised here.
const PLANS = [
  {
    id: "par" as const,
    name: "Par",
    price: "$7.99",
    period: "/ month",
    target: "Entry Membership",
    features: [] as string[],
  },
  {
    id: "birdie" as const,
    name: "Birdie",
    price: "$14.99",
    period: "/ month",
    target: "Putting Membership",
    features: ["AI putting stroke analysis", "Putting practice suggestions"],
  },
  {
    id: "eagle" as const,
    name: "Eagle",
    price: "$24.99",
    period: "/ month",
    target: "Full Membership",
    features: ["Everything in Birdie"],
  },
];

const PAUSED_MESSAGE =
  "New memberships are temporarily paused while we update our plans. Your free account, swing analysis, and history are unaffected.";

/** Statuses with a live Stripe subscription: these golfers manage, not buy. */
const LIVE_SUBSCRIPTION_STATUSES = ["active", "trialing", "past_due"];

const STATUS_COPY: Record<string, string> = {
  active: "Active",
  trialing: "Free trial",
  past_due: "Payment past due. Update your payment method in Manage billing.",
};

const BILLING_NOTICES: Record<string, string> = {
  unavailable: "Billing management is unavailable right now. Please try again shortly.",
  "auth-unavailable": "We couldn't confirm your session. Please try again shortly.",
};

/** Checkout outcomes. Generic by design: no billing identifier or provider detail. */
const CHECKOUT_NOTICES: Record<string, string> = {
  "in-progress": "A checkout is already in progress. Finish it, or try again in a few minutes.",
  processing: "Your checkout is complete and your plan is being activated. This page will update shortly.",
  "existing-subscription": "You already have a subscription. Use Manage billing to review it.",
  unavailable: "Checkout is unavailable right now. Please try again shortly.",
  "auth-unavailable": "We couldn't confirm your session. Please try again shortly.",
  paused: "Checkout did not start: new memberships are paused. You have not been charged.",
};

/**
 * P23: one read of the account's own row. Only a row the read actually returned counts: no row, a query error (the client
 * also reports a failed request this way) or a read that throws gives null, so nothing about the plan is inferred from it.
 * Next.js control flow that escapes the read (an error carrying a string digest, such as a redirect) is rethrown unchanged.
 */
async function readOwnRow<Response extends { data: unknown; error: unknown }>(
  read: () => PromiseLike<Response>,
): Promise<NonNullable<Response["data"]> | null> {
  try {
    const { data, error } = await read();
    return !error && data !== null && typeof data === "object" ? data : null;
  } catch (failure) {
    if (typeof (failure as { digest?: unknown } | null)?.digest === "string") throw failure;
    return null;
  }
}

/**
 * P23: the page when its own read failed — fixed wording and one retry, a full page load of this route made only when
 * pressed. No plan, price, notice or billing control: none of them can be known without the row. On short screens (the
 * shell's own 459 px height step) the spacing tightens so the message starts on the first screen; the transparent border
 * is what forced colours paint as the retry's outline.
 */
function PlanUnavailable() {
  return (
    <div className="px-3 min-[256px]:px-6 py-10 [@media(max-height:459px)]:py-4">
      <div className="max-w-xl mx-auto text-center">
        <h1 className="text-2xl min-[200px]:text-4xl md:text-6xl font-black italic tracking-tighter uppercase text-white pr-[0.12em]">
          Plan &amp; Billing
        </h1>
        <p role="alert" className="mt-8 [@media(max-height:459px)]:mt-4 px-5 py-4 rounded-2xl border border-amber-400/20 bg-amber-400/10 text-amber-300 text-sm font-medium">
          We couldn&apos;t load your plan.
        </p>
        {/* A plain link: the retry is a full page load, so the browser's router cache can never answer it */}
        <a href="/upgrade"
          className="mt-6 [@media(max-height:459px)]:mt-4 inline-flex min-h-[44px] items-center justify-center px-6 py-3.5 border border-transparent bg-golf-green text-golf-dark font-black uppercase tracking-widest rounded-2xl text-[10px] hover:bg-[#22C55E] transition-all"
        >
          Try again
        </a>
      </div>
    </div>
  );
}

export default async function UpgradePage({
  searchParams,
}: {
  searchParams?: { billing?: string | string[]; checkout?: string | string[] };
}) {
  const session = await getServerSession();
  if (!session) redirect("/login");

  const supabase = await createClient();
  const profile = await readOwnRow(() =>
    supabase
      .from("users")
      .select("subscription_status, subscription_tier, role, stripe_customer_id")
      .eq("id", session.user.id)
      .single(),
  );
  if (profile === null) return <PlanUnavailable />;

  const currentTier = profile?.subscription_tier ?? "none";
  const isAdmin = profile?.role === "admin";

  // Decided here on the server; only booleans and labels reach the page.
  const status = profile?.subscription_status ?? "none";
  const canManage = canManageBilling(profile?.stripe_customer_id, status);
  const hasLiveSubscription = canManage && LIVE_SUBSCRIPTION_STATUSES.includes(status);
  const currentPlanName = hasLiveSubscription ? PLANS.find((p) => p.id === currentTier)?.name ?? null : null;
  // P23: a canceled plan has ended, whatever tier is still stored with it
  const planEnded = status === "canceled";

  const billing = searchParams?.billing;
  const checkout = searchParams?.checkout;
  const billingNotice =
    (typeof billing === "string" ? BILLING_NOTICES[billing] ?? null : null) ??
    (typeof checkout === "string" ? CHECKOUT_NOTICES[checkout] ?? null : null);

  return (
    <div className="px-3 min-[256px]:px-6 py-10">
      <div className="max-w-6xl mx-auto">
        {/* Header */}
        <div className="text-center mb-12">
          <div className="inline-flex items-center gap-2 px-4 py-2 bg-golf-green/10 border border-golf-green/20 rounded-full text-golf-green text-[10px] font-bold tracking-[0.2em] uppercase mb-6">
            <Zap size={10} fill="currentColor" />
            Choose Your Plan
          </div>
          <h1 className="text-2xl min-[200px]:text-4xl md:text-6xl font-black italic tracking-tighter uppercase text-white pr-[0.12em]">
            Unlock Your Game
          </h1>
          {isAdmin && CHECKOUT_AVAILABLE && (
            <div className="mt-4 inline-flex items-center gap-2 px-4 py-2 bg-red-500/10 border border-red-500/20 rounded-full text-red-400 text-[9px] font-black uppercase tracking-widest">
              Admin View — Checkout links are live Stripe sessions
            </div>
          )}
        </div>

        {!CHECKOUT_AVAILABLE && (
          <div
            role="status"
            className="max-w-xl mx-auto mb-8 px-5 py-4 rounded-2xl border border-golf-green/20 bg-golf-green/10 text-golf-green text-sm font-medium text-center"
          >
            {PAUSED_MESSAGE}
          </div>
        )}

        {billingNotice && (
          <div
            role="status"
            className="max-w-xl mx-auto mb-8 px-5 py-4 rounded-2xl border border-amber-400/20 bg-amber-400/10 text-amber-300 text-sm font-medium text-center"
          >
            {billingNotice}
          </div>
        )}

        {/* Plan & Billing — server-decided; no billing identifier is rendered */}
        {canManage && (
          <div className="max-w-xl mx-auto mb-12 bg-golf-surface rounded-3xl min-[320px]:rounded-5xl p-3 min-[200px]:p-4 min-[320px]:p-8 border border-golf-green/20">
            <p className="text-[10px] font-black uppercase tracking-[0.2em] text-golf-green">Plan &amp; Billing</p>
            {hasLiveSubscription ? (
              <>
                <h2 className="text-base min-[220px]:text-xl min-[280px]:text-2xl font-black italic tracking-tighter uppercase text-white mt-3 pr-[0.12em]">
                  {currentPlanName ?? "Your plan"}
                </h2>
                <p className="text-sm text-gray-400 mt-1">{STATUS_COPY[status]}</p>
              </>
            ) : (
              <h2 className="text-base min-[220px]:text-xl min-[280px]:text-2xl font-black italic tracking-tighter normal-case min-[200px]:uppercase text-white mt-3 pr-[0.12em]">
                Your subscription has ended
              </h2>
            )}
            <form method="POST" action="/api/stripe/portal" className="mt-6">
              <button
                type="submit"
                className="w-full min-h-[44px] py-3.5 flex items-center justify-center gap-2 bg-golf-green text-golf-dark font-black uppercase tracking-widest rounded-2xl text-[10px] hover:bg-[#22C55E] transition-all"
              >
                <CreditCard size={14} />
                Manage billing
              </button>
            </form>
          </div>
        )}

        {/* Pricing Cards — live subscribers manage their plan above instead */}
        {!hasLiveSubscription && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {PLANS.map((plan) => {
            // the stored tier's card keeps its inert slot; for a canceled plan it reads "Plan ended", never "Current Plan"
            const isStoredTier = currentTier === plan.id;

            return (
              <div
                key={plan.id}
                className="relative bg-golf-surface rounded-3xl min-[320px]:rounded-5xl p-3 min-[200px]:p-4 min-[320px]:p-8 border border-white/5 flex flex-col"
              >
                <div className="mb-8">
                  <h3 className="text-xl min-[200px]:text-2xl font-black italic tracking-tighter uppercase text-white">
                    {plan.name}
                  </h3>
                  <p className="text-[9px] font-bold uppercase tracking-widest text-gray-400 mt-1">
                    {plan.target}
                  </p>
                  <div className="flex flex-wrap items-end gap-x-1 mt-5 md:flex-col md:items-start xl:flex-row xl:items-end">
                    <span className="text-2xl min-[200px]:text-4xl font-mono font-black text-white whitespace-nowrap">{plan.price}</span>
                    <span className="text-gray-400 mb-1 text-sm whitespace-nowrap">{plan.period}</span>
                  </div>
                </div>

                <ul className="space-y-3.5 flex-1 mb-8">
                  {plan.features.map((f) => (
                    <li key={f} className="flex items-start gap-2.5 text-sm text-gray-400">
                      <CheckCircle size={14} className="text-golf-green shrink-0 mt-0.5" />
                      {f}
                    </li>
                  ))}
                  <li className="text-xs text-gray-400">Plan details are being updated.</li>
                </ul>

                {isStoredTier ? (
                  <div className="w-full px-3 py-3.5 text-center bg-white/5 border border-white/10 text-gray-400 font-black uppercase tracking-widest rounded-2xl text-[10px]">
                    {planEnded ? "Plan ended" : "Current Plan"}
                  </div>
                ) : CHECKOUT_AVAILABLE ? (
                  <CheckoutButton
                    plan={plan.id}
                    label={`Get ${plan.name}`}
                    className="w-full py-3.5 font-black uppercase tracking-widest rounded-2xl transition-all text-[10px] disabled:opacity-60 bg-white/5 border border-white/10 text-white hover:bg-white/10"
                  />
                ) : (
                  <div
                    aria-disabled="true"
                    className="w-full min-h-[44px] px-3 py-3.5 flex items-center justify-center text-center bg-white/5 border border-white/10 text-gray-400 font-black uppercase tracking-widest rounded-2xl text-[10px] cursor-not-allowed"
                  >
                    Temporarily unavailable
                  </div>
                )}
              </div>
            );
          })}
        </div>
        )}

        <p className="text-center text-[10px] font-bold uppercase tracking-widest text-gray-400 mt-10">
          Secured by Stripe
        </p>
      </div>
    </div>
  );
}
