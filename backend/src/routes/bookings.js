import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { generateBookingRef } from '../utils/bookingRef.js';
import { generateQrBuffer } from '../utils/qr.js';
import { sendBookingConfirmation } from '../utils/email.js';
import { getIO } from '../sockets/io.js';
import { offerNextWaitlistSeat } from '../jobs/waitlistLogic.js';

const router = Router();

const confirmSchema = z.object({ seat_ids: z.array(z.string().uuid()).min(1) });

// Confirm a booking for seats the customer currently holds. Re-checks under
// lock that the hold is still theirs and unexpired before committing — a
// customer's held-but-expired seats must not be bookable.
router.post('/show/:showId/confirm', requireAuth, async (req, res) => {
  const parsed = confirmSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { showId } = req.params;
  const { seat_ids } = parsed.data;

  try {
    const result = await withTransaction(async (client) => {
      const locked = await client.query(
        `SELECT id, category, row_label, seat_number, status, held_by, held_until
         FROM show_seats WHERE id = ANY($1::uuid[]) AND show_id = $2 ORDER BY id FOR UPDATE`,
        [seat_ids, showId]
      );
      if (locked.rowCount !== seat_ids.length) throw new ConfirmError('Seat not found');

      for (const s of locked.rows) {
        if (s.status !== 'held' || s.held_by !== req.user.id || s.held_until < new Date()) {
          throw new ConfirmError(`Hold on seat ${s.row_label}${s.seat_number} has expired or is not yours`);
        }
      }

      const pricing = await client.query('SELECT category, price FROM show_pricing WHERE show_id = $1', [showId]);
      const priceMap = Object.fromEntries(pricing.rows.map((p) => [p.category, Number(p.price)]));
      const total = locked.rows.reduce((sum, s) => sum + (priceMap[s.category] || 0), 0);

      const bookingRef = generateBookingRef();
      const booking = await client.query(
        `INSERT INTO bookings (booking_ref, customer_id, show_id, total_amount) VALUES ($1,$2,$3,$4) RETURNING *`,
        [bookingRef, req.user.id, showId, total]
      );

      await client.query(
        `UPDATE show_seats SET status = 'booked', held_by = NULL, held_until = NULL, version = version + 1
         WHERE id = ANY($1::uuid[])`,
        [seat_ids]
      );
      for (const s of locked.rows) {
        await client.query('INSERT INTO booking_seats (booking_id, show_seat_id) VALUES ($1,$2)', [booking.rows[0].id, s.id]);
      }

      return { booking: booking.rows[0], seats: locked.rows };
    });

    // Fire real-time update + QR/email outside the DB transaction (non-critical if slow)
    getIO()?.to(`show:${showId}`).emit('seat:update', result.seats.map((s) => ({ id: s.id, status: 'booked' })));

    const show = await pool.query(
      `SELECT s.show_datetime, e.title FROM shows s JOIN events e ON e.id = s.event_id WHERE s.id = $1`,
      [showId]
    );
    const qrBuffer = await generateQrBuffer(result.booking.booking_ref, showId);
    sendBookingConfirmation({
      to: req.user.email,
      bookingRef: result.booking.booking_ref,
      showTitle: show.rows[0]?.title,
      showDatetime: show.rows[0]?.show_datetime,
      seats: result.seats,
      qrBuffer,
    }).catch((err) => console.error('Email send failed:', err.message));

    res.status(201).json(result.booking);
  } catch (err) {
    if (err instanceof ConfirmError) return res.status(409).json({ error: err.message });
    throw err;
  }
});

router.get('/my', requireAuth, async (req, res) => {
  const result = await pool.query(
    `SELECT b.*, e.title AS event_title, s.show_datetime,
            json_agg(json_build_object('row', ss.row_label, 'number', ss.seat_number, 'category', ss.category)) AS seats
     FROM bookings b
     JOIN shows s ON s.id = b.show_id
     JOIN events e ON e.id = s.event_id
     JOIN booking_seats bs ON bs.booking_id = b.id
     JOIN show_seats ss ON ss.id = bs.show_seat_id
     WHERE b.customer_id = $1
     GROUP BY b.id, e.title, s.show_datetime
     ORDER BY b.created_at DESC`,
    [req.user.id]
  );
  res.json(result.rows);
});

// Cancelling a booking frees the seats and, per seat category, offers the seat
// to the next person in that show's waitlist queue (see jobs/waitlistLogic.js).
router.post('/:id/cancel', requireAuth, async (req, res) => {
  const booking = await pool.query('SELECT * FROM bookings WHERE id = $1 AND customer_id = $2', [req.params.id, req.user.id]);
  if (booking.rowCount === 0) return res.status(404).json({ error: 'Booking not found' });
  if (booking.rows[0].status === 'cancelled') return res.status(409).json({ error: 'Already cancelled' });

  const seats = await withTransaction(async (client) => {
    await client.query(`UPDATE bookings SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [req.params.id]);
    const seatRows = await client.query(
      `SELECT ss.id, ss.category, ss.show_id FROM show_seats ss
       JOIN booking_seats bs ON bs.show_seat_id = ss.id WHERE bs.booking_id = $1`,
      [req.params.id]
    );
    await client.query(
      `UPDATE show_seats SET status = 'available', held_by = NULL, held_until = NULL, version = version + 1
       WHERE id = ANY($1::uuid[])`,
      [seatRows.rows.map((r) => r.id)]
    );
    return seatRows.rows;
  });

  getIO()?.to(`show:${seats[0]?.show_id}`).emit('seat:update', seats.map((s) => ({ id: s.id, status: 'available' })));

  // Try to hand each freed seat to the next waitlisted customer for that category
  for (const seat of seats) {
    await offerNextWaitlistSeat(seat.show_id, seat.category, seat.id).catch((err) =>
      console.error('Waitlist offer failed:', err.message)
    );
  }

  res.json({ cancelled: true });
});

class ConfirmError extends Error {}

export default router;
