import { dbAll, dbGet, dbRun, withTransaction } from './db.js';
import { assertAssistantRecordUnchanged } from './assistant-access.js';
import { buildDuesLedger, duesConfigured, duesPaymentLinks, fetchAllPayments } from './dues.js';
import { DUES_MANAGEMENT_ROLES, hasPermission } from './access-control.js';
import { prepareManualDuesPayment } from './dues-assistant.js';

const nowIso = () => new Date().toISOString();
const STATUSES = new Set(['Received', 'Under Review', 'Responded', 'Closed']);
const TRANSACTION_SIGNS = { payment: 1, credit: 1, refund: -1, chargeback: -1, correction: 1, reversal: -1 };
const METHODS = new Set(['Cash', 'Check', 'Money order', 'Bank transfer', 'Other']);
const clean = (value, max = 1000) => String(value || '').trim().slice(0, max);
const moneyCents = value => {
  const raw = String(value ?? '').trim();
  if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(raw)) return null;
  const [whole, fraction = ''] = raw.split('.');
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return amount > 0 && amount <= 10_000_000 ? amount : null;
};
const validDate = value => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
};
const failure = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const canManageDues = user => DUES_MANAGEMENT_ROLES.has(user?.role) && hasPermission(user, 'dues.manage');
export const canChangeZeffyYear = req => !req.assistant && canManageDues(req.user) && hasPermission(req.user, 'dues.ledger');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sameDuesSubmission = (record, intended) => Number(record.roster_id) === intended.rosterId
  && record.dues_year === intended.duesYear && record.transaction_type === intended.type
  && Number(record.amount_cents) === intended.signed && record.effective_date === intended.effectiveDate
  && record.payment_method === intended.method && (record.source_reference || '') === intended.source
  && (record.note || '') === intended.note;

export function mountMemberFeatures(app, {
  requireAuth, requireOwner, sendEmail, baseUrl, generateToken, hashSecret, generationFor, rateLimit,
}) {
  app.get('/api/dues/me', requireAuth, async (req, res, next) => {
    try {
      if (!hasPermission(req.user, 'dues.self')) throw failure(403, 'Personal dues access is not enabled.');
      const account = await dbGet('SELECT roster_id FROM users WHERE id=?', [req.user.id]);
      if (!account?.roster_id) throw failure(409, 'Your Lodge account is not yet linked to your roster record. Ask the Worshipful Master to review your enrollment.');
      if (!duesConfigured()) throw failure(503, 'Dues are not connected yet.');
      const ledger = await buildDuesLedger();
      const row = ledger.rows.find(item => item.rosterId === account.roster_id);
      if (!row) throw failure(404, 'Your dues record was not found.');
      res.setHeader('Cache-Control', 'private, no-store');
      res.json({ duesYear: ledger.duesYear, rateCents: ledger.rateCents, row, paymentLinks: duesPaymentLinks(), updatedAt: nowIso() });
    } catch (error) { next(error); }
  });

  app.post('/api/dues/zeffy-year', requireAuth, async (req, res, next) => {
    try {
      if (!canChangeZeffyYear(req)) throw failure(403, 'Dues year editing is restricted to authorized officers.');
      if (!duesConfigured()) throw failure(503, 'Dues are not connected yet.');
      const { externalId, rosterId, dateISO, amountCents, revision, fromYear, toYear, reason, clientSubmissionId } = req.body || {};
      const validYear = value => typeof value === 'string' && /^20\d{2}-\d{4}$/.test(value)
        && Number(value.slice(5)) === Number(value.slice(0, 4)) + 1;
      if (!validYear(fromYear) || !validYear(toYear) || fromYear === toYear)
        throw failure(400, 'Choose a different Masonic year with two consecutive years.');
      if (typeof reason !== 'string' || reason.trim().length < 5 || reason.trim().length > 500)
        throw failure(400, 'Enter a reason of 5 to 500 characters.');
      if (typeof externalId !== 'string' || !externalId || externalId.length > 255
        || !Number.isSafeInteger(rosterId) || rosterId <= 0 || !Number.isSafeInteger(amountCents) || amountCents <= 0
        || !Number.isSafeInteger(revision) || revision < 0 || typeof dateISO !== 'string' || !validDate(dateISO)
        || typeof clientSubmissionId !== 'string' || !UUID.test(clientSubmissionId))
        throw failure(400, 'Choose a Zeffy receipt and try again.');
      const key = [req.user.id, clientSubmissionId.toLowerCase()];
      const replay = async () => {
        const saved = await dbGet(`SELECT * FROM dues_zeffy_year_changes
          WHERE entered_by_user_id=? AND client_submission_id=?`, key);
        if (!saved) return null;
        if (saved.external_id !== externalId || saved.revision !== revision + 1 || saved.roster_id !== rosterId
          || saved.amount_cents !== amountCents || saved.payment_date !== dateISO || saved.from_year !== fromYear
          || saved.to_year !== toYear || saved.reason !== reason.trim())
          throw failure(409, 'This submission ID was already used for a different change.');
        return { id: saved.id, replayed: true, message: 'This change was already recorded. Check the refreshed ledger for the latest year.' };
      };
      res.setHeader('Cache-Control', 'private, no-store');
      const saved = await replay();
      if (saved) return res.json(saved);
      // Fetch outside the transaction. Rebuild from that response under the member lock
      // so a different receipt cannot be moved away concurrently against the same refund.
      const payments = await fetchAllPayments();
      const stale = () => failure(409, 'The payment or its year has changed. Refresh the ledger and review the receipt.');
      const result = await withTransaction(async () => {
        const officer = await dbGet(`SELECT u.role,u.permissions_json,u.access_revoked_at,s.expires_at
          FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.id=? AND s.id=? FOR SHARE`,
          [req.user.id, req.authSessionId]);
        if (!officer || officer.access_revoked_at || !(Date.parse(officer.expires_at) > Date.now())
          || !canChangeZeffyYear({ user: officer })) throw failure(403, 'Sign in again with dues editing access.');
        if (!await dbGet('SELECT id FROM roster WHERE id=? FOR UPDATE', [rosterId])) throw stale();
        const previous = await replay();
        if (previous) return previous;
        const ledger = await buildDuesLedger({ includeAssignments: true, payments });
        const receipt = ledger.zeffyPayments.find(p => p.externalId === externalId);
        if (!receipt || receipt.rosterId !== rosterId || receipt.amountCents !== amountCents
          || receipt.dateISO !== dateISO || receipt.assignedYear !== fromYear || receipt.revision !== revision) throw stale();
        if (fromYear === ledger.duesYear && ledger.rows.find(r => r.rosterId === rosterId)?.paidCents < amountCents)
          throw failure(409, 'Review refunds and corrections first. This change would leave a negative paid balance.');
        const timestamp = nowIso();
        // The unique receipt/revision pair allows only one writer for this exact version.
        const inserted = await dbRun(`INSERT INTO dues_zeffy_year_changes
          (external_id,revision,roster_id,campaign_id,campaign,amount_cents,payment_date,original_year,
           from_year,to_year,reason,entered_by_user_id,client_submission_id,created_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING RETURNING id`,
          [externalId, revision + 1, rosterId, receipt.campaignId, receipt.campaign, amountCents, dateISO,
            receipt.originalYear, fromYear, toYear, reason.trim(), ...key, timestamp]);
        if (!inserted.lastID) {
          const recorded = await replay();
          if (recorded) return recorded;
          throw stale();
        }
        const details = { yearChangeId: inserted.lastID, rosterId, amountCents, dateISO, fromYear, toYear, revision: revision + 1 };
        await dbRun(`INSERT INTO audit_events (user_id,action,ip_address,user_agent,details_json,created_at)
          VALUES (?,?,?,?,?,?)`, [req.user.id, 'dues_zeffy_year_changed', req.ip, clean(req.get('user-agent'), 500), JSON.stringify(details), timestamp]);
        return { id: inserted.lastID, replayed: false, message: `Zeffy payment assigned to ${toYear}.` };
      });
      res.status(result.replayed ? 200 : 201).json(result);
    } catch (error) { next(error); }
  });

  app.post('/api/dues/manual-assist', requireAuth, rateLimit({key:'dues-manual-assist',maximum:12,windowMs:3600000}), async (req, res, next) => {
    try {
      if (!canManageDues(req.user)) {
        throw failure(403, 'Only the Worshipful Master, Secretary offices, and Treasurer offices may prepare manual dues entries.');
      }
      const source = clean(req.body?.text, 2001);
      if (source.length < 12 || source.length > 2000) throw failure(400, 'Describe one payment in 12 to 2,000 characters.');
      if (!duesConfigured()) throw failure(503, 'Dues are not connected yet.');
      const ledger = await buildDuesLedger();
      const proposal = await prepareManualDuesPayment(source, ledger, generationFor(req.user.id));
      res.setHeader('Cache-Control', 'private, no-store');
      res.json({ proposal, saved: false });
    } catch (error) { next(error); }
  });

  app.post('/api/dues/adjustments', requireAuth, async (req, res, next) => {
    try {
      if (!canManageDues(req.user)) {
        throw failure(403, 'Only the Worshipful Master, Secretary offices, and Treasurer offices may record non-Zeffy dues activity.');
      }
      const rosterId = Number(req.body?.rosterId);
      const type = clean(req.body?.transactionType, 30).toLowerCase();
      const cents = moneyCents(req.body?.amount);
      const effectiveDate = clean(req.body?.effectiveDate, 10);
      const method = clean(req.body?.paymentMethod, 40);
      const source = clean(req.body?.sourceReference, 160);
      const note = clean(req.body?.note, 500);
      const suppliedSubmissionId = req.body?.clientSubmissionId;
      if (suppliedSubmissionId !== undefined && (typeof suppliedSubmissionId !== 'string' || !UUID.test(suppliedSubmissionId.trim()))) {
        throw failure(400, 'Use a valid submission ID for this dues entry.');
      }
      const submissionId = suppliedSubmissionId === undefined ? null : suppliedSubmissionId.trim().toLowerCase();
      if (!Number.isSafeInteger(rosterId) || rosterId < 1 || !Object.hasOwn(TRANSACTION_SIGNS, type) || !cents
          || !validDate(effectiveDate) || !METHODS.has(method)) {
        throw failure(400, 'Choose a Brother, transaction type, amount, date, and payment method.');
      }
      if (type === 'reversal') throw failure(400, 'Use the reverse action on the original entry.');
      if (/\bzeffy\b/i.test(`${source} ${note}`)) throw failure(409, 'Zeffy payments are reconciled automatically. Do not record them manually.');
      const signed = cents * TRANSACTION_SIGNS[type];
      const duesYear = process.env.DUES_YEAR || '2026-2027';
      const intended = { rosterId, duesYear, type, signed, effectiveDate, method, source, note };
      let id; let replayed = false;
      await withTransaction(async () => {
        const useRecordedSubmission = async () => {
          if (!submissionId) return false;
          const recorded = await dbGet('SELECT * FROM dues_adjustments WHERE entered_by_user_id=? AND client_submission_id=?', [req.user.id, submissionId]);
          if (!recorded) return false;
          if (!sameDuesSubmission(recorded, intended)) throw failure(409, 'That submission ID belongs to different dues activity. Review the ledger and start a new entry.');
          id = recorded.id; replayed = true;
          return true;
        };
        if (await useRecordedSubmission()) return;
        const brother = await dbGet('SELECT id,first_name,last_name FROM roster WHERE id=? FOR UPDATE', [rosterId]);
        await assertAssistantRecordUnchanged(req);
        if (!brother) throw failure(404, 'That Brother was not found on the Lodge roster.');
        if (await useRecordedSubmission()) return;
        if (source && await dbGet(`SELECT 1 FROM dues_adjustments a
          WHERE a.roster_id=? AND a.dues_year=? AND LOWER(a.source_reference)=LOWER(?)
            AND a.transaction_type=? AND a.amount_cents=?
            AND NOT EXISTS (SELECT 1 FROM dues_adjustments r WHERE r.reverses_adjustment_id=a.id)`,
          [rosterId, duesYear, source, type, signed])) {
          throw failure(409, 'That payment reference has already been recorded for this Brother.');
        }
        if (!source && await dbGet(`SELECT 1 FROM dues_adjustments a
          WHERE a.roster_id=? AND a.dues_year=? AND a.source_reference IS NULL
            AND a.transaction_type=? AND a.amount_cents=? AND a.effective_date=? AND a.payment_method=?
            AND NOT EXISTS (SELECT 1 FROM dues_adjustments r WHERE r.reverses_adjustment_id=a.id)`,
          [rosterId, duesYear, type, signed, effectiveDate, method])) {
          throw failure(409, 'An identical entry without a reference is already recorded. Check the ledger, or enter a distinct receipt reference for a separate payment.');
        }
        const inserted = await dbRun(`INSERT INTO dues_adjustments
          (roster_id,dues_year,transaction_type,amount_cents,effective_date,payment_method,source_reference,note,entered_by_user_id,created_at,client_submission_id)
          VALUES (?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT (entered_by_user_id,client_submission_id) WHERE client_submission_id IS NOT NULL DO NOTHING RETURNING id`,
          [rosterId, duesYear, type, signed, effectiveDate, method, source || null, note || null, req.user.id, nowIso(), submissionId]);
        if (!inserted.lastID) {
          if (await useRecordedSubmission()) return;
          throw failure(409, 'This dues submission could not be confirmed. Refresh the ledger before trying again.');
        }
        id = inserted.lastID;
        await dbRun(`INSERT INTO audit_events (user_id,action,ip_address,user_agent,details_json,created_at)
          VALUES (?,?,?,?,?,?)`, [req.user.id, 'dues_adjustment_recorded', req.ip, clean(req.get('user-agent'), 500), JSON.stringify({ adjustmentId: id, rosterId, transactionType: type, amountCents: signed, effectiveDate }), nowIso()]);
      });
      res.setHeader('Cache-Control', 'private, no-store');
      res.status(replayed ? 200 : 201).json({ id, replayed, message: replayed ? 'This dues activity was already recorded. No second entry was added.' : 'The non-Zeffy dues activity was recorded.' });
    } catch (error) { next(error); }
  });

  app.post('/api/dues/adjustments/:id/reverse', requireAuth, async (req, res, next) => {
    try {
      if (!canManageDues(req.user)) throw failure(403, 'Dues adjustment access is restricted.');
      const originalId = Number(req.params.id); const reason = clean(req.body?.reason, 500);
      if (!Number.isSafeInteger(originalId) || originalId < 1 || !reason) throw failure(400, 'Give the reason for the reversal.');
      let id;
      await withTransaction(async () => {
        const original = await dbGet('SELECT * FROM dues_adjustments WHERE id=? FOR UPDATE', [originalId]);
        await assertAssistantRecordUnchanged(req);
        if (!original) throw failure(404, 'The original dues entry was not found.');
        if (original.transaction_type === 'reversal') throw failure(400, 'A reversal cannot be reversed. Record a new, verified entry if another correction is needed.');
        if (await dbGet('SELECT 1 FROM dues_adjustments WHERE reverses_adjustment_id=?', [originalId])) throw failure(409, 'That entry has already been reversed.');
        const inserted = await dbRun(`INSERT INTO dues_adjustments
          (roster_id,dues_year,transaction_type,amount_cents,effective_date,payment_method,source_reference,note,entered_by_user_id,reverses_adjustment_id,created_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?)`, [original.roster_id, original.dues_year, 'reversal', -original.amount_cents, nowIso().slice(0,10), original.payment_method, original.source_reference, reason, req.user.id, originalId, nowIso()]);
        id = inserted.lastID;
        await dbRun(`INSERT INTO audit_events (user_id,action,ip_address,user_agent,details_json,created_at)
          VALUES (?,?,?,?,?,?)`, [req.user.id, 'dues_adjustment_reversed', req.ip, clean(req.get('user-agent'), 500), JSON.stringify({ adjustmentId: id, reversesAdjustmentId: originalId, rosterId: original.roster_id }), nowIso()]);
      });
      res.status(201).json({ id, message: 'The original entry remains in the record and a reversal was added.' });
    } catch (error) { next(error); }
  });

  app.post('/api/suggestions', requireAuth, async (req, res, next) => {
    try {
      if (!hasPermission(req.user, 'suggestions.create')) throw failure(403, 'Suggestion Box access is not enabled.');
      const category = clean(req.body?.category, 80) || 'General Lodge suggestion';
      const subject = clean(req.body?.subject, 160);
      const body = clean(req.body?.body, 5000);
      if (!subject || body.length < 10) throw failure(400, 'Add a short subject and enough detail for the Worshipful Master to understand the suggestion.');
      const reference = `SUG-${String(generateToken()).slice(0,8).toUpperCase()}`;
      await dbRun(`INSERT INTO suggestions (reference_code,submitted_by_user_id,category,subject,body,status,submitted_at,updated_at)
        VALUES (?,?,?,?,?,'Received',?,?)`, [reference, req.user.id, category, subject, body, nowIso(), nowIso()]);
      res.status(201).json({ reference, status: 'Received', message: 'Received. Your suggestion is confidential to WM Dixon-Saunders.' });
    } catch (error) { next(error); }
  });

  app.get('/api/suggestions/me', requireAuth, async (req, res, next) => {
    try {
      if (!hasPermission(req.user, 'suggestions.create')) throw failure(403, 'Suggestion Box access is not enabled.');
      const rows = await dbAll(`SELECT reference_code,category,subject,status,owner_response,submitted_at,updated_at
        FROM suggestions WHERE submitted_by_user_id=? ORDER BY submitted_at DESC`, [req.user.id]);
      res.setHeader('Cache-Control', 'private, no-store'); res.json({ suggestions: rows });
    } catch (error) { next(error); }
  });

  app.get('/api/admin/suggestions', requireAuth, requireOwner, async (_req, res, next) => {
    try {
      const rows = await dbAll(`SELECT s.id,s.reference_code,s.category,s.subject,s.body,s.status,s.owner_response,s.submitted_at,s.updated_at,u.name AS submitted_by
        FROM suggestions s JOIN users u ON u.id=s.submitted_by_user_id ORDER BY s.submitted_at DESC`);
      res.setHeader('Cache-Control', 'private, no-store'); res.json({ suggestions: rows });
    } catch (error) { next(error); }
  });

  app.patch('/api/admin/suggestions/:id', requireAuth, requireOwner, async (req, res, next) => {
    try {
      const id = Number(req.params.id); const status = clean(req.body?.status, 30); const response = clean(req.body?.response, 3000);
      if (!Number.isSafeInteger(id) || id < 1 || !STATUSES.has(status)) throw failure(400, 'Choose a valid suggestion status.');
      if (status === 'Responded' && !response) throw failure(400, 'Add the response before marking this suggestion Responded.');
      const updated = await withTransaction(async()=>{
        await assertAssistantRecordUnchanged(req);
        return dbRun(`UPDATE suggestions SET status=?,owner_response=?,reviewed_by_user_id=?,updated_at=? WHERE id=?`, [status, response || null, req.user.id, nowIso(), id]);
      });
      if (!updated.changes) throw failure(404, 'That suggestion was not found.');
      res.json({ message: 'Suggestion status updated.' });
    } catch (error) { next(error); }
  });

  app.get('/api/admin/member-access', requireAuth, requireOwner, async (_req, res, next) => {
    try {
      const rows = await dbAll(`SELECT r.id,r.first_name,r.last_name,r.title,r.prefix,r.emails,
        u.id AS user_id,u.email AS account_email,u.access_revoked_at,
        i.id AS invitation_id,i.email AS invitation_email,i.expires_at
        FROM roster r LEFT JOIN users u ON u.roster_id=r.id AND u.access_revoked_at IS NULL
        LEFT JOIN invitations i ON i.roster_id=r.id AND i.used_at IS NULL AND i.expires_at>?
        ORDER BY r.last_name,r.first_name`, [nowIso()]);
      res.setHeader('Cache-Control', 'private, no-store'); res.json({ members: rows });
    } catch (error) { next(error); }
  });

  app.post('/api/admin/member-access/:rosterId/invite', requireAuth, requireOwner, async (req, res, next) => {
    try {
      const rosterId = Number(req.params.rosterId); const requestedEmail = clean(req.body?.email, 320).toLowerCase();
      const brother = await dbGet('SELECT * FROM roster WHERE id=?', [rosterId]);
      if (!brother) throw failure(404, 'That Brother was not found.');
      const emails = (brother.emails || []).map(value => String(value).toLowerCase());
      const email = requestedEmail || emails[0] || '';
      if (!email || !emails.includes(email)) throw failure(400, 'Choose a verified email address from the Lodge roster.');
      const name = `${brother.first_name} ${brother.last_name}`.trim(); const token = generateToken();
      const expiresAt = new Date(Date.now() + 7*86400000).toISOString();
      await withTransaction(async () => {
        await assertAssistantRecordUnchanged(req);
        if (await dbGet('SELECT 1 FROM users WHERE roster_id=? AND access_revoked_at IS NULL', [rosterId])) throw failure(409, 'This Brother already has an active account.');
        if (await dbGet('SELECT 1 FROM users WHERE lower(email)=lower(?) AND access_revoked_at IS NULL', [email])) throw failure(409, 'That email already belongs to an active account. Link it from Member Access instead of creating a duplicate.');
        await dbRun('DELETE FROM invitations WHERE roster_id=? AND used_at IS NULL', [rosterId]);
        await dbRun(`INSERT INTO invitations (email,name,role,token_hash,invited_by_user_id,expires_at,created_at,permissions_json,roster_id)
          VALUES (?,?, 'member',?,?,?,?,NULL,?)`, [email,name,hashSecret(token),req.user.id,expiresAt,nowIso(),rosterId]);
      });
      const inviteUrl = `${baseUrl(req)}/?invite=${encodeURIComponent(token)}&email=${encodeURIComponent(email)}`;
      let emailSent = false;
      if (req.body?.sendEmail === true) emailSent = await sendEmail({ to:email, subject:'Your Stone Square Dashboard account', text:`${name},\n\nYour private Stone Square Dashboard account is ready. Use this link to create your password:\n\n${inviteUrl}\n\nThe link expires in 7 days. Your account includes your personal dues record, finalized Lodge minutes and Treasurer Reports, the Report Generator, and the confidential Suggestion Box.` });
      res.status(201).json({ inviteUrl, emailSent, expiresAt });
    } catch (error) { next(error); }
  });
}
