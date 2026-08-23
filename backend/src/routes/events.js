import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();

const createEventSchema = z.object({
  title: z.string().min(1),
  description: z.string().optional(),
  event_type: z.enum(['movie', 'concert']),
});

router.post('/', requireAuth, requireRole('organiser'), async (req, res) => {
  const parsed = createEventSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { title, description, event_type } = parsed.data;
  const result = await pool.query(
    'INSERT INTO events (organiser_id, title, description, event_type) VALUES ($1,$2,$3,$4) RETURNING *',
    [req.user.id, title, description, event_type]
  );
  res.status(201).json(result.rows[0]);
});

// Public browse/filter — no auth required so unregistered visitors can look around
router.get('/', async (req, res) => {
  const { type, q } = req.query;
  const clauses = [];
  const params = [];
  if (type) { params.push(type); clauses.push(`event_type = $${params.length}`); }
  if (q) { params.push(`%${q}%`); clauses.push(`title ILIKE $${params.length}`); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const result = await pool.query(`SELECT * FROM events ${where} ORDER BY created_at DESC`, params);
  res.json(result.rows);
});

const createShowSchema = z.object({
  event_id: z.string().uuid(),
  venue_id: z.string().uuid(),
  show_datetime: z.string(), // ISO string
  hold_ttl_seconds: z.number().int().positive().optional(),
  offer_ttl_seconds: z.number().int().positive().optional(),
  pricing: z.array(z.object({ category: z.string(), price: z.number().positive() })).min(1),
});

// Creating a show copies the venue's seat layout template into show_seats,
// so each show gets its own independent availability state.
router.post('/shows', requireAuth, requireRole('organiser'), async (req, res) => {
  const parsed = createShowSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { event_id, venue_id, show_datetime, hold_ttl_seconds, offer_ttl_seconds, pricing } = parsed.data;

  const event = await pool.query('SELECT * FROM events WHERE id = $1 AND organiser_id = $2', [event_id, req.user.id]);
  if (event.rowCount === 0) return res.status(404).json({ error: 'Event not found or not yours' });

  const show = await withTransaction(async (client) => {
    const s = await client.query(
      `INSERT INTO shows (event_id, venue_id, show_datetime, hold_ttl_seconds, offer_ttl_seconds)
       VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [event_id, venue_id, show_datetime,
       hold_ttl_seconds || process.env.DEFAULT_HOLD_TTL_SECONDS || 600,
       offer_ttl_seconds || process.env.DEFAULT_OFFER_TTL_SECONDS || 900]
    );
    const showId = s.rows[0].id;

    for (const p of pricing) {
      await client.query('INSERT INTO show_pricing (show_id, category, price) VALUES ($1,$2,$3)', [showId, p.category, p.price]);
    }

    const layout = await client.query(
      'SELECT row_label, seat_number, category FROM venue_seat_layout WHERE venue_id = $1',
      [venue_id]
    );
    for (const seat of layout.rows) {
      await client.query(
        'INSERT INTO show_seats (show_id, row_label, seat_number, category) VALUES ($1,$2,$3,$4)',
        [showId, seat.row_label, seat.seat_number, seat.category]
      );
    }
    return s.rows[0];
  });

  res.status(201).json(show);
});

router.get('/:eventId/shows', async (req, res) => {
  const result = await pool.query(
    `SELECT s.*, v.name AS venue_name FROM shows s
     JOIN venues v ON v.id = s.venue_id
     WHERE event_id = $1 ORDER BY show_datetime`,
    [req.params.eventId]
  );
  res.json(result.rows);
});

export default router;
