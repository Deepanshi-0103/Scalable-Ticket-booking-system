# System Design Write-Up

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
the same confirm/pay path as any other booking.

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
