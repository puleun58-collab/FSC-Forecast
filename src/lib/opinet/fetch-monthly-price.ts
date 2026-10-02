import { fetchOpinetStatsCsv, fetchOpinetStatsPageState, parsePublishedStatsPeriod, validateStatsPeriod } from "./fetch-stats-csv";
import { normalizeMonthlyDieselRow, parseMonthlyLabel } from "./normalize-diesel";
import type { NormalizedDieselMonthlyPriceRow } from "./types";

interface FetchPublishedMonthlyOptions {
  startYear?: number;
  startMonth?: number;
  endYear?: number;
  endMonth?: number;
  now?: Date;
}

export async function fetchPublishedOpinetMonthlyDieselPrices(
  options: FetchPublishedMonthlyOptions = {},
  fetchImpl: typeof fetch = fetch,
): Promise<NormalizedDieselMonthlyPriceRow[]> {
  const state = await fetchOpinetStatsPageState(fetchImpl);
  const latestPublished = parsePublishedStatsPeriod(state.maxYear, state.maxMonth, 'M');
  let endYear = options.endYear ?? latestPublished.year;
  let endMonth = options.endMonth ?? latestPublished.period;
  validateStatsPeriod(endYear, endMonth, 12);
  if (endYear * 12 + endMonth > latestPublished.year * 12 + latestPublished.period) {
    endYear = latestPublished.year;
    endMonth = latestPublished.period;
  }
  const startYear = options.startYear ?? endYear - 1;
  const startMonth = options.startMonth ?? 1;
  validateStatsPeriod(startYear, startMonth, 12);
  if (startYear * 12 + startMonth > endYear * 12 + endMonth) throw new Error('Invalid Opinet monthly range.');
  const fetchedAt = new Date().toISOString();
  const rows = await fetchOpinetStatsCsv(
    {
      term: "M",
      startYear,
      startMonth,
      endYear,
      endMonth,
    },
    fetchImpl,
    state,
  );

  const normalized = rows
    .map((row) => {
      const parsed = parseMonthlyLabel(row.label);
      validateStatsPeriod(parsed.year, parsed.month, 12);
      return normalizeMonthlyDieselRow(
        {
          year: parsed.year,
          month: parsed.month,
          label: row.label,
          price: row.price,
        },
        fetchedAt,
      );
    })
    .filter((row) => row.monthKey >= `${startYear}${String(startMonth).padStart(2, '0')}`
      && row.monthKey <= `${endYear}${String(endMonth).padStart(2, '0')}`)
    .sort((left, right) => left.monthKey.localeCompare(right.monthKey));
  if (normalized.length === 0) throw new Error('Opinet monthly CSV returned no published rows in range.');
  return normalized;
}
