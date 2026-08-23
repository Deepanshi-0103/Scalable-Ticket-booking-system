import cron from 'node-cron';
import { pool } from '../db.js';
import { getIO } from '../sockets/io.js';
import { offerNextWaitlistSeat } from './waitlistLogic.js';

// Runs every 15 seconds. When a waitlist offer's time-limited window expires
// unclaimed, the seat goes back to available AND is immediately re-offered
// to the next person in that category's queue — this is the "cascade" that
// keeps working through the waitlist until someone accepts or the queue empties.
export function startExpireOffersJob() {
  cron.schedule('*/15 * * * * *', async () => {
    try {
      const expired = await pool.query(
        `UPDATE show_seats
         SET status = 'available', offered_to = NULL, offer_expires_at = NULL, version = version + 1
         WHERE status = 'offered' AND offer_expires_at < now()
         RETURNING id, show_id, category`
      );
      if (expired.rowCount === 0) return;

      await pool.query(
        `UPDATE waitlist_entries SET status = 'expired'
         WHERE status = 'offered' AND offered_show_seat_id = ANY($1::uuid[])`,
        [expired.rows.map((r) => r.id)]
      );

      for (const seat of expired.rows) {
        getIO()?.to(`show:${seat.show_id}`).emit('seat:update', [{ id: seat.id, status: 'available' }]);
        await offerNextWaitlistSeat(seat.show_id, seat.category, seat.id).catch((err) =>
          console.error('Cascade offer failed:', err.message)
        );
      }
    } catch (err) {
      console.error('expireOffers job failed:', err.message);
    }
  });
}
