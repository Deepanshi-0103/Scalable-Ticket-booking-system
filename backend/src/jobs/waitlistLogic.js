import { pool, withTransaction } from '../db.js';
import { sendWaitlistOffer } from '../utils/email.js';
import { getIO } from '../sockets/io.js';

// Called whenever a seat of `category` on `showId` becomes free (cancellation,
// or a previous offer expiring unclaimed). Finds the longest-waiting customer
// on the waitlist for that category and time-limits an offer to them.
// FIFO ordering comes from ORDER BY created_at on waitlist_entries.
export async function offerNextWaitlistSeat(showId, category, freedSeatId) {
  const result = await withTransaction(async (client) => {
    // Lock the seat row so it can't be grabbed by a normal hold() call mid-offer
    const seatLock = await client.query(
      `SELECT id, status FROM show_seats WHERE id = $1 FOR UPDATE`,
      [freedSeatId]
    );
    if (seatLock.rowCount === 0 || seatLock.rows[0].status !== 'available') {
      return null; // seat already taken by the time we got here — nothing to do
    }

    const nextInLine = await client.query(
      `SELECT * FROM waitlist_entries
       WHERE show_id = $1 AND category = $2 AND status = 'waiting'
       ORDER BY created_at ASC LIMIT 1 FOR UPDATE`,
      [showId, category]
    );
    if (nextInLine.rowCount === 0) return null; // nobody waiting

    const entry = nextInLine.rows[0];
    const showRes = await client.query('SELECT offer_ttl_seconds, event_id FROM shows WHERE id = $1', [showId]);
    const offerTtl = showRes.rows[0].offer_ttl_seconds;

    await client.query(
      `UPDATE show_seats SET status = 'offered', offered_to = $1,
       offer_expires_at = now() + ($2 || ' seconds')::interval, version = version + 1
       WHERE id = $3`,
      [entry.customer_id, offerTtl, freedSeatId]
    );
    await client.query(
      `UPDATE waitlist_entries SET status = 'offered', offered_show_seat_id = $1 WHERE id = $2`,
      [freedSeatId, entry.id]
    );

    const customer = await client.query('SELECT email FROM users WHERE id = $1', [entry.customer_id]);
    const showInfo = await client.query(
      `SELECT s.id, e.title FROM shows s JOIN events e ON e.id = s.event_id WHERE s.id = $1`,
      [showId]
    );

    return {
      seatId: freedSeatId,
      customerEmail: customer.rows[0].email,
      showTitle: showInfo.rows[0].title,
      expiresAt: new Date(Date.now() + offerTtl * 1000),
      showId,
    };
  });

  if (!result) return;

  getIO()?.to(`show:${showId}`).emit('seat:update', [{ id: result.seatId, status: 'offered' }]);

  // Fire-and-forget: the DB offer is already committed and the TTL clock is
  // already running, so the caller (cancellation request, or the expiry cron
  // loop processing multiple seats) must not block on SMTP latency. A slow or
  // unreachable mail server would otherwise eat into the offer's own TTL, or
  // stall the cascade from reaching the next freed seat.
  const offerUrl = `${process.env.CLIENT_ORIGIN}/waitlist-offer/${result.seatId}`;
  sendWaitlistOffer({
    to: result.customerEmail,
    showTitle: result.showTitle,
    category,
    offerUrl,
    expiresAt: result.expiresAt,
  }).catch((err) => console.error('Waitlist offer email failed:', err.message));
}
