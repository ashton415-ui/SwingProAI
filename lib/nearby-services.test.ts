import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "vitest";
import { LABEL_AREA_LIMIT, nearbyLink, SERVICES } from "./nearby-services";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("golfer-initiated Maps search", () => {
  it("uses each nearby action when no city or ZIP was entered", () => {
    for (const area of ["", "   ", "\n\t"]) {
      const coach = nearbyLink("coach", area);
      const fitting = nearbyLink("fitting", area);
      assert.equal(coach.label, "Find a coach near me");
      assert.equal(fitting.label, "Find a club fitting near me");
      assert.equal(new URL(coach.href).searchParams.get("query"), "golf coach near me");
      assert.equal(new URL(fitting.href).searchParams.get("query"), "golf club fitting near me");
    }
  });

  it("keeps leading zeroes, normalizes whitespace and updates both actions", () => {
    assert.equal(nearbyLink("coach", " 02115 ").label, "Find a coach in 02115");
    assert.equal(nearbyLink("fitting", " San    Diego, CA ").label, "Find a club fitting in San Diego, CA");
    assert.equal(new URL(nearbyLink("coach", "02115", "Putting").href).searchParams.get("query"), "Putting golf coach in 02115");
  });

  it("keeps all focus choices specific to the service", () => {
    for (const service of ["coach", "fitting"] as const) {
      for (const focus of SERVICES[service].focus) {
        const url = new URL(nearbyLink(service, "", focus).href);
        assert.equal(url.searchParams.get("query"), `${focus} ${SERVICES[service].query} near me`);
      }
    }
    assert.deepEqual(nearbyLink("coach", "", "Irons"), nearbyLink("coach", ""));
    assert.deepEqual(nearbyLink("fitting", "", "Putting"), nearbyLink("fitting", ""));
  });

  it("treats accents, separators and URL-like text as search text only", () => {
    const area = "Québec & Bay+?api=0#//example.invalid";
    const url = new URL(nearbyLink("fitting", area, "Driver").href);
    assert.equal(url.origin, "https://www.google.com");
    assert.equal(url.pathname, "/maps/search/");
    assert.equal(url.hash, "");
    assert.deepEqual(Array.from(url.searchParams.entries()), [
      ["api", "1"], ["query", "Driver golf club fitting in " + area],
    ]);
  });

  it("bounds user-entered area length", () => {
    assert.equal(nearbyLink("coach", "a".repeat(100)).label, "Find a coach in " + "a".repeat(80));
  });
});

describe("concise button wording for long or narrow entries (A1)", () => {
  const query = (href: string) => new URL(href).searchParams.get("query");

  it("nothing entered keeps \"near me\" in both wordings", () => {
    for (const area of ["", "   ", "\n\t"]) {
      assert.deepEqual(
        [nearbyLink("coach", area).compactLabel, nearbyLink("fitting", area).compactLabel],
        ["Find a coach near me", "Find a club fitting near me"],
      );
      assert.equal(nearbyLink("coach", area).longArea, false);
    }
  });

  it("an ordinary ZIP or short city keeps its full label; the concise wording names no place", () => {
    for (const [area, place] of [["02115", "02115"], [" 02115-1234 ", "02115-1234"], ["San   Diego, CA", "San Diego, CA"], ["Québec", "Québec"]]) {
      const coach = nearbyLink("coach", area);
      const fitting = nearbyLink("fitting", area);
      assert.equal(coach.longArea, false);
      assert.equal(coach.label, `Find a coach in ${place}`);
      assert.equal(fitting.label, `Find a club fitting in ${place}`);
      assert.equal(coach.compactLabel, "Find a coach");
      assert.equal(fitting.compactLabel, "Find a club fitting");
      assert.equal(query(coach.href), `golf coach in ${place}`);
    }
  });

  it("a long entry is flagged after whitespace is normalized: up to 24 characters is ordinary, 25 or more is long", () => {
    assert.equal(LABEL_AREA_LIMIT, 24);
    assert.equal(nearbyLink("coach", "b".repeat(24)).longArea, false);
    assert.equal(nearbyLink("coach", "b".repeat(25)).longArea, true);
    assert.equal(nearbyLink("coach", `  ${"c".repeat(12)}      ${"c".repeat(11)}  `).longArea, false); // 24 after normalizing
    assert.equal(nearbyLink("coach", `${"c".repeat(12)}  ${"c".repeat(12)}`).longArea, true); // 25 after normalizing
  });

  it("a long entry changes only the wording: the search keeps the full normalized area (bounded at 80) and the same destination", () => {
    const spaced = "Rancho Santa Margarita, California 92688, United States of America, North District";
    for (const area of ["d".repeat(80), "e".repeat(120), spaced]) {
      const place = area.trim().replace(/\s+/g, " ").slice(0, 80);
      for (const [service, action, subject] of [["coach", "Find a coach", "golf coach"], ["fitting", "Find a club fitting", "golf club fitting"]] as const) {
        const link = nearbyLink(service, area);
        assert.equal(link.longArea, true);
        assert.equal(link.compactLabel, action);
        assert.equal(link.label, `${action} in ${place}`);
        const url = new URL(link.href);
        assert.equal(url.origin + url.pathname, "https://www.google.com/maps/search/");
        assert.deepEqual(Array.from(url.searchParams.entries()), [["api", "1"], ["query", `${subject} in ${place}`]]);
        assert.equal(link.href, nearbyLink(service, place).href);
      }
    }
  });

  it("Putting stays a lesson focus (and only a lesson focus), whatever else the page shows", () => {
    assert.ok(SERVICES.coach.focus.includes("Putting"));
    assert.ok(!SERVICES.fitting.focus.includes("Putting"));
    assert.equal(query(nearbyLink("coach", "", "Putting").href), "Putting golf coach near me");
    assert.equal(query(nearbyLink("coach", "z".repeat(30), "Putting").href), `Putting golf coach in ${"z".repeat(30)}`);
    assert.equal(nearbyLink("coach", "", "Putting").compactLabel, "Find a coach near me");
  });
});

describe("nothing typed is kept or logged (A1)", () => {
  it("the panel and its link builder use no storage, logging, network or location API", () => {
    for (const file of ["lib/nearby-services.ts", "components/dashboard/NearbyServices.tsx"]) {
      const src = readFileSync(path.join(ROOT, file), "utf8");
      assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB|document\.cookie|console\.|fetch\(|sendBeacon|navigator\.|geolocation|XMLHttpRequest/, file);
    }
  });
});
