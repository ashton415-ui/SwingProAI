import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import NearbyServices from "@/components/dashboard/NearbyServices";

// A1: static rendering cannot type into the field, so the tests below seed the panel's own state in render order (the
// entered area, then each service's focus). Unseeded state keeps React's initial value; no setter runs here.
const seeded = vi.hoisted(() => ({ values: [] as unknown[] }));
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  const useState = (init: unknown) => [seeded.values.length ? seeded.values.shift() : init, () => {}];
  return { ...actual, default: actual, useState };
});
beforeEach(() => {
  seeded.values = [];
});

describe("local golf services", () => {
  for (const show of ["both", "coach", "fitting"] as const) {
    it(`offers the intended Google Maps actions for ${show}`, () => {
      const html = renderToStaticMarkup(<NearbyServices show={show} />);
      const count = show === "both" ? 2 : 1;
      expect(html).toContain("City or ZIP code (optional)");
      expect(html.includes("From tee to green we are with you")).toBe(show === "both");
      expect(html.includes("Find a coach near me")).toBe(show !== "fitting");
      expect(html.includes("Find a club fitting near me")).toBe(show !== "coach");
      expect(html.match(/href="https:\/\/www\.google\.com\/maps\/search\/\?api=1&amp;query=/g)).toHaveLength(count);
      expect(html.match(/target="_blank"/g)).toHaveLength(count);
      expect(html.match(/rel="noopener noreferrer"/g)).toHaveLength(count);
      expect(html.match(/opens Google Maps in a new tab/g)).toHaveLength(count);
      expect(html).not.toContain("<form");
    });
  }
});

type Show = "both" | "coach" | "fitting";
const TITLES: Record<Show, string> = { both: "Local golf services", coach: "Golf lessons nearby", fitting: "Club fitting nearby" };
const ACTIONS = { coach: "Find a coach", fitting: "Find a club fitting" } as const;

function renderWith(show: Show, area: string, ...focus: string[]) {
  seeded.values = [area, ...focus];
  const html = renderToStaticMarkup(<NearbyServices show={show} />);
  expect(seeded.values, "every seeded state was read").toHaveLength(0);
  return html;
}
const toText = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const classes = (s: string) => s.split(/\s+/).filter(Boolean);
function links(html: string) {
  return Array.from(html.matchAll(/<a ([^>]*)>([\s\S]*?)<\/a>/g)).map((m) => {
    const spans = Array.from(m[2].matchAll(/<span class="([^"]*)">([^<]*)<\/span>/g)).map((s) => ({ cls: classes(s[1]), text: s[2] }));
    return {
      href: (m[1].match(/href="([^"]*)"/) ?? [])[1].replace(/&amp;/g, "&"),
      cls: classes((m[1].match(/class="([^"]*)"/) ?? [])[1]),
      labels: spans.filter((s) => !s.cls.includes("sr-only")),
      disclosure: spans.filter((s) => s.cls.includes("sr-only")).map((s) => s.text),
    };
  });
}
const query = (href: string) => new URL(href).searchParams.get("query");
const services = (show: Show) => (show === "both" ? (["coach", "fitting"] as const) : ([show] as const));

describe("A1 — the heading fits a narrow panel", () => {
  for (const show of ["both", "coach", "fitting"] as const) {
    it(`${show}: same h2 text; below 240 CSS px the decorative icon stacks above smaller text, from 240 the original row`, () => {
      const html = renderWith(show, "");
      const h2s = Array.from(html.matchAll(/<h2 class="([^"]*)">([\s\S]*?)<\/h2>/g));
      expect(h2s).toHaveLength(1);
      const [, cls, inner] = h2s[0];
      expect(toText(inner)).toBe(TITLES[show]);
      expect(classes(cls)).toEqual(expect.arrayContaining(["flex", "flex-col", "items-start", "gap-1", "text-base", "font-bold",
        "min-[240px]:flex-row", "min-[240px]:items-center", "min-[240px]:gap-2", "min-[240px]:text-lg"]));
      expect(inner).toMatch(/^<svg [^>]*aria-hidden="true"/);
      expect(inner).toContain(`<span class="min-w-0 [overflow-wrap:break-word]">${TITLES[show]}</span>`);
    });
  }
});

describe("A1 — button wording for ordinary, long and very narrow entries", () => {
  for (const show of ["both", "coach", "fitting"] as const) {
    it(`${show}: nothing entered keeps one "near me" label at every width`, () => {
      for (const link of links(renderWith(show, "", ...services(show).map(() => "")))) {
        expect(link.labels).toHaveLength(1);
        expect(link.labels[0].text).toMatch(/^Find a (coach|club fitting) near me$/);
        expect(link.labels[0].cls).not.toContain("hidden");
        expect(link.labels[0].cls).not.toContain("min-[240px]:hidden");
        expect(link.disclosure).toEqual([" (opens Google Maps in a new tab)"]);
      }
    });

    it(`${show}: an ordinary ZIP shows the full label from 240 CSS px and the concise action below it; the search is unchanged`, () => {
      const ls = links(renderWith(show, "02115"));
      expect(ls).toHaveLength(services(show).length);
      ls.forEach((link, i) => {
        const service = services(show)[i];
        const [wide, narrow] = link.labels;
        expect(link.labels).toHaveLength(2);
        expect(wide.text).toBe(`${ACTIONS[service]} in 02115`);
        expect(wide.cls).toEqual(expect.arrayContaining(["hidden", "min-[240px]:inline"]));
        expect(narrow.text).toBe(ACTIONS[service]);
        expect(narrow.cls).toContain("min-[240px]:hidden");
        expect(narrow.cls).not.toContain("hidden");
        expect(query(link.href)).toBe(`${service === "coach" ? "golf coach" : "golf club fitting"} in 02115`);
        expect(link.disclosure).toEqual([" (opens Google Maps in a new tab)"]);
        // the touch target and the wide-layout classes are kept; below 240 CSS px the arrow stacks under the label
        expect(link.cls).toEqual(expect.arrayContaining(["min-h-11", "flex-1", "flex-col", "px-2", "min-[240px]:flex-row",
          "min-[240px]:gap-2", "min-[240px]:px-3"]));
      });
    });

    it(`${show}: a long entry is not repeated in the buttons; it stays in the field and in the full search`, () => {
      for (const area of ["f".repeat(80), "Rancho Santa Margarita, California 92688, United States"]) {
        const html = renderWith(show, area);
        expect(html).toContain(`value="${area}"`); // still in the field
        expect(toText(html)).not.toContain(area); // never visible text
        expect(html).toContain('maxLength="80"');
        links(html).forEach((link, i) => {
          const service = services(show)[i];
          expect(link.labels).toEqual([{ cls: ["min-w-0", "[overflow-wrap:anywhere]"], text: ACTIONS[service] }]);
          expect(query(link.href)).toBe(`${service === "coach" ? "golf coach" : "golf club fitting"} in ${area}`);
          expect(new URL(link.href).origin + new URL(link.href).pathname).toBe("https://www.google.com/maps/search/");
          expect(link.disclosure).toEqual([" (opens Google Maps in a new tab)"]);
        });
      }
    });
  }

  it("the field keeps its search semantics, optional wording, hint and 80-character limit", () => {
    const html = renderWith("both", "");
    const inputs = html.match(/<input [^>]*>/g) ?? [];
    expect(inputs).toHaveLength(1);
    const input = inputs[0] ?? "";
    for (const attr of ['type="search"', 'autoComplete="off"', 'maxLength="80"', 'placeholder="Near me"', 'value=""']) expect(input).toContain(attr);
    const describedBy = (input.match(/aria-describedby="([^"]+)"/) ?? [])[1];
    expect(html).toContain(`<p id="${describedBy}"`);
    expect(html).toContain("City or ZIP code (optional)");
  });
});

describe("A1 — Putting is a lesson focus, independent of any swing history", () => {
  const options = (html: string) =>
    Array.from(html.matchAll(/<select [^>]*>([\s\S]*?)<\/select>/g)).map((m) =>
      Array.from(m[1].matchAll(/<option[^>]*>([^<]*)<\/option>/g)).map((o) => o[1]));

  it("the lesson focus offers Putting; the fitting type does not", () => {
    expect(options(renderWith("coach", ""))).toEqual([["All lessons", "Full swing", "Short game", "Putting", "Beginner", "Junior"]]);
    expect(options(renderWith("fitting", ""))).toEqual([["All fittings", "Full bag", "Driver", "Irons", "Wedges", "Putter"]]);
    expect(options(renderWith("both", ""))).toEqual([
      ["All lessons", "Full swing", "Short game", "Putting", "Beginner", "Junior"],
      ["All fittings", "Full bag", "Driver", "Irons", "Wedges", "Putter"],
    ]);
  });

  it("choosing Putting selects it and searches for putting lessons; the panel itself renders no history label", () => {
    const html = renderWith("coach", "", "Putting");
    expect(html).toMatch(/<option selected="">Putting<\/option>/);
    expect(query(links(html)[0].href)).toBe("Putting golf coach near me");
    expect(toText(html)).not.toMatch(/Full Swing/);
  });
});

describe("A2 — the native field and dropdowns keep their text below 240 CSS px", () => {
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const tags = (html: string, name: string) => Array.from(html.matchAll(new RegExp(`<${name} ([^>]*)>`, "g"))).map((m) => m[1]);
  const cls = (attrs: string) => classes((attrs.match(/class="([^"]*)"/) ?? [])[1] ?? "");
  // A1's breakpoint: below 240 CSS px the unprefixed classes apply; min-[240px]: (min-width: 240px) restores the original spacing
  const WIDE = /^min-\[240px\]:/;
  const SPACING = /^-?(m|p)[xylrtb]?-\d+(\.\d+)?$/;

  for (const show of ["both", "coach", "fitting"] as const) {
    it(`${show}: below 240 CSS px the panel reaches 20 px into each page margin with 8 px padding; from 240 px the original spacing`, () => {
      const sections = tags(renderWith(show, ""), "section");
      expect(sections).toHaveLength(1);
      const c = cls(sections[0]);
      expect(c).toEqual(expect.arrayContaining(["mb-8", "min-w-0", "rounded-3xl", "border", "border-white/10", "bg-golf-surface", "sm:p-6"]));
      expect(c.filter((x) => SPACING.test(x)).sort()).toEqual(["-mx-5", "mb-8", "px-2", "py-4"]);
      expect(c.filter((x) => WIDE.test(x))).toEqual(["min-[240px]:mx-0", "min-[240px]:p-4"]);
      expect(c.some((x) => /overflow|truncate|text-ellipsis|whitespace-nowrap/.test(x))).toBe(false);
    });

    it(`${show}: the field and every dropdown keep 16 px text, 44 px height and full width; below 240 CSS px only their side padding narrows`, () => {
      const html = renderWith(show, "", ...services(show).map(() => ""));
      const controls = [...tags(html, "input"), ...tags(html, "select")];
      expect(controls).toHaveLength(services(show).length + 1);
      for (const attrs of controls) {
        const c = cls(attrs);
        expect(c).toEqual(expect.arrayContaining(["block", "min-h-11", "w-full", "rounded-xl", "border", "text-base", "text-white"]));
        expect(c.filter((x) => SPACING.test(x)).sort()).toEqual(["mt-1", "px-2"]);
        expect(c.filter((x) => WIDE.test(x))).toEqual(["min-[240px]:px-3"]);
        expect(c.some((x) => /(^|:)(text-(xs|sm)|truncate|text-ellipsis|appearance-none|hidden|overflow-\S+)$/.test(x))).toBe(false);
      }
      const input = tags(html, "input")[0];
      for (const attr of ['type="search"', 'placeholder="Near me"', 'maxLength="80"']) expect(input).toContain(attr);
    });
  }

  it("the narrow spacing changes spacing only: nothing in the panel is hidden, shrunk, cut short or scrolled sideways", () => {
    for (const show of ["both", "coach", "fitting"] as const) {
      const html = renderWith(show, "02115", ...services(show).map(() => ""));
      const own = [...tags(html, "section"), ...tags(html, "input"), ...tags(html, "select")].flatMap(cls);
      expect(own.filter((x) => WIDE.test(x)).every((x) => SPACING.test(x.replace(WIDE, "")))).toBe(true);
      const all = Array.from(html.matchAll(/class="([^"]*)"/g)).flatMap((m) => classes(m[1]));
      expect(all.some((x) => /truncate|text-ellipsis|line-clamp|overflow-x-(auto|scroll)|^max-/.test(x))).toBe(false);
    }
  });

  it("the 20 px it reclaims stays inside the 24 px side padding around the panel on all three pages", () => {
    const wrapper = (file: string, usage: string) => {
      const src = readFileSync(path.join(ROOT, file), "utf8");
      const at = src.indexOf(usage);
      expect(at, `${file} renders ${usage}`).toBeGreaterThan(0);
      const ret = src.lastIndexOf("return (", at);
      return src.slice(ret, at);
    };
    expect(wrapper("app/(dashboard)/dashboard/page.tsx", '<NearbyServices show="both" />')).toMatch(/^return \(\s*<div className="max-w-7xl mx-auto px-6 py-10">/);
    expect(wrapper("app/(dashboard)/lessons/page.tsx", '<NearbyServices show="coach" />')).toMatch(/^return \(\s*<div className="max-w-3xl mx-auto px-6 py-10">/);
    expect(wrapper("app/(dashboard)/bag/BagPageClient.tsx", '<NearbyServices show="fitting" />')).toMatch(/^return \(\s*<div className="p-6 lg:p-8">\s*<div className="max-w-3xl mx-auto">/);
  });
});
