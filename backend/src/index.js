import express from 'express';
import http from 'http';
import cors from 'cors';
import dotenv from 'dotenv';
import { Server } from 'socket.io';
dotenv.config();

import authRoutes from './routes/auth.js';
import venueRoutes from './routes/venues.js';
import eventRoutes from './routes/events.js';
import seatRoutes from './routes/seats.js';
import bookingRoutes from './routes/bookings.js';
import waitlistRoutes from './routes/waitlist.js';
import organiserRoutes from './routes/organiser.js';

import { setIO } from './sockets/io.js';
import { startExpireHoldsJob } from './jobs/expireHolds.js';
import { startExpireOffersJob } from './jobs/expireOffers.js';

const app = express();
app.use(cors({ origin: process.env.CLIENT_ORIGIN || '*' }));
app.use(express.json());

app.get('/health', (req, res) => res.json({ ok: true }));

app.use('/api/auth', authRoutes);
app.use('/api/venues', venueRoutes);
app.use('/api/events', eventRoutes);
app.use('/api/seats', seatRoutes);
app.use('/api/bookings', bookingRoutes);
app.use('/api/waitlist', waitlistRoutes);
app.use('/api/organiser', organiserRoutes);

// Centralized error handler — routes throw and let this catch/format
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: process.env.CLIENT_ORIGIN || '*' } });
setIO(io);

io.on('connection', (socket) => {
  // Frontend joins a room per show to receive only that show's seat updates
  socket.on('join-show', (showId) => socket.join(`show:${showId}`));
  socket.on('leave-show', (showId) => socket.leave(`show:${showId}`));
});

startExpireHoldsJob();
startExpireOffersJob();

const PORT = process.env.PORT || 4000;
server.listen(PORT, () => console.log(`Ticket booking API listening on :${PORT}`));
