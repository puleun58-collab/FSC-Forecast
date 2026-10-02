import { fetchOpinetStatsCsv, fetchOpinetStatsPageState, parsePublishedStatsPeriod, validateStatsPeriod } from './fetch-stats-csv';
import { normalizeQuarterlyDieselRow, parseQuarterlyLabel } from './normalize-diesel';

import type { NormalizedDieselQuarterlyPriceRow } from './types';

interface FetchPublishedQuarterlyOptions {
  readonly startYear?: number;
  readonly startQuarter?: number;
  readonly endYear?: number;
  readonly endQuarter?: number;
  readonly now?: Date;
}

export async function fetchPublishedOpinetQuarterlyDieselPrices(
  options: FetchPublishedQuarterlyOptions = {},
  fetchImpl: typeof fetch = fetch,
): Promise<NormalizedDieselQuarterlyPriceRow[]> {
  const state = await fetchOpinetStatsPageState(fetchImpl);
  const latestPublished = parsePublishedStatsPeriod(state.maxYear, state.maxQuarter, 'Q');
  let endYear = options.endYear ?? latestPublished.year;
  let endQuarter = options.endQuarter ?? latestPublished.period;
  validateStatsPeriod(endYear, endQuarter, 4);
  if (endYear * 4 + endQuarter > latestPublished.year * 4 + latestPublished.period) {
    endYear = latestPublished.year;
    endQuarter = latestPublished.period;
  }
  const startYear = options.startYear ?? endYear - 1;
  const startQuarter = options.startQuarter ?? 1;
  validateStatsPeriod(startYear, startQuarter, 4);
  if (startYear * 4 + startQuarter > endYear * 4 + endQuarter) throw new Error('Invalid Opinet quarterly range.');
  const fetchedAt = new Date().toISOString();
  const rows = await fetchOpinetStatsCsv(
    {
      term: 'Q',
      startYear,
      startMonth: (startQuarter - 1) * 3 + 1,
      startQuarter,
      endYear,
      endMonth: endQuarter * 3,
      endQuarter,
    },
    fetchImpl,
    state,
  );

  const normalized = rows
    .map((row) => {
      const parsed = parseQuarterlyLabel(row.label);
      validateStatsPeriod(parsed.year, parsed.quarter, 4);
      return normalizeQuarterlyDieselRow(
        {
          year: parsed.year,
          quarter: parsed.quarter,
          label: row.label,
          price: row.price,
        },
        fetchedAt,
      );
    })
    .filter((row) => row.quarterKey >= `${startYear}Q${startQuarter}` && row.quarterKey <= `${endYear}Q${endQuarter}`)
    .sort((left, right) => left.quarterKey.localeCompare(right.quarterKey));
  if (normalized.length === 0) throw new Error('Opinet quarterly CSV returned no published rows in range.');
  return normalized;
}
