# Ticket Booking System

Full-stack ticket booking platform for movies and concerts: visual seat maps,
TTL-based seat holds, concurrency-safe booking, an auto-assigning waitlist,
and QR-code email tickets.

**Stack:** Node.js + Express + PostgreSQL (backend), React + Vite (frontend),
Socket.IO (real-time seat updates), node-cron (TTL sweeps), Nodemailer + `qrcode`.

---

## 1. Setup guide

### Prerequisites
- Node.js 18+
- PostgreSQL 14+ (local install, or a free hosted instance — Render/Railway/Supabase all work)

### Backend

```bash
cd backend
cp .env.example .env        # fill in DATABASE_URL, JWT_SECRET, SMTP_* (see below)
npm install
psql "$DATABASE_URL" -f sql/schema.sql   # creates all tables/enums
npm run dev                  # http://localhost:4000
```

**SMTP setup (any free-tier option works):**
- Easiest: a Gmail account with a generated [App Password](https://myaccount.google.com/apppasswords)
  (not your normal password — Gmail blocks plain password SMTP auth).
- Alternative: Mailtrap, Brevo (Sendinblue), or SendGrid free tier — just swap
  `SMTP_HOST`/`SMTP_PORT`/`SMTP_USER`/`SMTP_PASS` in `.env`.

### Frontend

```bash
cd frontend
cp .env.example .env        # point VITE_API_URL / VITE_SOCKET_URL at your backend
npm install
npm run dev                  # http://localhost:5173
```

### First-time data setup
1. Register a user with role `admin` is not exposed via the UI (registration only
   allows `customer`/`organiser` by design — admins are provisioned directly in
   the DB for security). After registering any user, promote them manually:
   ```sql
   UPDATE users SET role = 'admin' WHERE email = 'you@example.com';
   ```
2. Log in as that admin → **Admin** tab → create a venue (specify rows, seats/row, premium rows).
3. Register/log in as an **organiser** → create an event → schedule a show against
   that venue with pricing.
4. Register as a **customer** → browse events → book seats.

---

## 1.5 Verified against a real database

Every core mechanism below was live-tested against a real PostgreSQL instance
(not just reasoned through) before this was packaged:

- **Concurrency protection** — two simultaneous hold requests fired at the
  same seat: one succeeded (200), the other cleanly failed (409) instead of
  double-booking.
- **Hold TTL auto-release** — a seat held with a short TTL was confirmed to
  flip back to `available` on its own once the cron sweep ran.
- **Booking confirmation** — hold → confirm produced a real booking row with
  correct per-category pricing.
- **Waitlist FIFO + auto-assignment** — sold out a category, queued two
  customers in order, cancelled the booking, and confirmed the *first* queued
  customer got the *first* freed seat and the second got the next one, with
  the leftover seat correctly left `available` once the queue was exhausted.
- **Offer accept → booking** — accepting a waitlist offer correctly converted
  it into a normal held seat, which was then confirmed into a booking.

This testing caught and fixed one real bug: the waitlist offer email was
originally `await`ed synchronously inside the offer-creation function, so a
slow or unreachable mail server could stall the cancellation request and eat
into the offer's own TTL window before the customer even got a response.
It's now fire-and-forget (matching the pattern already used for booking
confirmation emails), and a cancellation response now returns in
milliseconds regardless of SMTP latency.

---

## 2. Deployment

- **Backend + Postgres:** Render or Railway both offer a free Postgres instance
  and a free web service — point the web service's start command at `npm start`
  and set the same env vars as `.env.example`.
- **Frontend:** Vercel — set `VITE_API_URL`/`VITE_SOCKET_URL` to your deployed
  backend's public URL as build-time env vars.
- Remember to set `CLIENT_ORIGIN` on the backend to your deployed frontend URL
  (CORS + Socket.IO both check it).

---

## 3. API documentation

Base URL: `/api`. Auth: `Authorization: Bearer <token>` header, obtained from
`/auth/login` or `/auth/register`.

| Method | Path | Role | Description |
|---|---|---|---|
| POST | `/auth/register` | — | Register (role: customer or organiser) |
| POST | `/auth/login` | — | Log in, returns JWT |
| POST | `/venues` | admin | Create venue + seat layout in one call |
| GET | `/venues` | any auth | List venues |
| GET | `/venues/:id/layout` | any auth | Venue's seat template |
| POST | `/events` | organiser | Create an event |
| GET | `/events` | public | Browse/filter events (`?type=`, `?q=`) |
| POST | `/events/shows` | organiser | Schedule a show (copies venue layout → show_seats) |
| GET | `/events/:eventId/shows` | public | List showtimes for an event |
| GET | `/seats/show/:showId` | public | Live seat map (status resolved with expiry in mind) |
| POST | `/seats/show/:showId/hold` | customer | Hold 1–10 seats (concurrency-safe) |
| POST | `/seats/show/:showId/release` | customer | Explicitly release a held seat |
| POST | `/bookings/show/:showId/confirm` | customer | Confirm booking on held seats → QR email |
| GET | `/bookings/my` | customer | Booking history |
| POST | `/bookings/:id/cancel` | customer | Cancel a booking → frees seats → triggers waitlist offer |
| POST | `/waitlist/join` | customer | Join waitlist for a sold-out category |
| GET | `/waitlist/my` | customer | Waitlist entries |
| POST | `/waitlist/offer/:seatId/accept` | customer | Accept a time-limited waitlist offer → converts to a hold |
| GET | `/organiser/events/:eventId/summary` | organiser | Per-show bookings/revenue/occupancy |

**Real-time:** connect to the Socket.IO server at the backend's root URL, then
`socket.emit('join-show', showId)` to receive `seat:update` events —
`[{ id, status }, ...]` — whenever seats in that show change state.

---

## 4. Database schema

See [`backend/sql/schema.sql`](backend/sql/schema.sql) for the full DDL. Summary:

- `users` — role-based (`customer` / `organiser` / `admin`)
- `venues` + `venue_seat_layout` — admin-managed physical layout **template**
- `events` + `shows` — organiser content; a show has its own `hold_ttl_seconds`
  and `offer_ttl_seconds`, configurable per show
- `show_pricing` — per-show, per-category price
- `show_seats` — **the core table**: one row per physical seat *per show*
  (not per venue), because availability is a property of a specific showtime,
  not the venue itself. Carries `status`, `held_by`/`held_until`,
  `offered_to`/`offer_expires_at`, and a `version` counter bumped on every change.
- `bookings` + `booking_seats` — confirmed bookings and their seats
- `waitlist_entries` — FIFO queue per `(show_id, category)`, ordered by `created_at`

---

## 5. Seat hold & waitlist logic (implementation notes)

See `SYSTEM_DESIGN.md` for the full write-up. Short version:

- **Hold:** `POST /seats/hold` locks the target seat rows with
  `SELECT ... FOR UPDATE` inside a transaction, checks each is truly free
  (available, or held/offered but expired), then flips them to `held` with
  `held_until = now() + TTL`. The row lock is what prevents two simultaneous
  requests for the same seat from both succeeding.
- **Auto-release:** a `node-cron` job (`jobs/expireHolds.js`) sweeps every 10s
  for `held` rows past `held_until` and flips them back to `available`,
  broadcasting the change over Socket.IO. The seat-map GET endpoint also does
  a "lazy" expiry check on read, so the UI never shows a stale hold even in
  the few seconds between sweeps.
- **Waitlist auto-assignment:** cancelling a booking frees its seats and calls
  `offerNextWaitlistSeat()`, which locks the freed seat + the oldest waiting
  entry for that category, and flips the seat to `offered` with its own
  `offer_expires_at`, emailing the customer a time-limited accept link.
- **Offer expiry cascade:** `jobs/expireOffers.js` sweeps every 15s for expired
  `offered` seats, frees them, marks that waitlist entry `expired`, and
  immediately calls `offerNextWaitlistSeat()` again — so the seat cascades to
  the next person in line automatically until someone accepts or the queue empties.
