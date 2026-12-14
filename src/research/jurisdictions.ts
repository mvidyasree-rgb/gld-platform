// Jurisdiction names for research. Kept local to this module so research has no
// runtime dependency on the other phases.

const ALIASES: Record<string, string> = {
  uk: "United Kingdom",
  gb: "United Kingdom",
  "great britain": "United Kingdom",
  england: "United Kingdom",
  "england and wales": "United Kingdom",
  de: "Germany",
  deutschland: "Germany",
  fr: "France",
  us: "United States",
  usa: "United States",
  "united states of america": "United States",
  ie: "Ireland",
  nl: "Netherlands",
  es: "Spain",
  it: "Italy",
  eu: "European Union",
  "european union": "European Union",
};

export const EU_MEMBER_STATES = [
  "Austria", "Belgium", "Bulgaria", "Croatia", "Cyprus", "Czechia", "Denmark", "Estonia", "Finland", "France",
  "Germany", "Greece", "Hungary", "Ireland", "Italy", "Latvia", "Lithuania", "Luxembourg", "Malta", "Netherlands",
  "Poland", "Portugal", "Romania", "Slovakia", "Slovenia", "Spain", "Sweden",
];

export function normalizeJurisdiction(name: string): string {
  const key = name.trim().toLowerCase().replace(/\s+/g, " ");
  return ALIASES[key] ?? key.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
}

/** Jurisdictions whose sources apply in `jurisdiction`: itself, plus the EU for member states. */
export function applicableJurisdictions(jurisdiction: string, includeSupranational: boolean): string[] {
  const j = normalizeJurisdiction(jurisdiction);
  return includeSupranational && EU_MEMBER_STATES.includes(j) ? [j, "European Union"] : [j];
}
