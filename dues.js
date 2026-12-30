/* Dues ledger. Reconciles live Zeffy payments against the Lodge roster.
 *
 * Ported from the Lodge website's zeffy-client.ts and dues-ledger.ts, with one
 * structural change that matters: this repository is PUBLIC, so neither the Zeffy
 * key nor the 46 Brothers' names and addresses can sit in source the way they do
 * there. Configuration comes from the environment and the roster lives in Postgres,
 * seeded once by scripts/seed-roster.mjs from a machine that already holds it.
 *
 * Ledger access is assigned through dues.ledger permissions. Correction access
 * additionally requires dues.manage and an approved Secretary or Treasurer office.
 * A dues ledger names Brothers with balances and is not a general viewer record.
 */

import { dbAll } from './db.js';

export const DUES_ROLES = new Set(['owner', 'secretary', 'assistant_secretary', 'treasurer', 'assistant_treasurer', 'warden']);

const API_BASE = process.env.ZEFFY_API_BASE || 'https://api.zeffy.com/api/v1';
const API_KEY = process.env.ZEFFY_API_KEY || '';
const CAMPAIGN_ANNUAL = process.env.ZEFFY_DUES_CAMPAIGN_ID || '';
const CAMPAIGN_CUSTOM = process.env.ZEFFY_CUSTOM_DUES_CAMPAIGN_ID || '';
const CAMPAIGN_STALE = process.env.ZEFFY_STALE_CAMPAIGN_ID || '';
const DUES_RATE_CENTS = Number(process.env.DUES_RATE_CENTS || 17500);
const DUES_YEAR = process.env.DUES_YEAR || '2026-2027';
const FULL_PAYMENT_URL = process.env.ZEFFY_DUES_FULL_PAYMENT_URL || 'https://www.zeffy.com/en-US/ticketing/2026-2027-annual-dues-payment';
const CUSTOM_PAYMENT_URL = process.env.ZEFFY_DUES_CUSTOM_PAYMENT_URL || 'https://www.zeffy.com/en-US/donation-form/custom-lodge-dues-payment-stone-square-lodge-22-2026--2027';

export const duesConfigured = () => Boolean(API_KEY && CAMPAIGN_ANNUAL);

/* Zeffy's edge silently 403s a request with a bare or scripted user agent even when
 * the key is valid, so every call carries an explicit one. Confirmed 2026-07-15. */
const zeffyFetch = async (path) => {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      'User-Agent': 'StoneSquareLodge22-DuesSync/1.0 (+stonesquare22pha.org)',
    },
  });
  if (!res.ok) throw new Error(`Zeffy API ${path} returned HTTP ${res.status}`);
  return res;
};

/* Zeffy does not filter by campaign server side. Passing campaign_id to /payments
 * returns other campaigns' payments mixed in, tested and confirmed, so everything is
 * fetched and filtered here. Cursor paging, capped at 20 pages. The Lodge is nowhere
 * near 2,000 payments, so hitting the cap would itself mean something is wrong. */
export const fetchAllPayments = async () => {
  const out = [];
  let cursor = null;
  for (let page = 0; page < 20; page += 1) {
    const qs = cursor ? `?limit=100&starting_after=${cursor}` : '?limit=100';
    const data = await (await zeffyFetch(`/payments${qs}`)).json();
    if (!Array.isArray(data.data) || typeof data.has_more !== 'boolean')
      throw new Error('Zeffy API returned an incomplete payments response.');
    out.push(...data.data);
    if (!data.has_more) return out;
    if (!data.next_cursor || data.next_cursor === cursor) break;
    cursor = encodeURIComponent(data.next_cursor);
  }
  throw new Error('Zeffy API did not return the complete payments list.');
};

const forCampaign = (all, id) =>
  id ? all.filter((p) => p.campaign_id === id && p.status === 'succeeded') : [];

const normalize = (v) => String(v || '').toLowerCase().replace(/[^a-z]/g, '');
const toISODate = (unixSeconds) => new Date(unixSeconds * 1000).toISOString().slice(0, 10);

export const loadRoster = () =>
  dbAll('SELECT id, first_name, last_name, title, prefix, emails FROM roster ORDER BY last_name, first_name');

export const duesPaymentLinks = () => ({ full: FULL_PAYMENT_URL, custom: CUSTOM_PAYMENT_URL });

const SELF_ANSWERS = ['myself', 'me', 'self', 'my own', 'my dues'];

/* A Brother may pay another Brother's dues, so the form asks who the payment is for.
 * That answer outranks the card holder's name, otherwise the money credits the wrong
 * man and somebody gets chased for dues he already paid. */
const whoIsThisFor = (payment) =>
  payment.buyer_questions?.find((q) => /who is this (payment|for)/i.test(q.question))?.answer?.trim();

export const resolveBrother = (payment, roster) => {
  const byEmail = (email) => {
    const e = String(email || '').trim().toLowerCase();
    return e ? roster.find((r) => (r.emails || []).includes(e)) : undefined;
  };
  const byName = (first, last) => {
    const nf = normalize(first);
    const nl = normalize(last);
    return roster.find((r) => normalize(r.last_name) === nl && normalize(r.first_name) === nf);
  };

  const answer = whoIsThisFor(payment);
  if (answer && !SELF_ANSWERS.includes(answer.toLowerCase())) {
    const compact = normalize(answer);
    const hit = roster.find((r) => {
      const full = normalize(`${r.first_name}${r.last_name}`);
      return compact === full || (compact.length > 3 && full.includes(compact));
    });
    if (hit) return { entry: hit, matchedVia: 'payment question' };
  }
  const email = byEmail(payment.buyer?.email);
  if (email) return { entry: email, matchedVia: 'buyer email' };
  const name = byName(payment.buyer?.first_name, payment.buyer?.last_name);
  if (name) return { entry: name, matchedVia: 'buyer name' };
  return null;
};

// Keep the last assignment even after a campaign rotates out of the current year.
// Never count a stored snapshot as a payment. A live successful receipt is required.
const latestYearChanges = async () => dbAll(`SELECT DISTINCT ON (external_id)
    external_id, revision, roster_id, campaign_id, campaign, amount_cents,
    payment_date, original_year, to_year
  FROM dues_zeffy_year_changes ORDER BY external_id, revision DESC`);

export const buildDuesLedger = async ({ includeAssignments = false, payments } = {}) => {
  const roster = await loadRoster();
  const all = payments ?? await fetchAllPayments();
  const adjustments = await dbAll(`SELECT a.*, u.name AS entered_by_name
    FROM dues_adjustments a JOIN users u ON u.id=a.entered_by_user_id
    WHERE a.dues_year=? ORDER BY a.effective_date DESC, a.id DESC`, [DUES_YEAR]);

  const changes = new Map((await latestYearChanges()).map(change => [change.external_id, change]));
  const zeffyPayments = [];
  const dues = [];
  const seen = new Map();
  const isCurrent = p => p.campaign_id === CAMPAIGN_ANNUAL || (CAMPAIGN_CUSTOM && p.campaign_id === CAMPAIGN_CUSTOM);
  const eligibleIds = new Set(all.filter(isCurrent).map(p => String(p.id || p.payment_id || '')).filter(Boolean));
  for (const p of all) {
    const externalId = String(p.id || p.payment_id || '');
    const change = changes.get(externalId);
    const campaign = change?.campaign || (p.campaign_id === CAMPAIGN_ANNUAL ? 'annual'
      : CAMPAIGN_CUSTOM && p.campaign_id === CAMPAIGN_CUSTOM ? 'custom' : null);
    if (!campaign && !eligibleIds.has(externalId)) continue;
    if (externalId) {
      const previous = seen.get(externalId);
      if (previous) {
        if (previous.status !== p.status || previous.amount !== p.amount || previous.created !== p.created || previous.campaign_id !== p.campaign_id
          || resolveBrother(previous, roster)?.entry.id !== resolveBrother(p, roster)?.entry.id) {
          throw Object.assign(new Error('Conflicting Zeffy receipts. Review the payment before continuing.'), { statusCode: 409 });
        }
        continue;
      }
      seen.set(externalId, p);
    }
    if (campaign && p.status === 'succeeded') dues.push({ p, campaign, externalId, change });
  }
  const stale = forCampaign(all, CAMPAIGN_STALE).filter(p => !changes.has(String(p.id || p.payment_id || '')));

  const rows = new Map();
  for (const r of roster) {
    rows.set(`${normalize(r.last_name)}|${normalize(r.first_name)}`, {
      rosterId: r.id,
      name: `${r.prefix || 'Bro.'} ${r.first_name} ${r.last_name}`.trim(),
      title: r.title,
      assessedCents: DUES_RATE_CENTS,
      paidCents: 0,
      remainingCents: DUES_RATE_CENTS,
      creditCents: 0,
      status: 'unpaid',
      payments: [],
      lastPaymentISO: null,
      _sortLast: r.last_name,
    });
  }

  const unmatched = [];
  for (const { p, campaign, externalId, change } of dues) {
    const hit = resolveBrother(p, roster);
    const dateISO = toISODate(p.created);
    if (change && (change.campaign_id !== p.campaign_id || change.roster_id !== hit?.entry.id
      || change.amount_cents !== p.amount || change.payment_date !== dateISO)) {
      throw Object.assign(new Error('A reassigned Zeffy receipt has changed. Verify the receipt and roster.'), { statusCode: 409 });
    }
    const assignedYear = change?.to_year || DUES_YEAR;
    if (includeAssignments && hit && externalId && p.amount > 0) {
      const r = hit.entry;
      zeffyPayments.push({
        externalId, rosterId: r.id, name: `${r.prefix || 'Bro.'} ${r.first_name} ${r.last_name}`.trim(),
        dateISO, amountCents: p.amount, campaign, campaignId: p.campaign_id,
        originalYear: change?.original_year || DUES_YEAR, assignedYear, revision: change?.revision || 0,
      });
    }
    if (assignedYear !== DUES_YEAR) continue;
    if (!hit) {
      unmatched.push({
        dateISO: toISODate(p.created),
        amountCents: p.amount,
        buyerName: `${p.buyer?.first_name || ''} ${p.buyer?.last_name || ''}`.trim(),
        buyerEmail: p.buyer?.email || '',
      });
      continue;
    }
    const row = rows.get(`${normalize(hit.entry.last_name)}|${normalize(hit.entry.first_name)}`);
    if (row) {
      row.payments.push({
        externalId: String(p.id || p.payment_id || ''),
        dateISO: toISODate(p.created),
        amountCents: p.amount,
        campaign,
        matchedVia: hit.matchedVia,
      });
    }
  }

  for (const a of adjustments) {
    const row = [...rows.values()].find((candidate) => candidate.rosterId === a.roster_id);
    if (!row) continue;
    row.payments.push({
      adjustmentId: a.id,
      dateISO: a.effective_date,
      amountCents: a.amount_cents,
      campaign: 'manual',
      transactionType: a.transaction_type,
      paymentMethod: a.payment_method || '',
      sourceReference: a.source_reference || '',
      note: a.note || '',
      enteredBy: a.entered_by_name,
      reversesAdjustmentId: a.reverses_adjustment_id,
      matchedVia: 'manual Lodge entry',
    });
  }

  const totals = {
    assessedCents: 0, collectedCents: 0, outstandingCents: 0,
    paidCount: 0, partialCount: 0, unpaidCount: 0,
  };

  const list = [...rows.values()].map((row) => {
    row.payments.sort((a, b) => (a.dateISO < b.dateISO ? 1 : -1));
    row.paidCents = row.payments.reduce((s, p) => s + p.amountCents, 0);
    row.remainingCents = Math.max(0, row.assessedCents - row.paidCents);
    row.creditCents = Math.max(0, row.paidCents - row.assessedCents);
    row.status = row.paidCents === 0 ? 'unpaid' : row.remainingCents === 0 ? 'paid' : 'partial';
    row.lastPaymentISO = row.payments[0]?.dateISO ?? null;

    totals.assessedCents += row.assessedCents;
    totals.collectedCents += row.paidCents;
    totals.outstandingCents += row.remainingCents;
    if (row.status === 'paid') totals.paidCount += 1;
    else if (row.status === 'partial') totals.partialCount += 1;
    else totals.unpaidCount += 1;
    return row;
  });

  /* Needs attention first. A dues page exists to show who to call. */
  const order = { unpaid: 0, partial: 1, paid: 2 };
  list.sort((a, b) => order[a.status] - order[b.status] || a._sortLast.localeCompare(b._sortLast));
  for (const row of list) delete row._sortLast;

  return {
    ...(includeAssignments ? { zeffyPayments } : {}),
    duesYear: DUES_YEAR,
    rateCents: DUES_RATE_CENTS,
    paymentLinks: duesPaymentLinks(),
    rows: list,
    unmatched,
    /* Last year's custom campaign is still open and still taking money. Payments
     * landing there are NOT counted above, and they would otherwise inflate this
     * year's collected figure. Surfaced so it gets closed rather than forgotten. */
    staleCampaign: stale.length
      ? { count: stale.length, totalCents: stale.reduce((s, p) => s + p.amount, 0) }
      : null,
    totals,
  };
};
