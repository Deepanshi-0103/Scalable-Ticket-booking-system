import { useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import api from '../api';

// Renders a live seat grid for one show. Subscribes to the show's Socket.IO
// room so holds/releases/bookings made by *other* customers reflect instantly
// without a page refresh — this is what "real-time seat status" means in practice.
export default function SeatMap({ showId, selected, onToggleSeat, maxSelectable = 8 }) {
  const [seats, setSeats] = useState([]);
  const [loading, setLoading] = useState(true);
  const socketRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api.get(`/seats/show/${showId}`).then(({ data }) => {
      if (!cancelled) setSeats(data);
      setLoading(false);
    });

    const socket = io(import.meta.env.VITE_SOCKET_URL);
    socketRef.current = socket;
    socket.emit('join-show', showId);
    socket.on('seat:update', (updates) => {
      setSeats((prev) => {
        const byId = Object.fromEntries(updates.map((u) => [u.id, u.status]));
        return prev.map((s) => (byId[s.id] ? { ...s, status: byId[s.id] } : s));
      });
    });

    return () => {
      cancelled = true;
      socket.emit('leave-show', showId);
      socket.disconnect();
    };
  }, [showId]);

  const rows = useMemo(() => {
    const grouped = {};
    for (const s of seats) (grouped[s.row_label] ||= []).push(s);
    return Object.entries(grouped).sort(([a], [b]) => a.localeCompare(b));
  }, [seats]);

  if (loading) return <p>Loading seat map…</p>;

  return (
    <div>
      <div className="legend">
        <span><i style={{ background: '#2d3a2d' }} />Available</span>
        <span><i style={{ background: '#4f7cff' }} />Selected</span>
        <span><i style={{ background: '#3a3320' }} />Held</span>
        <span><i style={{ background: '#20343a' }} />Offered</span>
        <span><i style={{ background: '#3a2020' }} />Booked</span>
      </div>
      <div className="seat-map">
        {rows.map(([rowLabel, rowSeats]) => (
          <div className="seat-row" key={rowLabel}>
            <span className="label">{rowLabel}</span>
            {rowSeats
              .sort((a, b) => a.seat_number - b.seat_number)
              .map((seat) => {
                const isSelected = selected.includes(seat.id);
                const clickable = seat.status === 'available' || isSelected;
                return (
                  <button
                    key={seat.id}
                    className={`seat ${isSelected ? 'selected' : seat.status}`}
                    disabled={!clickable || (!isSelected && selected.length >= maxSelectable)}
                    title={`${rowLabel}${seat.seat_number} · ${seat.category} · ${seat.status}`}
                    onClick={() => onToggleSeat(seat)}
                  >
                    {seat.seat_number}
                  </button>
                );
              })}
          </div>
        ))}
      </div>
    </div>
  );
}
