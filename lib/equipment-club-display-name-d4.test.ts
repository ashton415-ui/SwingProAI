/**
 * EQDS1 D4 — the shared saved-club display name.
 *
 * The helper is pure and synchronous, so unlike this repository's schema and
 * component suites it is exercised as real code rather than as a source
 * contract. A few static assertions remain at the end for the properties that
 * only source can prove: that the designation vocabulary is not transcribed
 * here, and that the separator lives in exactly one place.
 *
 * The load-bearing cases are the fail-closed ones. A designation the row cannot
 * legally hold must never reach a label, and no field other than
 * `club_designation` may ever produce a prefix.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  getClubDisplayName,
  CLUB_DISPLAY_NAME_SEPARATOR,
  type ClubDisplayNameInput,
} from "./equipment/club-display-name";
import type { ClubDesignation, ClubType } from "../types/database";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(__dirname, "..");
const HELPER_FILE = "lib/equipment/club-display-name.ts";

function readSource(relativePath: string): string {
  return readFileSync(path.join(repoRoot, relativePath), "utf8").replace(/\r\n/g, "\n");
}

const NEWLINE = String.fromCharCode(10);

/**
 * Strips comments so "must not contain" assertions describe executable code.
 * The helper's own documentation names the things it deliberately does not do
 * — Supabase, loft, shaft, snapshots — and that prose must not fail the very
 * test forbidding them. String literals are preserved.
 */
function stripTsComments(source: string): string {
  let out = "";
  let i = 0;
  let quote: string | null = null;
  while (i < source.length) {
    const two = source.slice(i, i + 2);
    if (quote === null && two === "//") {
      const nl = source.indexOf(NEWLINE, i);
      i = nl === -1 ? source.length : nl;
      continue;
    }
    if (quote === null && two === "/*") {
      const end = source.indexOf("*/", i + 2);
      i = end === -1 ? source.length : end + 2;
      continue;
    }
    const c = source[i];
    if (quote !== null) {
      if (c === "\\") {
        out += source.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'" || c === "`") {
      quote = c;
    }
    out += c;
    i += 1;
  }
  return out;
}

/** A canonical (non-custom) saved row, overridable per case. */
function club(overrides: Partial<ClubDisplayNameInput> = {}): ClubDisplayNameInput {
  return {
    club_type: "Iron" as ClubType,
    club_designation: null,
    brand: "PING",
    model: "G440",
    custom_club: false,
    custom_brand: null,
    custom_model: null,
    ...overrides,
  };
}

/**
 * Forces a value the production types forbid, so the runtime fail-closed
 * behaviour can be proven. Used only where an impossible row must be simulated
 * — the production input type is deliberately not widened to accommodate it.
 */
function forceDesignation(value: string): ClubDesignation {
  return value as ClubDesignation;
}

// ============================================================================
// 1–4. A valid designation leads the name.
// ============================================================================

describe("D4 display name — valid designation is prefixed", () => {
  it("prefixes a wood designation", () => {
    expect(
      getClubDisplayName(club({ club_type: "Wood", club_designation: "3W", model: "G430 Max" }))
    ).toBe("3W · PING G430 Max");
  });

  it("prefixes a hybrid designation", () => {
    expect(
      getClubDisplayName(club({ club_type: "Hybrid", club_designation: "4H" }))
    ).toBe("4H · PING G440");
  });

  it("prefixes an iron designation", () => {
    expect(getClubDisplayName(club({ club_designation: "7I" }))).toBe("7I · PING G440");
  });

  it("prefixes a wedge designation", () => {
    expect(
      getClubDisplayName(club({ club_type: "Wedge", club_designation: "SW", model: "Glide 4.0" }))
    ).toBe("SW · PING Glide 4.0");
  });

  it("accepts PW under both Iron and Wedge, as the database does", () => {
    expect(getClubDisplayName(club({ club_type: "Iron", club_designation: "PW" }))).toBe(
      "PW · PING G440"
    );
    expect(getClubDisplayName(club({ club_type: "Wedge", club_designation: "PW" }))).toBe(
      "PW · PING G440"
    );
  });

  it("uses exactly one space, a middle dot, and one space", () => {
    expect(CLUB_DISPLAY_NAME_SEPARATOR).toBe(" · ");
    expect(getClubDisplayName(club({ club_designation: "7I" }))).toBe(
      `7I${CLUB_DISPLAY_NAME_SEPARATOR}PING G440`
    );
  });
});

// ============================================================================
// 5–9. Fail-closed: null, Driver/Putter, incompatible, unknown.
// ============================================================================

describe("D4 display name — fails closed to the identity name", () => {
  it("leaves an undesignated row exactly as it was before D4", () => {
    expect(getClubDisplayName(club())).toBe("PING G440");
    expect(getClubDisplayName(club())).not.toContain(CLUB_DISPLAY_NAME_SEPARATOR);
  });

  it("never prefixes a driver, whatever is stored", () => {
    expect(getClubDisplayName(club({ club_type: "Driver", club_designation: null }))).toBe(
      "PING G440"
    );
    for (const d of ["3W", "7I", "PW", "SW"]) {
      expect(
        getClubDisplayName(
          club({ club_type: "Driver", club_designation: forceDesignation(d) })
        ),
        `Driver must not be labelled "${d}"`
      ).toBe("PING G440");
    }
  });

  it("never prefixes a putter, whatever is stored", () => {
    expect(getClubDisplayName(club({ club_type: "Putter", club_designation: null }))).toBe(
      "PING G440"
    );
    for (const d of ["3W", "7I", "PW", "SW"]) {
      expect(
        getClubDisplayName(
          club({ club_type: "Putter", club_designation: forceDesignation(d) })
        ),
        `Putter must not be labelled "${d}"`
      ).toBe("PING G440");
    }
  });

  it("drops a designation that is real but illegal for this club type", () => {
    expect(
      getClubDisplayName(club({ club_type: "Wood", club_designation: forceDesignation("7I") }))
    ).toBe("PING G440");
    expect(
      getClubDisplayName(club({ club_type: "Iron", club_designation: forceDesignation("3W") }))
    ).toBe("PING G440");
    expect(
      getClubDisplayName(club({ club_type: "Hybrid", club_designation: forceDesignation("SW") }))
    ).toBe("PING G440");
  });

  it("drops a designation that is not in the vocabulary at all", () => {
    for (const junk of ["", "  ", "7 I", "7i", "Unknown", "Other", "N/A", "13I", "ZZ"]) {
      expect(
        getClubDisplayName(club({ club_designation: forceDesignation(junk) })),
        `"${junk}" must not be labelled`
      ).toBe("PING G440");
    }
  });
});

// ============================================================================
// 10–17. Identity precedence is preserved exactly.
// ============================================================================

describe("D4 display name — identity precedence is unchanged", () => {
  it("prefers custom brand and model on a custom row", () => {
    expect(
      getClubDisplayName(
        club({
          custom_club: true,
          custom_brand: "Acme",
          custom_model: "Prototype",
          brand: "PING",
          model: "G440",
        })
      )
    ).toBe("Acme Prototype");
  });

  it("falls back from custom brand to the legacy brand", () => {
    expect(
      getClubDisplayName(
        club({ custom_club: true, custom_brand: null, brand: "PING", custom_model: "Prototype" })
      )
    ).toBe("PING Prototype");
  });

  it("falls back from custom model to the legacy model", () => {
    expect(
      getClubDisplayName(
        club({ custom_club: true, custom_brand: "Acme", custom_model: null, model: "G440" })
      )
    ).toBe("Acme G440");
  });

  it('falls back to "Custom" when a custom row has no brand text at all', () => {
    expect(
      getClubDisplayName(
        club({
          custom_club: true,
          custom_brand: null,
          brand: null,
          custom_model: null,
          model: null,
        })
      )
    ).toBe("Custom");
  });

  it("keeps saved brand and model on a non-custom row", () => {
    expect(getClubDisplayName(club())).toBe("PING G440");
  });

  it("handles brand-only and model-only rows", () => {
    expect(getClubDisplayName(club({ model: null }))).toBe("PING");
    expect(getClubDisplayName(club({ brand: null }))).toBe("G440");
  });

  it("falls back to the club type when no identity text is usable", () => {
    expect(getClubDisplayName(club({ brand: null, model: null }))).toBe("Iron");
    expect(getClubDisplayName(club({ club_type: "Putter", brand: "", model: "" }))).toBe("Putter");
  });

  it("names a designated row that carries no brand or model", () => {
    expect(
      getClubDisplayName(club({ club_designation: "7I", brand: null, model: null }))
    ).toBe("7I · Iron");
  });

  it("prefixes a custom row the same way", () => {
    expect(
      getClubDisplayName(
        club({
          club_type: "Wood",
          club_designation: "3W",
          custom_club: true,
          custom_brand: "Acme",
          custom_model: "Prototype",
        })
      )
    ).toBe("3W · Acme Prototype");
  });
});

// ============================================================================
// 18. Nothing but the stored designation may produce a prefix.
// ============================================================================

describe("D4 display name — no inference", () => {
  it("ignores every field that is not club_designation", () => {
    // A 7-iron's typical loft, an iron-sounding model, and a primary flag are
    // all present; none of them may manufacture a designation.
    const inferable = {
      ...club({ club_designation: null, model: "G440 7-Iron" }),
      loft_deg: 30.5,
      shaft_flex: "Regular",
      shaft_weight: 105,
      is_primary: true,
      equipment_model_id: "11111111-1111-4111-8111-111111111111",
      manufacturer_id: "22222222-2222-4222-8222-222222222222",
    } as unknown as ClubDisplayNameInput;

    const name = getClubDisplayName(inferable);
    expect(name).toBe("PING G440 7-Iron");
    expect(name, "no designation may be invented from other fields").not.toContain(
      CLUB_DISPLAY_NAME_SEPARATOR
    );
  });

  it("reads no catalog, database or telemetry source", () => {
    const source = stripTsComments(readSource(HELPER_FILE));
    for (const forbidden of [
      "supabase",
      "fetch(",
      "await ",
      "async ",
      "equipment_model",
      "manufacturer_id",
      "loft",
      "shaft",
      "telemetry",
      "snapshot",
      "react",
      "useState",
    ]) {
      expect(source.toLowerCase(), `${HELPER_FILE}: "${forbidden}" would make the helper impure`)
        .not.toContain(forbidden.toLowerCase());
    }
  });

  it("delegates compatibility rather than transcribing the vocabulary", () => {
    const source = stripTsComments(readSource(HELPER_FILE));
    expect(source).toContain('from "@/lib/equipment/club-designation-options"');
    expect(source).toContain("isClubDesignationValidFor");
    for (const token of ["2W", "3W", "1H", "7I", "9I", "PW", "AW", "GW", "SW", "LW"]) {
      expect(
        source,
        `${HELPER_FILE}: "${token}" must come from the D1-derived helper`
      ).not.toContain(`"${token}"`);
    }
    expect(source, `${HELPER_FILE}: the union is owned by types/database.ts`).not.toMatch(
      /type\s+ClubDesignation\s*=/
    );
  });

  it("declares the separator exactly once", () => {
    const source = stripTsComments(readSource(HELPER_FILE));
    expect((source.match(/" · "/g) ?? []).length).toBe(1);
    expect(source).toContain("export const CLUB_DISPLAY_NAME_SEPARATOR");
  });

  it("derives its input type from the authoritative row type", () => {
    const source = readSource(HELPER_FILE);
    expect(source).toMatch(/Pick<\s*\n?\s*UserEquipment,/);
    expect(source).toContain('import type { UserEquipment } from "@/types/database"');
  });
});

// ============================================================================
// AG-WEB-READY-10-P26. The manufacturer is shown once when the model already
// leads with it.
// ============================================================================

describe("P26 display name — a model that already leads with its manufacturer", () => {
  it("names the reported club once: 7I · Callaway Quantum Max Irons", () => {
    const saved = club({
      club_designation: "7I",
      brand: "Callaway",
      model: "Callaway Quantum Max Irons",
    });
    const before = { ...saved };

    expect(getClubDisplayName(saved)).toBe("7I · Callaway Quantum Max Irons");
    expect(saved, "the saved values are read, never rewritten").toEqual(before);
  });

  it("follows the same rule without a designation and without a legal one", () => {
    const quantum = { brand: "Callaway", model: "Callaway Quantum Max Irons" };
    expect(getClubDisplayName(club(quantum))).toBe("Callaway Quantum Max Irons");
    expect(
      getClubDisplayName(club({ ...quantum, club_designation: forceDesignation("3W") }))
    ).toBe("Callaway Quantum Max Irons");
    expect(getClubDisplayName(club({ ...quantum, club_type: "Driver", club_designation: null }))).toBe(
      "Callaway Quantum Max Irons"
    );
  });

  it.each([
    ["an all-capitals brand", "PING", "PING G440 Max Driver", "PING G440 Max Driver"],
    ["a mixed-case brand", "TaylorMade", "TaylorMade Qi35 Driver", "TaylorMade Qi35 Driver"],
    ["a multiword brand", "Scotty Cameron", "Scotty Cameron Phantom 5", "Scotty Cameron Phantom 5"],
    ["punctuation in the model", "Mizuno", "Mizuno M.Craft Kyoto.P", "Mizuno M.Craft Kyoto.P"],
    ["pattern characters in the brand", "A.C+ (Golf)", "A.C+ (Golf) One*", "A.C+ (Golf) One*"],
    ["a brand repeated later in the model", "PING", "PING Blueprint by PING", "PING Blueprint by PING"],
    ["a model that names the brand twice itself", "PING", "PING PING G440", "PING PING G440"],
    ["inner spacing", "PING", "PING  G440", "PING  G440"],
  ])("shows the model as stored for %s", (_label, brand, model, expected) => {
    expect(getClubDisplayName(club({ brand, model }))).toBe(expected);
  });

  it.each([
    ["a partial word", "Callaway", "Callaways Best", "Callaway Callaways Best"],
    ["a joined word", "PING", "PINGG440", "PING PINGG440"],
    ["a hyphen instead of a space", "PING", "PING-G440", "PING PING-G440"],
    ["the brand inside the model", "Callaway", "Odyssey by Callaway Two", "Callaway Odyssey by Callaway Two"],
    ["only the first word of a multiword brand", "Scotty Cameron", "Scotty Phantom 5", "Scotty Cameron Scotty Phantom 5"],
    ["a brand whose pattern would match but whose text does not", "M.Craft", "MxCraft One", "M.Craft MxCraft One"],
    ["upper case in the model only", "Callaway", "CALLAWAY Quantum", "Callaway CALLAWAY Quantum"],
    ["lower case in the model only", "PING", "ping G440", "PING ping G440"],
    ["a different maker's line", "Callaway", "Odyssey Ai-ONE Rossie DB", "Callaway Odyssey Ai-ONE Rossie DB"],
    ["the brand and nothing else", "PING", "PING", "PING PING"],
    ["the brand and only a space", "PING", "PING ", "PING PING"],
    ["the brand and only spaces", "PING", "PING   ", "PING PING"],
    ["a leading space before the brand", "PING", " PING G440", "PING  PING G440"],
  ])("keeps the earlier joined name for %s", (_label, brand, model, expected) => {
    expect(getClubDisplayName(club({ brand, model }))).toBe(expected);
  });

  it("keeps the earlier result for absent and blank parts", () => {
    expect(getClubDisplayName(club({ brand: null, model: "Callaway Quantum" }))).toBe("Callaway Quantum");
    expect(getClubDisplayName(club({ brand: "", model: "Callaway Quantum" }))).toBe("Callaway Quantum");
    expect(getClubDisplayName(club({ brand: "", model: " G440" }))).toBe("G440");
    expect(getClubDisplayName(club({ brand: " ", model: "  G440" }))).toBe("G440");
    expect(getClubDisplayName(club({ brand: "Callaway", model: "" }))).toBe("Callaway");
    expect(getClubDisplayName(club({ brand: "Callaway", model: null }))).toBe("Callaway");
    expect(getClubDisplayName(club({ brand: " ", model: " " }))).toBe("Iron");
  });

  it("leaves a custom club's own words exactly as entered, repeats included", () => {
    expect(
      getClubDisplayName(
        club({ custom_club: true, brand: null, model: null, custom_brand: "Acme", custom_model: "Acme Prototype" })
      )
    ).toBe("Acme Acme Prototype");
    expect(
      getClubDisplayName(
        club({
          club_designation: "7I",
          custom_club: true,
          custom_brand: null,
          custom_model: null,
          brand: "Callaway",
          model: "Callaway Quantum Max Irons",
        })
      ),
      "a custom row that falls back to its legacy text keeps the earlier wording too"
    ).toBe("7I · Callaway Callaway Quantum Max Irons");
    expect(
      getClubDisplayName(
        club({ custom_club: true, custom_brand: null, custom_model: "Custom Shop", brand: null, model: null })
      )
    ).toBe("Custom Custom Shop");
  });

  it("applies to a legacy row by its text alone, since no catalog linkage reaches this helper", () => {
    const legacy = club({ brand: "Callaway", model: "Callaway Apex 21" });
    expect(Object.keys(legacy)).not.toContain("equipment_model_id");
    expect(getClubDisplayName(legacy)).toBe("Callaway Apex 21");
  });
});

describe("P26 display name — every versioned catalog model", () => {
  interface CatalogFile {
    manufacturers?: Array<{ canonical_name: string; slug: string }>;
    models: Array<{ catalog_key: string; manufacturer_slug: string; canonical_name: string; club_type?: ClubType }>;
  }
  const readCatalog = (name: string) => JSON.parse(readSource(`data/${name}.json`)) as CatalogFile;

  /** Manufacturer names as seeded: the foundation migration's rows, then any a catalog file adds. */
  const manufacturerNames = new Map<string, string>();
  const foundation = readSource("supabase/migrations/20260725020835_equipment_intelligence_putting_foundation.sql");
  for (const row of Array.from(foundation.matchAll(/^ {2}\('([^']+)', '([a-z]+)', '[a-z]+'\)[,;]$/gm))) {
    manufacturerNames.set(row[2], row[1]);
  }

  /** The only catalog models whose own name does not lead with the manufacturer, and their full expected names. */
  const TWO_PART_NAMES: Readonly<Record<string, string>> = {
    "Odyssey Ai-ONE 2-Ball CH": "Callaway Odyssey Ai-ONE 2-Ball CH",
    "Odyssey Ai-ONE Rossie DB": "Callaway Odyssey Ai-ONE Rossie DB",
    "Odyssey Ai-ONE Square 2 Square #7 Center Shaft": "Callaway Odyssey Ai-ONE Square 2 Square #7 Center Shaft",
    "Scotty Cameron Phantom 5": "Titleist Scotty Cameron Phantom 5",
    "Scotty Cameron Phantom 5.2": "Titleist Scotty Cameron Phantom 5.2",
    "Scotty Cameron Phantom 5.5": "Titleist Scotty Cameron Phantom 5.5",
    "Scotty Cameron Phantom 5 OC": "Titleist Scotty Cameron Phantom 5 OC",
    "Scotty Cameron Phantom 7": "Titleist Scotty Cameron Phantom 7",
    "Scotty Cameron Phantom 7.2": "Titleist Scotty Cameron Phantom 7.2",
    "Scotty Cameron Phantom 7.5": "Titleist Scotty Cameron Phantom 7.5",
  };

  it.each([
    ["equipment-catalog-non-putters-v1", 30, 30],
    ["equipment-catalog-non-putters-v2", 201, 201],
    ["equipment-catalog-putters-v1", 21, 11],
  ])("%s: %i models, %i of them already led by the manufacturer", (file, total, led) => {
    const catalog = readCatalog(file);
    for (const m of [...(readCatalog("equipment-catalog-non-putters-v1").manufacturers ?? []), ...(catalog.manufacturers ?? [])]) {
      manufacturerNames.set(m.slug, m.canonical_name);
    }
    expect(new Set(catalog.models.map((m) => m.catalog_key)).size).toBe(total);

    let shownAsStored = 0;
    for (const model of catalog.models) {
      const brand = manufacturerNames.get(model.manufacturer_slug);
      expect(brand, `${model.manufacturer_slug} must be a seeded manufacturer`).toBeDefined();
      const expected = TWO_PART_NAMES[model.canonical_name] ?? model.canonical_name;
      expect(
        getClubDisplayName(club({ club_type: model.club_type ?? "Putter", brand, model: model.canonical_name })),
        model.catalog_key
      ).toBe(expected);
      if (expected === model.canonical_name) shownAsStored += 1;
    }
    expect(shownAsStored).toBe(led);
  });

  it("keeps the manufacturer on exactly the ten Odyssey and Scotty Cameron models", () => {
    const putters = readCatalog("equipment-catalog-putters-v1").models.map((m) => m.canonical_name);
    const kept = Object.keys(TWO_PART_NAMES);
    expect(kept.filter((name) => name.startsWith("Odyssey "))).toHaveLength(3);
    expect(kept.filter((name) => name.startsWith("Scotty Cameron "))).toHaveLength(7);
    expect(kept).toHaveLength(10);
    for (const name of kept) expect(putters).toContain(name);
  });
});
