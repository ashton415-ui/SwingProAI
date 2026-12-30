export type NearbyService = "coach" | "fitting";

// Only explicit search terms belong here. Do not prefill from a golfer, swing or bag.
export const SERVICES = {
  coach: {
    action: "Find a coach",
    query: "golf coach",
    focus: ["Full swing", "Short game", "Putting", "Beginner", "Junior"],
  },
  fitting: {
    action: "Find a club fitting",
    query: "golf club fitting",
    focus: ["Full bag", "Driver", "Irons", "Wedges", "Putter"],
  },
};

// The longest entered area a button repeats in its label. A longer entry stays in the field and the search, but the
// buttons keep the concise action so the same long text is not shown twice more.
export const LABEL_AREA_LIMIT = 24;

export function nearbyLink(service: NearbyService, area: string, focus = "") {
  const spec = SERVICES[service];
  const place = area.trim().replace(/\s+/g, " ").slice(0, 80);
  const where = place ? `in ${place}` : "near me";
  const subject = spec.focus.includes(focus) ? `${focus} ${spec.query}` : spec.query;
  const url = new URL("https://www.google.com/maps/search/");
  url.searchParams.set("api", "1");
  url.searchParams.set("query", `${subject} ${where}`);
  const label = `${spec.action} ${where}`;
  return {
    href: url.href,
    label,
    // Location-neutral wording for an entered area; nothing entered keeps "near me".
    compactLabel: place ? spec.action : label,
    longArea: place.length > LABEL_AREA_LIMIT,
  };
}
