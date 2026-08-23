import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();

const seatSchema = z.object({
  row_label: z.string().min(1),
  seat_number: z.number().int().positive(),
  category: z.string().min(1),
});

const createVenueSchema = z.object({
  name: z.string().min(1),
  address: z.string().optional(),
  seats: z.array(seatSchema).min(1), // full layout provided up front
});

// Admin creates a venue + its seat layout template in one call
router.post('/', requireAuth, requireRole('admin'), async (req, res) => {
  const parsed = createVenueSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { name, address, seats } = parsed.data;

  const venue = await withTransaction(async (client) => {
    const v = await client.query(
      'INSERT INTO venues (name, address, created_by) VALUES ($1,$2,$3) RETURNING *',
      [name, address, req.user.id]
    );
    const venueId = v.rows[0].id;
    for (const s of seats) {
      await client.query(
        'INSERT INTO venue_seat_layout (venue_id, row_label, seat_number, category) VALUES ($1,$2,$3,$4)',
        [venueId, s.row_label, s.seat_number, s.category]
      );
    }
    return v.rows[0];
  });

  res.status(201).json(venue);
});

router.get('/', requireAuth, async (req, res) => {
  const result = await pool.query('SELECT * FROM venues ORDER BY created_at DESC');
  res.json(result.rows);
});

router.get('/:id/layout', requireAuth, async (req, res) => {
  const result = await pool.query(
    'SELECT row_label, seat_number, category FROM venue_seat_layout WHERE venue_id = $1 ORDER BY row_label, seat_number',
    [req.params.id]
  );
  res.json(result.rows);
});

export default router;
