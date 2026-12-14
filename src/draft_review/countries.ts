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
};

/** Canonical country name: resolves common codes/aliases, otherwise title-cases the input. */
export function normalizeCountry(country: string): string {
  const key = country.trim().toLowerCase().replace(/\s+/g, " ");
  return ALIASES[key] ?? key.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
}

export function sameCountry(a: string, b: string): boolean {
  return normalizeCountry(a) === normalizeCountry(b);
}

/** EU member states plus the UK (which kept the GDPR as UK GDPR). */
export const GDPR_COUNTRIES = [
  "Austria", "Belgium", "Bulgaria", "Croatia", "Cyprus", "Czechia", "Denmark", "Estonia", "Finland", "France",
  "Germany", "Greece", "Hungary", "Ireland", "Italy", "Latvia", "Lithuania", "Luxembourg", "Malta", "Netherlands",
  "Poland", "Portugal", "Romania", "Slovakia", "Slovenia", "Spain", "Sweden", "United Kingdom",
];
