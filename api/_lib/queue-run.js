'use strict';
const { random, retry } = require('./common');

const gate = 'stats/queueGate';
const minute = 60000;
const period = 30 * minute;
const initial = 13 * minute; // GitHub's existing :13 and :43 UTC.
const slotAt = time => time - ((time - initial) % period);
const clear = { ok: true, attention: false };
const alert = { ok: false, attention: true };

// The two clocks compete for one interval. A delayed GitHub event services the
// current interval only. Never replay missed intervals or use client time.
async function runQueue(db, mail, leads, source, planned) {
  const fallback = source === 'standby';
  const manual = source === 'manual';
  const now = Date.now();
  const slot = slotAt(now);
  if (fallback && (!Number.isFinite(planned) || planned > now || slotAt(planned) !== slot))
    return clear;
  const owner = random();
  const claim = await retry(async () => {
    const row = await db.read(gate);
    const state = row.data || {};
    if (state.until > Date.now()) return clear;
    if (!manual && state.completed >= slot) {
      // A standby run may have found a new problem. Let GitHub surface it
      // exactly once, without reprocessing the queue or the daily report.
      if (!fallback && state.pending) {
        state.pending = false;
        await db.commit([row]);
        return alert;
      }
      return clear;
    }
    row.data = { ...state, owner, until: Date.now() + 3 * minute };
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
        state.completed = slot;
        state.at = Date.now();
        state.source = source;
        state.pending = fallback && attention;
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
    if (fallback) console.info('Support queue standby completed interval', new Date(slot).toISOString());
    return outcome;
  } catch (err) {
    await finish(null).catch(() => {}); // A lost response cannot undo another owner's claim.
    throw err;
  }
}

module.exports = { runQueue, slotAt };
