'use strict';
const { random, retry } = require('./common');

const gate = 'stats/queueGate';
const minute = 60000;
const period = 30 * minute;
const start = 18 * minute; // Vercel opens each interval at :18 or :48.
const keyOffset = 5 * minute;
const primaryWindow = 20 * minute;
// Keep the existing :13/:43 Firestore keys across deployments. They identify
// the Vercel occurrence five minutes later, not when the backup should run.
const slotAt = time => Math.floor((time - start) / period) * period + start - keyOffset;
const clear = { ok: true, attention: false };
const alert = { ok: false, attention: true };

// GitHub ordinarily arrives 25 minutes after the preceding Vercel occurrence.
// A late backup must not steal the next primary window. If an entire interval
// was missed or the primary failed, recover once, without replaying history.
async function runQueue(db, mail, leads, source, planned) {
  const primary = source === 'vercel';
  const backup = source === 'github';
  const manual = source === 'manual';
  if (!primary && !backup && !manual) throw Error('Unknown queue source');
  const now = Date.now();
  const slot = slotAt(now);
  if (primary && (!Number.isFinite(planned) || planned > now || slotAt(planned) !== slot))
    return clear;
  const owner = random();
  const claim = await retry(async () => {
    const row = await db.read(gate);
    const state = row.data || {};
    const current = Date.now();
    if (slotAt(current) !== slot || state.until > current || state.completed > slot) return clear;
    const overdue = Number.isFinite(state.completed) && state.completed < slot - period;
    const waiting = backup && current < slot + keyOffset + primaryWindow &&
      state.primaryAttempt !== slot && !overdue;
    if ((!manual && state.completed === slot) || waiting) {
      // A pending warning can still reach GitHub once during the grace period.
      if (backup && state.pending) {
        state.pending = false;
        await db.commit([row]);
        return alert;
      }
      return clear;
    }
    row.data = { ...state, owner, until: current + 3 * minute };
    if (primary) row.data.primaryAttempt = slot;
    await db.commit([row]);
    return null;
  });
  if (claim) return claim;

  async function finish(result) {
    return retry(async () => {
      const row = await db.read(gate);
      const state = row.data;
      if (state?.owner !== owner) throw Error('Queue lease lost');
      delete state.owner;
      delete state.until;
      const attention = Boolean(result?.attention || state.pending);
      if (result) {
        delete state.primaryAttempt;
        state.completed = slot;
        state.at = Date.now();
        state.source = source;
        state.pending = primary && attention;
      }
      await db.commit([row]);
      return attention ? alert : clear;
    });
  }
  try {
    // A retention error needs attention but must not starve time-sensitive mail.
    // Retry cleanup at the next interval. Failed sweeps release the current one.
    let cleanupFailed = false;
    try { await leads.purge(); } catch { cleanupFailed = true; }
    const result = await mail.sweep();
    const outcome = await finish(cleanupFailed ? alert : result);
    if (!manual) console.info('Support queue completed', source, new Date(slot + keyOffset).toISOString());
    return outcome;
  } catch (err) {
    await finish(null).catch(() => {}); // A lost response cannot undo another owner's claim.
    throw err;
  }
}

module.exports = { runQueue, slotAt };
