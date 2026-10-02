import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchPublishedOpinetMonthlyDieselPrices } from './fetch-monthly-price';
import { fetchPublishedOpinetQuarterlyDieselPrices } from './fetch-quarterly-price';
import { fetchOpinetStatsPageState, parsePublishedStatsPeriod } from './fetch-stats-csv';

function fixture(month: string, quarter: string, csv: string, maxYear = '2026') {
  const requests: URLSearchParams[] = [];
  const html = `<input name="all_chk_cnt" value="6"><input name="INIF_FLAG" value="2">
    <input name="h_maxYY" value="${maxYear}"><input name="h_maxMM" value="${month}">
    <input name="h_maxQQ" value="${quarter}"><input name="h_maxDD" value="20261001">
    <input name="h_maxWW" value="2026095"><input name="equal" value="2">`;
  // Encode the same EUC-KR bytes delivered by Opinet, including Korean period labels.
  const encoded = Buffer.concat(Array.from(csv).map((char) => {
    const hex = ({ '년': 'b3e2', '월': 'bff9', '분': 'bad0', '기': 'b1e2' } as Record<string, string>)[char];
    return hex ? Buffer.from(hex, 'hex') : Buffer.from(char);
  }));
  const fetchImpl: typeof fetch = async (_url, init) => {
    if (init?.method === 'POST') {
      requests.push(new URLSearchParams(String(init.body)));
      return new Response(encoded);
    }
    return new Response(html);
  };
  return { requests, fetchImpl };
}

for (const token of ['09', '202609']) {
  test(`October 2 requests published September from ${token}, including when annual max is previous year`, async () => {
    const { requests, fetchImpl } = fixture(token, '20263', 'period,price\n2026년08월,1800\n2026년09월,1810\n', token.length > 2 ? '2025' : '2026');
    const rows = await fetchPublishedOpinetMonthlyDieselPrices({ now: new Date('2026-10-02') }, fetchImpl);
    assert.equal(requests[0].get('END_Y'), '2026');
    assert.equal(requests[0].get('END_M'), '09');
    assert.equal(rows.at(-1)?.monthKey, '202609');
    assert.equal(rows.at(-1)?.price, 1810);
  });
}

test('August upper bound clamps caller range and discards out-of-range September CSV row', async () => {
  const { requests, fetchImpl } = fixture('202608', '20262', 'period,price\n2026년08월,1800\n2026년09월,1810\n');
  const rows = await fetchPublishedOpinetMonthlyDieselPrices({ endYear: 2026, endMonth: 9 }, fetchImpl);
  assert.equal(requests[0].get('END_M'), '08');
  assert.deepEqual(rows.map((r) => r.monthKey), ['202608']);
});

test('missing September CSV row is never fabricated', async () => {
  const { fetchImpl } = fixture('202609', '20263', 'period,price\n2026년08월,1800\n');
  const rows = await fetchPublishedOpinetMonthlyDieselPrices({}, fetchImpl);
  assert.deepEqual(rows.map((r) => r.monthKey), ['202608']);
});

for (const token of ['3', '20263']) {
  test(`published Q3 requested using ${token} regardless of supplied date`, async () => {
    const { requests, fetchImpl } = fixture('202609', token, 'period,price\n2026Q2,1800\n2026년3분기,1820\n', token.length > 1 ? '2025' : '2026');
    const state = await fetchOpinetStatsPageState(fetchImpl);
    assert.equal(state.maxQuarter, token);
    const rows = await fetchPublishedOpinetQuarterlyDieselPrices({ now: new Date('2026-09-30') }, fetchImpl);
    assert.equal(requests[0].get('END_Q'), '3');
    assert.equal(rows.at(-1)?.quarterKey, '2026Q3');
    assert.equal(rows.at(-1)?.price, 1820);
  });
}

test('Q2 upper bound and missing Q3 row never create Q3', async () => {
  for (const token of ['20262', '20263']) {
    const { requests, fetchImpl } = fixture('202609', token, 'period,price\n2026Q2,1800\n');
    const rows = await fetchPublishedOpinetQuarterlyDieselPrices({ endQuarter: 3 }, fetchImpl);
    assert.equal(requests[0].get('END_Q'), token.slice(-1));
    assert.deepEqual(rows.map((r) => r.quarterKey), ['2026Q2']);
  }
});

test('invalid publication state is rejected before CSV request', async () => {
  for (const [month, quarter, year] of [['13', '3', '2026'], ['00', '3', '2026'], ['09', '5', '2026'], ['09', '0', '2026'], ['09', '3', '0'], ['', '3', '2026']]) {
    const { requests, fetchImpl } = fixture(month, quarter, 'period,price\n2026Q3,1800\n', year);
    const collect = month === '09' && quarter !== '3' ? fetchPublishedOpinetQuarterlyDieselPrices : fetchPublishedOpinetMonthlyDieselPrices;
    await assert.rejects(collect({}, fetchImpl));
    assert.equal(requests.length, 0);
  }
  assert.throws(() => parsePublishedStatsPeriod('2026', '202613', 'M'));
  assert.throws(() => parsePublishedStatsPeriod('2026', '20265', 'Q'));
});

test('invalid CSV prices and invalid monthly periods are rejected', async () => {
  for (const csv of ['period,price\n2026년09월,0\n', 'period,price\n2026년09월,-1\n', 'period,price\n2026년09월,NaN\n', 'period,price\n2026년13월,1800\n']) {
    const { fetchImpl } = fixture('202609', '20263', csv);
    await assert.rejects(fetchPublishedOpinetMonthlyDieselPrices({}, fetchImpl));
  }
});

test('empty CSV, state page failure and CSV failure are not successful collections', async () => {
  for (const collect of [fetchPublishedOpinetMonthlyDieselPrices, fetchPublishedOpinetQuarterlyDieselPrices]) {
    const { fetchImpl } = fixture('202609', '20263', 'period,price\n');
    await assert.rejects(collect({}, fetchImpl), /no published rows/);
    await assert.rejects(collect({}, async () => new Response('', { status: 503 })), /stats page request failed/);
    const csvFailure: typeof fetch = async (url, init) => init?.method === 'POST'
      ? new Response('', { status: 503 }) : fetchImpl(url, init);
    await assert.rejects(collect({}, csvFailure), /stats CSV request failed/);
  }
});
