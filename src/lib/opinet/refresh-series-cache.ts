import { fetchOpinetDieselDailyHistory } from './fetch-daily-history';
import { fetchPublishedOpinetMonthlyDieselPrices } from './fetch-monthly-price';
import { fetchPublishedOpinetQuarterlyDieselPrices } from './fetch-quarterly-price';
import { fetchPublishedOpinetWeeklyDieselPrices } from './fetch-weekly-price';
import { saveDailySeries, type DailyDieselSeriesEntry } from './save-daily-series';
import { saveMonthlySeries } from './save-monthly-series';
import { saveQuarterlySeries } from './save-quarterly-series';
import { saveWeeklySeries } from './save-weekly-series';
import type {
  NormalizedDieselMonthlyPriceRow,
  NormalizedDieselPriceRow,
  NormalizedDieselQuarterlyPriceRow,
  NormalizedDieselWeeklyPriceRow,
} from './types';

export interface SeriesRefreshSummary {
  status: 'succeeded' | 'failed';
  errorSummary: string | null;
  fetchedCount: number;
  savedCount: number;
  persistedCount: number;
}

export interface RefreshOpinetSeriesCacheSummary {
  daily: SeriesRefreshSummary;
  weekly: SeriesRefreshSummary;
  monthly: SeriesRefreshSummary;
  quarterly: SeriesRefreshSummary;
}

interface RefreshOpinetSeriesCacheDeps {
  fetchDaily?: (fetchImpl?: typeof fetch) => Promise<NormalizedDieselPriceRow[]>;
  fetchWeekly?: (options: {}, fetchImpl?: typeof fetch) => Promise<NormalizedDieselWeeklyPriceRow[]>;
  fetchMonthly?: (options: {}, fetchImpl?: typeof fetch) => Promise<NormalizedDieselMonthlyPriceRow[]>;
  fetchQuarterly?: (options: {}, fetchImpl?: typeof fetch) => Promise<NormalizedDieselQuarterlyPriceRow[]>;
  saveDaily?: (entries: DailyDieselSeriesEntry[]) => Promise<DailyDieselSeriesEntry[]>;
  saveWeekly?: (entries: NormalizedDieselWeeklyPriceRow[]) => Promise<NormalizedDieselWeeklyPriceRow[]>;
  saveMonthly?: (entries: NormalizedDieselMonthlyPriceRow[]) => Promise<NormalizedDieselMonthlyPriceRow[]>;
  saveQuarterly?: (entries: NormalizedDieselQuarterlyPriceRow[]) => Promise<NormalizedDieselQuarterlyPriceRow[]>;
}

export interface RefreshOpinetSeriesCacheInput {
  fetchImpl?: typeof fetch;
  dailyEntries?: NormalizedDieselPriceRow[];
  deps?: RefreshOpinetSeriesCacheDeps;
  persistPublished?: (input: {
    monthlyEntries: readonly NormalizedDieselMonthlyPriceRow[];
    quarterlyEntries: readonly NormalizedDieselQuarterlyPriceRow[];
  }) => Promise<void>;
}

const defaultDeps: Required<RefreshOpinetSeriesCacheDeps> = {
  fetchDaily: fetchOpinetDieselDailyHistory,
  fetchWeekly: fetchPublishedOpinetWeeklyDieselPrices,
  fetchMonthly: fetchPublishedOpinetMonthlyDieselPrices,
  fetchQuarterly: fetchPublishedOpinetQuarterlyDieselPrices,
  saveDaily: saveDailySeries,
  saveWeekly: saveWeeklySeries,
  saveMonthly: saveMonthlySeries,
  saveQuarterly: saveQuarterlySeries,
};

export async function refreshOpinetSeriesCache(
  input: RefreshOpinetSeriesCacheInput = {},
): Promise<RefreshOpinetSeriesCacheSummary> {
  const deps = {
    ...defaultDeps,
    ...input.deps,
  };

  async function refreshSeries<T>(
    collect: () => Promise<T[]>,
    save: (entries: T[]) => Promise<unknown[]>,
    persist?: (entries: T[]) => Promise<void>,
  ): Promise<SeriesRefreshSummary> {
    const summary: SeriesRefreshSummary = {
      status: 'succeeded', errorSummary: null, fetchedCount: 0, savedCount: 0, persistedCount: 0,
    };
    try {
      const entries = await collect();
      summary.fetchedCount = entries.length;
      if (entries.length === 0) throw new Error('Opinet series returned no published rows.');
      // DB writes must still run when a runtime cannot write the local JSON cache.
      const results = await Promise.allSettled([
        save(entries).then((saved) => { summary.savedCount = saved.length; }),
        persist?.(entries).then(() => { summary.persistedCount = entries.length; }),
      ]);
      const failures = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
      if (failures.length > 0) throw new Error(failures.map((result) =>
        result.reason instanceof Error ? result.reason.message : String(result.reason)).join('; '));
    } catch (error) {
      summary.status = 'failed';
      summary.errorSummary = error instanceof Error ? error.message : String(error);
    }
    return summary;
  }

  const [daily, weekly, monthly, quarterly] = await Promise.all([
    refreshSeries(() => input.dailyEntries ? Promise.resolve(input.dailyEntries) : deps.fetchDaily(input.fetchImpl), deps.saveDaily),
    refreshSeries(() => deps.fetchWeekly({}, input.fetchImpl), deps.saveWeekly),
    refreshSeries(() => deps.fetchMonthly({}, input.fetchImpl), deps.saveMonthly,
      input.persistPublished ? (entries) => input.persistPublished!({ monthlyEntries: entries, quarterlyEntries: [] }) : undefined),
    refreshSeries(() => deps.fetchQuarterly({}, input.fetchImpl), deps.saveQuarterly,
      input.persistPublished ? (entries) => input.persistPublished!({ monthlyEntries: [], quarterlyEntries: entries }) : undefined),
  ]);
  return { daily, weekly, monthly, quarterly };
}
