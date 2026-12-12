# System Design Write-Up

## Architecture

One React (Vite) app talks to one Express process. PostgreSQL is the source of truth for users, venues, events, shows, seats, bookings, and the waitlist. The same Node process also hosts Socket.IO and the two `node-cron` sweeps (hold expiry every 10 seconds, offer expiry every 15 seconds). There is no separate worker, cache, or message broker.

A booking request holds its database transaction only for the seat lock, the status change, and the booking row. QR generation and email run after commit. A slow or unreachable SMTP server cannot keep a `show_seats` row locked, and it cannot eat into a hold or offer TTL.

## Why a seat row exists per show

`venue_seat_layout` is a template: the admin's description of a hall (row, number, category). It has no availability. Scheduling a show copies that template into `show_seats`, one row per physical seat for that showtime, and copies category prices into `show_pricing`.

Availability is a property of a showtime, not of the hall. Two shows in Riverside Hall on the same night do not share seat rows, so a hold on the 7:00 PM screening cannot block the 8:30 PM one. Later edits to the venue template do not rewrite seats for shows that were already scheduled.

## Roles and sessions

Registration creates a `customer` or an `organiser`. An `admin` is a row update in `users`, not a value the register endpoint accepts. Login returns a JWT whose payload is `{ id, role, email }`. `requireAuth` verifies the signature and attaches that payload; `requireRole` checks the role inside the token.

The API does not re-read `users` on each request. Promoting someone to admin, or any other role change, takes effect the next time they log in and receive a new token. Seat ownership checks (`held_by`, `offered_to`, `customer_id`) use the id from that token.

## Seat hold & TTL mechanism

Each seat's availability is tracked per-show (not per-venue) in `show_seats`,
since a physical seat's status is meaningless outside the context of one
specific showtime. A seat has four states: `available`, `held`, `booked`,
`offered`. When a customer selects seats and requests a hold, the server opens
a transaction, sets `held_until = now() + hold_ttl_seconds` (a per-show
configurable value, default 10 minutes), and marks the row `held`. TTL
expiry is enforced two ways, deliberately redundant: (1) a `node-cron` job
runs every 10 seconds and bulk-updates any `held` row past its `held_until`
back to `available`, which is the authoritative release mechanism; (2) the
seat-map read endpoint additionally computes status *lazily* — if a row's
`held_until` has passed but the sweep hasn't run yet, the API reports it as
`available` in the response regardless of the stored value. This means the
UI is never more than the poll/socket interval behind reality, while the DB
itself is corrected within 10 seconds by the cron sweep. Both paths broadcast
a `seat:update` Socket.IO event so every connected client's seat map updates
without a refresh. Checkout abandonment (closing the tab, navigating away) is
handled by a best-effort `beforeunload`/component-unmount call to an explicit
`/release` endpoint, with the cron sweep as the guaranteed fallback if that
call never fires.

## Concurrency prevention

The central risk is two customers requesting the same seat within
milliseconds of each other. This is solved with row-level locking rather than
application-level mutexes, because the latter don't hold across multiple
server instances. The hold endpoint wraps seat selection in a single
transaction and issues `SELECT ... FOR UPDATE` on the target seat rows
(ordered by primary key to avoid deadlocks across multi-seat requests). This
takes an exclusive lock on those rows: if a second request arrives for an
overlapping seat while the first transaction is still open, Postgres blocks
the second request's `SELECT` until the first transaction commits or rolls
back. Once unblocked, the second request re-reads the now-committed status,
sees `held` (or `booked`), and fails with a 409 rather than silently
overwriting the first customer's hold. The same pattern — lock, verify, then
mutate — is reused for booking confirmation (re-verifying the hold is still
owned by the requester and unexpired before flipping to `booked`) and for
waitlist offer creation, so there is no code path where two writers can both
succeed against the same seat.

`show_seats.version` is bumped on every status change, but no statement compares it to a client-supplied value. It is an audit counter. Mutual exclusion is the `FOR UPDATE` lock, not optimistic concurrency.

## Waitlist auto-assignment flow

Each `(show_id, category)` pair has an implicit FIFO queue: `waitlist_entries`
rows for that pair, ordered by `created_at`. A customer can only join when the
category currently has zero seats in an effectively-available state, which
keeps the queue meaningful rather than a shortcut around normal booking. When
a booking is cancelled, its seats are freed and, for each freed seat, the
server calls `offerNextWaitlistSeat(showId, category, seatId)`. This function
locks the seat and the oldest `waiting` entry for that category inside one
transaction, then atomically moves the seat to `offered` (with its own
`offer_expires_at`, separate from the hold TTL) and the waitlist entry to
`offered`, and sends the customer an email with a link to
`/waitlist-offer/:seatId`. If they click through and the offer is still
valid, `POST /waitlist/offer/:seatId/accept` converts it directly into a
normal `held` seat under their ID with a fresh hold TTL, so they go through
the same confirm path as any other booking.

## Time-limited offer handling

Offers expire independently of holds via `offer_expires_at`. A second cron
job sweeps every 15 seconds for `offered` seats past that timestamp, frees
them back to `available`, marks the corresponding `waitlist_entries` row
`expired`, and — critically — immediately calls `offerNextWaitlistSeat()`
again for that same seat and category. This creates a cascade: the seat is
offered to the next person in line, who gets their own fresh
`offer_expires_at` window, and so on until either someone accepts within the
window or the category's queue is exhausted and the seat simply sits
`available` for direct booking. Because both the cancellation path and the
cron sweep funnel through the same `offerNextWaitlistSeat` function, the
assignment logic has a single implementation rather than two divergent copies.

## Real-time fan-out, and more than one API process

The seat map is loaded with `GET /seats/show/:showId`. After that, the browser opens a Socket.IO connection and emits `join-show` with the show id. The server puts that socket in the room `show:{showId}`. Hold, release, confirm, cancel, and both expiry jobs emit `seat:update` to that room: a list of `{ id, status }`. Clients patch those seats in memory. They do not refetch the map for a change they were connected for.

Socket.IO rooms live in the memory of the process that accepted the connection. The expiry jobs and the route handlers emit only through the `io` instance in that same process. With a single API process, every connected browser for a show receives the event.

Running a second API process does not double-book a seat. Both sweeps are conditional updates:

- holds: `UPDATE … WHERE status = 'held' AND held_until < now()`
- offers: `UPDATE … WHERE status = 'offered' AND offer_expires_at < now()`

Postgres locks the row for the first updater. The second updater's `WHERE` no longer matches, so `RETURNING` is empty and that process does not re-offer the seat. `offerNextWaitlistSeat` then takes `FOR UPDATE` on the freed seat and will no-op if the seat is no longer `available`.

What does break is delivery. A hold committed on process A emits only to sockets connected to A. A browser connected to process B keeps showing the seat as available until it refetches. The lazy status in the GET endpoint corrects the next full load, but not the open map. Serving more than one API process requires a Socket.IO adapter (Redis or equivalent) so a room membership and an emit are shared. Postgres stays the only component allowed to change a seat's status. The adapter only carries the notification.

## Checkout, as it works today

Confirming a booking does not call a payment provider. `POST /bookings/show/:showId/confirm` re-locks the seats, checks that this customer still holds them and that `held_until` has not passed, inserts `bookings` and `booking_seats`, and sets the seats to `booked`. The response is the booking. There is no idempotency key and no webhook.

That is safe against two confirms racing for the same hold, because the second transaction sees `booked` (or an expired hold) and returns 409. It is not a payment design. A provider step would have to authorize the charge while the seats are still `held`, and only the payment webhook would be allowed to run this same lock-and-confirm transition. The hold TTL would have to outlast the payment round trip, and the webhook would have to tolerate being delivered twice without creating a second booking. None of that exists in this service. The 10-minute sweep is what releases a hold when the customer never confirms.
