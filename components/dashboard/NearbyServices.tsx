"use client";

import * as React from "react";
import { ArrowUpRight, MapPin } from "lucide-react";
import { nearbyLink, SERVICES, type NearbyService } from "@/lib/nearby-services";

function ServiceLink({ service, area }: { service: NearbyService; area: string }) {
  const [focus, setFocus] = React.useState("");
  const link = nearbyLink(service, area, focus);
  // A long entry keeps the concise label at every width; below 240 CSS px an entered area does too.
  const label = link.longArea ? link.compactLabel : link.label;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <label className="text-sm text-gray-300">
        {service === "coach" ? "Lesson focus" : "Fitting type"}
        <select
          className="mt-1 block min-h-11 w-full rounded-xl border border-white/20 bg-golf-dark px-2 text-base text-white focus-visible:outline-golf-green min-[240px]:px-3"
          value={focus}
          onChange={(event) => setFocus(event.target.value)}
        >
          <option value="">{service === "coach" ? "All lessons" : "All fittings"}</option>
          {SERVICES[service].focus.map((item) => <option key={item}>{item}</option>)}
        </select>
      </label>
      <a
        href={link.href}
        target="_blank"
        rel="noopener noreferrer"
        className="flex min-h-11 flex-1 flex-col items-center justify-center gap-1 rounded-xl bg-golf-green px-2 py-3 text-center text-sm font-bold text-golf-dark hover:bg-[#22C55E] focus-visible:outline-offset-4 focus-visible:outline-golf-green min-[240px]:flex-row min-[240px]:gap-2 min-[240px]:px-3"
      >
        {label === link.compactLabel ? (
          <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
        ) : (
          <>
            <span className="hidden min-w-0 [overflow-wrap:anywhere] min-[240px]:inline">{label}</span>
            <span className="min-w-0 [overflow-wrap:anywhere] min-[240px]:hidden">{link.compactLabel}</span>
          </>
        )}
        <ArrowUpRight aria-hidden="true" size={18} className="shrink-0" />
        <span className="sr-only"> (opens Google Maps in a new tab)</span>
      </a>
    </div>
  );
}

export default function NearbyServices({ show }: { show: NearbyService | "both" }) {
  const [area, setArea] = React.useState("");
  const hint = React.useId();
  return (
    // Below 240 CSS px the panel reaches 20 px into each 24 px page margin and keeps 8 px of inner padding, and the native
    // field and dropdowns use 8 px padding, so "Near me" and every option show whole at 16 px beside the arrow and clear control.
    // From 240 CSS px the original spacing applies.
    <section className="mb-8 -mx-5 min-w-0 rounded-3xl border border-white/10 bg-golf-surface px-2 py-4 min-[240px]:mx-0 min-[240px]:p-4 sm:p-6">
      {/* Below 240 CSS px the decorative icon sits above smaller heading text, which wraps between words in the panel. */}
      <h2 className="flex flex-col items-start gap-1 text-base font-bold text-white min-[240px]:flex-row min-[240px]:items-center min-[240px]:gap-2 min-[240px]:text-lg">
        <MapPin size={18} className="shrink-0 text-golf-green" aria-hidden="true" />
        <span className="min-w-0 [overflow-wrap:break-word]">
          {show === "both" ? "Local golf services" : show === "coach" ? "Golf lessons nearby" : "Club fitting nearby"}
        </span>
      </h2>
      {show === "both" && <p className="mt-1 text-sm text-golf-green">From tee to green we are with you</p>}
      <p id={hint} className="mt-2 text-sm text-gray-300">
        Leave the area blank for nearby results. Google Maps opens with your search terms only.
        Your swing, lessons and bag stay private.
      </p>
      <label className="mt-4 block text-sm text-gray-300">
        City or ZIP code (optional)
        <input
          type="search"
          autoComplete="off"
          aria-describedby={hint}
          maxLength={80}
          value={area}
          onChange={(event) => setArea(event.target.value)}
          placeholder="Near me"
          className="mt-1 block min-h-11 w-full min-w-0 rounded-xl border border-white/20 bg-golf-dark px-2 text-base text-white placeholder:text-gray-400 focus-visible:outline-golf-green min-[240px]:px-3"
        />
      </label>
      <div className={show === "both" ? "mt-3 grid gap-4 sm:grid-cols-2" : "mt-3 grid grid-cols-1"}>
        {show !== "fitting" && <ServiceLink service="coach" area={area} />}
        {show !== "coach" && <ServiceLink service="fitting" area={area} />}
      </div>
    </section>
  );
}
