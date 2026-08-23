-- Ticket Booking System — PostgreSQL schema
-- Run this once against a fresh database: psql $DATABASE_URL -f sql/schema.sql

CREATE EXTENSION IF NOT EXISTS pgcrypto; -- for gen_random_uuid()

CREATE TYPE user_role AS ENUM ('customer', 'organiser', 'admin');
CREATE TYPE seat_status AS ENUM ('available', 'held', 'booked', 'offered');
CREATE TYPE booking_status AS ENUM ('confirmed', 'cancelled');
CREATE TYPE waitlist_status AS ENUM ('waiting', 'offered', 'expired', 'fulfilled');

CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role user_role NOT NULL DEFAULT 'customer',
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE venues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  address TEXT,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ DEFAULT now()
);

-- Template layout for a venue. Copied into show_seats whenever a show is created.
CREATE TABLE venue_seat_layout (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id UUID REFERENCES venues(id) ON DELETE CASCADE,
  row_label TEXT NOT NULL,
  seat_number INT NOT NULL,
  category TEXT NOT NULL,
  UNIQUE(venue_id, row_label, seat_number)
);

CREATE TABLE events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organiser_id UUID REFERENCES users(id),
  title TEXT NOT NULL,
  description TEXT,
  event_type TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE shows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID REFERENCES events(id) ON DELETE CASCADE,
  venue_id UUID REFERENCES venues(id),
  show_datetime TIMESTAMPTZ NOT NULL,
  hold_ttl_seconds INT NOT NULL DEFAULT 600,   -- configurable seat-hold TTL, default 10 min
  offer_ttl_seconds INT NOT NULL DEFAULT 900,  -- waitlist offer window, default 15 min
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE show_pricing (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  show_id UUID REFERENCES shows(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  price NUMERIC(10,2) NOT NULL,
  UNIQUE(show_id, category)
);

-- Core table: one row per physical seat per show.
CREATE TABLE show_seats (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  show_id UUID REFERENCES shows(id) ON DELETE CASCADE,
  row_label TEXT NOT NULL,
  seat_number INT NOT NULL,
  category TEXT NOT NULL,
  status seat_status NOT NULL DEFAULT 'available',
  held_by UUID REFERENCES users(id),
  held_until TIMESTAMPTZ,
  offered_to UUID REFERENCES users(id),
  offer_expires_at TIMESTAMPTZ,
  version INT NOT NULL DEFAULT 0, -- optimistic-lock counter, bumped on every status change
  UNIQUE(show_id, row_label, seat_number)
);
CREATE INDEX idx_show_seats_show ON show_seats(show_id);
CREATE INDEX idx_show_seats_held_until ON show_seats(held_until) WHERE status = 'held';
CREATE INDEX idx_show_seats_offer_expiry ON show_seats(offer_expires_at) WHERE status = 'offered';

CREATE TABLE bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_ref TEXT UNIQUE NOT NULL,
  customer_id UUID REFERENCES users(id),
  show_id UUID REFERENCES shows(id),
  status booking_status NOT NULL DEFAULT 'confirmed',
  total_amount NUMERIC(10,2),
  created_at TIMESTAMPTZ DEFAULT now(),
  cancelled_at TIMESTAMPTZ
);

CREATE TABLE booking_seats (
  booking_id UUID REFERENCES bookings(id) ON DELETE CASCADE,
  show_seat_id UUID REFERENCES show_seats(id),
  PRIMARY KEY (booking_id, show_seat_id)
);

CREATE TABLE waitlist_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID REFERENCES users(id),
  show_id UUID REFERENCES shows(id),
  category TEXT NOT NULL,
  status waitlist_status NOT NULL DEFAULT 'waiting',
  offered_show_seat_id UUID REFERENCES show_seats(id),
  created_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX idx_waitlist_queue ON waitlist_entries(show_id, category, status, created_at);
