import cron from 'node-cron';
import { pool } from '../db.js';
import { getIO } from '../sockets/io.js';

// Runs every 10 seconds. This is the authoritative auto-release mechanism —
// the "lazy check on read" in seats.js keeps the UI honest between sweeps,
// but this job is what actually flips the DB state, so seats don't stay
// permanently marked 'held' if nobody happens to re-fetch the seat map.
export function startExpireHoldsJob() {
  cron.schedule('*/10 * * * * *', async () => {
    try {
      const result = await pool.query(
        `UPDATE show_seats
         SET status = 'available', held_by = NULL, held_until = NULL, version = version + 1
         WHERE status = 'held' AND held_until < now()
         RETURNING id, show_id`
      );
      if (result.rowCount === 0) return;

      const byShow = groupBy(result.rows, (r) => r.show_id);
      for (const [showId, rows] of Object.entries(byShow)) {
        getIO()?.to(`show:${showId}`).emit('seat:update', rows.map((r) => ({ id: r.id, status: 'available' })));
      }
    } catch (err) {
      console.error('expireHolds job failed:', err.message);
    }
  });
}

function groupBy(arr, keyFn) {
  return arr.reduce((acc, item) => {
    const key = keyFn(item);
    (acc[key] ||= []).push(item);
    return acc;
  }, {});
}
