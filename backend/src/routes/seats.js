import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { getIO } from '../sockets/io.js';

const router = Router();

// GET seat map for a show. Lazily treats expired holds/offers as available
// on read, so the map is correct even a few seconds before the cron sweep runs.
router.get('/show/:showId', async (req, res) => {
  const result = await pool.query(
    `SELECT id, row_label, seat_number, category,
            CASE
              WHEN status = 'held' AND held_until < now() THEN 'available'
              WHEN status = 'offered' AND offer_expires_at < now() THEN 'available'
              ELSE status
            END AS status
     FROM show_seats WHERE show_id = $1
     ORDER BY row_label, seat_number`,
    [req.params.showId]
  );
  res.json(result.rows);
});

const holdSchema = z.object({ seat_ids: z.array(z.string().uuid()).min(1).max(10) });

// Place a hold on one or more seats. This is the concurrency-critical endpoint:
// SELECT ... FOR UPDATE takes a row lock, so if two requests race for the same
// seat, the second blocks until the first transaction commits/rolls back, then
// re-checks status and fails cleanly instead of both succeeding.
router.post('/show/:showId/hold', requireAuth, async (req, res) => {
  const parsed = holdSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { showId } = req.params;
  const { seat_ids } = parsed.data;

  const showRes = await pool.query('SELECT hold_ttl_seconds FROM shows WHERE id = $1', [showId]);
  if (showRes.rowCount === 0) return res.status(404).json({ error: 'Show not found' });
  const ttl = showRes.rows[0].hold_ttl_seconds;

  try {
    const held = await withTransaction(async (client) => {
      // Lock rows in a fixed order (by id) to avoid deadlocks when two multi-seat
      // requests overlap on different seats.
      const locked = await client.query(
        `SELECT id, status, held_until, offer_expires_at FROM show_seats
         WHERE id = ANY($1::uuid[]) AND show_id = $2
         ORDER BY id FOR UPDATE`,
        [seat_ids, showId]
      );

      if (locked.rowCount !== seat_ids.length) {
        throw new HoldError('One or more seats not found for this show');
      }

      for (const row of locked.rows) {
        const effectivelyFree =
          row.status === 'available' ||
          (row.status === 'held' && row.held_until < new Date()) ||
          (row.status === 'offered' && row.offer_expires_at < new Date());
        if (!effectivelyFree) {
          throw new HoldError(`Seat ${row.id} is no longer available`);
        }
      }

      const updated = await client.query(
        `UPDATE show_seats
         SET status = 'held', held_by = $1, held_until = now() + ($2 || ' seconds')::interval,
             offered_to = NULL, offer_expires_at = NULL, version = version + 1
         WHERE id = ANY($3::uuid[])
         RETURNING id, row_label, seat_number, category, held_until`,
        [req.user.id, ttl, seat_ids]
      );
      return updated.rows;
    });

    getIO()?.to(`show:${showId}`).emit('seat:update', held.map((s) => ({ id: s.id, status: 'held' })));
    res.json({ held, expires_at: held[0]?.held_until });
  } catch (err) {
    if (err instanceof HoldError) return res.status(409).json({ error: err.message });
    throw err;
  }
});

// Explicit release, e.g. customer navigates away / abandons checkout via a beacon call.
router.post('/show/:showId/release', requireAuth, async (req, res) => {
  const parsed = holdSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { showId } = req.params;
  const { seat_ids } = parsed.data;

  const result = await pool.query(
    `UPDATE show_seats SET status = 'available', held_by = NULL, held_until = NULL, version = version + 1
     WHERE id = ANY($1::uuid[]) AND show_id = $2 AND status = 'held' AND held_by = $3
     RETURNING id`,
    [seat_ids, showId, req.user.id]
  );

  getIO()?.to(`show:${showId}`).emit('seat:update', result.rows.map((s) => ({ id: s.id, status: 'available' })));
  res.json({ released: result.rows.map((r) => r.id) });
});

class HoldError extends Error {}

export default router;
