import { Router } from 'express';
import { pool } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();

router.get('/events/:eventId/summary', requireAuth, requireRole('organiser'), async (req, res) => {
  const event = await pool.query('SELECT * FROM events WHERE id = $1 AND organiser_id = $2', [req.params.eventId, req.user.id]);
  if (event.rowCount === 0) return res.status(404).json({ error: 'Event not found or not yours' });

  const result = await pool.query(
    `SELECT s.id AS show_id, s.show_datetime,
            count(b.id) FILTER (WHERE b.status = 'confirmed') AS bookings_count,
            coalesce(sum(b.total_amount) FILTER (WHERE b.status = 'confirmed'), 0) AS revenue,
            count(ss.id) FILTER (WHERE ss.status = 'booked') AS seats_sold,
            count(ss.id) AS total_seats
     FROM shows s
     LEFT JOIN bookings b ON b.show_id = s.id
     LEFT JOIN show_seats ss ON ss.show_id = s.id
     WHERE s.event_id = $1
     GROUP BY s.id
     ORDER BY s.show_datetime`,
    [req.params.eventId]
  );
  res.json(result.rows);
});

export default router;
