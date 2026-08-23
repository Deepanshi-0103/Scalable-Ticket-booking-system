import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { getIO } from '../sockets/io.js';
import { offerNextWaitlistSeat } from '../jobs/waitlistLogic.js';

const router = Router();

const joinSchema = z.object({ show_id: z.string().uuid(), category: z.string().min(1) });

// Customer joins the waitlist for a sold-out category. We only allow joining
// if the category truly has zero available seats right now, to keep the
// waitlist meaningful (otherwise people would queue instead of just booking).
router.post('/join', requireAuth, async (req, res) => {
  const parsed = joinSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { show_id, category } = parsed.data;

  const available = await pool.query(
    `SELECT count(*) FROM show_seats
     WHERE show_id = $1 AND category = $2
       AND (status = 'available'
            OR (status = 'held' AND held_until < now())
            OR (status = 'offered' AND offer_expires_at < now()))`,
    [show_id, category]
  );
  if (Number(available.rows[0].count) > 0) {
    return res.status(409).json({ error: 'Seats are currently available in this category — book directly instead' });
  }

  const existing = await pool.query(
    `SELECT id FROM waitlist_entries WHERE show_id=$1 AND category=$2 AND customer_id=$3 AND status IN ('waiting','offered')`,
    [show_id, category, req.user.id]
  );
  if (existing.rowCount > 0) return res.status(409).json({ error: 'Already on the waitlist for this category' });

  const result = await pool.query(
    `INSERT INTO waitlist_entries (customer_id, show_id, category) VALUES ($1,$2,$3) RETURNING *`,
    [req.user.id, show_id, category]
  );
  res.status(201).json(result.rows[0]);
});

router.get('/my', requireAuth, async (req, res) => {
  const result = await pool.query(
    `SELECT w.*, e.title AS event_title, s.show_datetime FROM waitlist_entries w
     JOIN shows s ON s.id = w.show_id JOIN events e ON e.id = s.event_id
     WHERE w.customer_id = $1 ORDER BY w.created_at DESC`,
    [req.user.id]
  );
  res.json(result.rows);
});

// Accept a time-limited waitlist offer — converts directly to a hold owned by
// this customer so they go through the normal confirm/pay flow with a fresh TTL.
router.post('/offer/:seatId/accept', requireAuth, async (req, res) => {
  try {
    const held = await withTransaction(async (client) => {
      const seat = await client.query(`SELECT * FROM show_seats WHERE id = $1 FOR UPDATE`, [req.params.seatId]);
      if (seat.rowCount === 0) throw new OfferError('Seat not found');
      const row = seat.rows[0];
      if (row.status !== 'offered' || row.offered_to !== req.user.id || row.offer_expires_at < new Date()) {
        throw new OfferError('This offer is no longer valid');
      }
      const showRes = await client.query('SELECT hold_ttl_seconds FROM shows WHERE id = $1', [row.show_id]);
      const updated = await client.query(
        `UPDATE show_seats SET status='held', held_by=$1, held_until = now() + ($2 || ' seconds')::interval,
         offered_to=NULL, offer_expires_at=NULL, version = version + 1 WHERE id = $3 RETURNING *`,
        [req.user.id, showRes.rows[0].hold_ttl_seconds, req.params.seatId]
      );
      await client.query(
        `UPDATE waitlist_entries SET status='fulfilled' WHERE customer_id=$1 AND offered_show_seat_id=$2`,
        [req.user.id, req.params.seatId]
      );
      return updated.rows[0];
    });

    getIO()?.to(`show:${held.show_id}`).emit('seat:update', [{ id: held.id, status: 'held' }]);
    res.json({ seat: held, message: 'Seat held — proceed to confirm booking before it expires', expires_at: held.held_until });
  } catch (err) {
    if (err instanceof OfferError) return res.status(409).json({ error: err.message });
    throw err;
  }
});

class OfferError extends Error {}

export default router;
