import test from 'node:test';
import assert from 'node:assert/strict';

import { refreshOpinetSeriesCache } from './refresh-series-cache';
import type {
  NormalizedDieselMonthlyPriceRow,
  NormalizedDieselPriceRow,
  NormalizedDieselQuarterlyPriceRow,
  NormalizedDieselWeeklyPriceRow,
} from './types';

const dailyEntries: NormalizedDieselPriceRow[] = [
  {
    date: '20260713',
    productCode: 'D047',
    productName: '자동차용경유',
    price: 1864.81,
    diff: -1.18,
    source: 'opinet-daily-average-price',
    fetchedAt: '2026-07-14T00:00:00.000Z',
  },
];

const weeklyEntries: NormalizedDieselWeeklyPriceRow[] = [
  {
    weekKey: '2026072',
    weekLabel: '2026년07월2주',
    weekStartDate: '2026-07-05',
    weekEndDate: '2026-07-09',
    productCode: 'D047',
    productName: '자동차용경유',
    price: 1880.14,
    source: 'opinet-weekly-average-price',
    fetchedAt: '2026-07-14T00:00:00.000Z',
  },
];

const monthlyEntries: NormalizedDieselMonthlyPriceRow[] = [
  {
    monthKey: '202606',
    monthLabel: '2026년06월',
    monthStartDate: '2026-06-01',
    monthEndDate: '2026-06-30',
    productCode: 'D047',
    productName: '자동차용경유',
    price: 1998.65,
    source: 'opinet-monthly-average-price',
    fetchedAt: '2026-07-14T00:00:00.000Z',
  },
];

const quarterlyEntries: NormalizedDieselQuarterlyPriceRow[] = [
  {
    quarterKey: '2026Q2',
    quarterLabel: '2026년2분기',
    quarterStartDate: '2026-04-01',
    quarterEndDate: '2026-06-30',
    productCode: 'D047',
    productName: '자동차용경유',
    price: 1994.65,
    source: 'opinet-quarterly-average-price',
    fetchedAt: '2026-07-14T00:00:00.000Z',
  },
];

test('refreshOpinetSeriesCache reuses provided daily rows and refreshes weekly/monthly/quarterly caches', async () => {
  let dailyFetchCalled = 0;
  let weeklyFetchCalled = 0;
  let monthlyFetchCalled = 0;
  let quarterlyFetchCalled = 0;
  let persistedMonthlyCount = 0;
  let persistedQuarterlyCount = 0;

  const summary = await refreshOpinetSeriesCache({
    dailyEntries,
    persistPublished: async ({ monthlyEntries: monthly, quarterlyEntries: quarterly }) => {
      persistedMonthlyCount += monthly.length;
      persistedQuarterlyCount += quarterly.length;
    },
    deps: {
      fetchDaily: async () => {
        dailyFetchCalled += 1;
        return dailyEntries;
      },
      fetchWeekly: async () => {
        weeklyFetchCalled += 1;
        return weeklyEntries;
      },
      fetchMonthly: async () => {
        monthlyFetchCalled += 1;
        return monthlyEntries;
      },
      fetchQuarterly: async () => {
        quarterlyFetchCalled += 1;
        return quarterlyEntries;
      },
      saveDaily: async (entries) => entries,
      saveWeekly: async (entries) => entries,
      saveMonthly: async (entries) => entries,
      saveQuarterly: async (entries) => entries,
    },
  });

  assert.equal(dailyFetchCalled, 0);
  assert.equal(weeklyFetchCalled, 1);
  assert.equal(monthlyFetchCalled, 1);
  assert.equal(quarterlyFetchCalled, 1);
  assert.equal(persistedMonthlyCount, 1);
  assert.equal(persistedQuarterlyCount, 1);
  assert.deepEqual(summary, {
    daily: { status: 'succeeded', errorSummary: null, fetchedCount: 1, savedCount: 1, persistedCount: 0 },
    weekly: { status: 'succeeded', errorSummary: null, fetchedCount: 1, savedCount: 1, persistedCount: 0 },
    monthly: { status: 'succeeded', errorSummary: null, fetchedCount: 1, savedCount: 1, persistedCount: 1 },
    quarterly: { status: 'succeeded', errorSummary: null, fetchedCount: 1, savedCount: 1, persistedCount: 1 },
  });
});

for (const failedKind of ['weekly', 'monthly', 'quarterly'] as const) {
  test(`${failedKind} collection failure preserves other series and never saves failed rows`, async () => {
    const saved: string[] = [];
    const persisted: string[] = [];
    const collect = async <T>(kind: string, entries: T[]) => {
      if (kind === failedKind) throw new Error(`${kind} unavailable`);
      return entries;
    };
    const summary = await refreshOpinetSeriesCache({
      dailyEntries,
      persistPublished: async ({ monthlyEntries: monthly, quarterlyEntries: quarterly }) => {
        if (monthly.length) persisted.push('monthly');
        if (quarterly.length) persisted.push('quarterly');
      },
      deps: {
        fetchWeekly: () => collect('weekly', weeklyEntries),
        fetchMonthly: () => collect('monthly', monthlyEntries),
        fetchQuarterly: () => collect('quarterly', quarterlyEntries),
        saveDaily: async (entries) => entries,
        saveWeekly: async (entries) => { saved.push('weekly'); return entries; },
        saveMonthly: async (entries) => { saved.push('monthly'); return entries; },
        saveQuarterly: async (entries) => { saved.push('quarterly'); return entries; },
      },
    });
    for (const kind of ['weekly', 'monthly', 'quarterly'] as const) {
      assert.equal(summary[kind].status, kind === failedKind ? 'failed' : 'succeeded');
      assert.equal(saved.includes(kind), kind !== failedKind);
      if (kind !== 'weekly') assert.equal(persisted.includes(kind), kind !== failedKind);
    }
    assert.match(summary[failedKind].errorSummary!, /unavailable/);
  });
}

test('empty collection does not save or persist; DB failure does not rollback the other period', async () => {
  const saved: string[] = [];
  const persisted: string[] = [];
  const summary = await refreshOpinetSeriesCache({
    dailyEntries,
    persistPublished: async ({ monthlyEntries: monthly, quarterlyEntries: quarterly }) => {
      if (quarterly.length) throw new Error('quarterly DB failed');
      if (monthly.length) persisted.push('monthly');
    },
    deps: {
      fetchWeekly: async () => [],
      fetchMonthly: async () => monthlyEntries,
      fetchQuarterly: async () => quarterlyEntries,
      saveDaily: async (entries) => entries,
      saveWeekly: async (entries) => { saved.push('weekly'); return entries; },
      saveMonthly: async () => { throw new Error('read-only cache'); },
      saveQuarterly: async (entries) => { saved.push('quarterly'); return entries; },
    },
  });
  assert.deepEqual(saved, ['quarterly']);
  assert.deepEqual(persisted, ['monthly']);
  assert.equal(summary.monthly.persistedCount, 1);
  assert.equal(summary.weekly.status, 'failed');
  assert.match(summary.monthly.errorSummary!, /read-only cache/);
  assert.match(summary.quarterly.errorSummary!, /quarterly DB failed/);
});

test('refreshOpinetSeriesCache fetches daily rows when not supplied', async () => {
  let dailyFetchCalled = 0;

  const summary = await refreshOpinetSeriesCache({
    deps: {
      fetchDaily: async () => {
        dailyFetchCalled += 1;
        return dailyEntries;
      },
      fetchWeekly: async () => weeklyEntries,
      fetchMonthly: async () => monthlyEntries,
      fetchQuarterly: async () => quarterlyEntries,
      saveDaily: async (entries) => entries,
      saveWeekly: async (entries) => entries,
      saveMonthly: async (entries) => entries,
      saveQuarterly: async (entries) => entries,
    },
  });

  assert.equal(dailyFetchCalled, 1);
  assert.equal(summary.daily.fetchedCount, 1);
  assert.equal(summary.weekly.savedCount, 1);
  assert.equal(summary.monthly.savedCount, 1);
  assert.equal(summary.quarterly.savedCount, 1);
});
