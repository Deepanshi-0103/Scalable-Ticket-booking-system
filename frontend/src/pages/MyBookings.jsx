import { useEffect, useState } from 'react';
import api from '../api';

export default function MyBookings() {
  const [bookings, setBookings] = useState([]);
  const [waitlist, setWaitlist] = useState([]);

  function refresh() {
    api.get('/bookings/my').then(({ data }) => setBookings(data));
    api.get('/waitlist/my').then(({ data }) => setWaitlist(data));
  }
  useEffect(refresh, []);

  async function cancel(id) {
    if (!confirm('Cancel this booking?')) return;
    await api.post(`/bookings/${id}/cancel`);
    refresh();
  }

  return (
    <div className="container">
      <h2>My bookings</h2>
      {bookings.map((b) => (
        <div className="card" key={b.id}>
          <strong>{b.event_title}</strong> — {new Date(b.show_datetime).toLocaleString()}
          <p style={{ opacity: 0.8, margin: '6px 0' }}>Ref: {b.booking_ref} · Status: {b.status} · ₹{b.total_amount}</p>
          <p style={{ margin: '6px 0' }}>{b.seats.map((s) => `${s.row}${s.number} (${s.category})`).join(', ')}</p>
          {b.status === 'confirmed' && <button className="secondary" onClick={() => cancel(b.id)}>Cancel</button>}
        </div>
      ))}
      {bookings.length === 0 && <p>No bookings yet.</p>}

      <h2 style={{ marginTop: 32 }}>My waitlist entries</h2>
      {waitlist.map((w) => (
        <div className="card" key={w.id}>
          <strong>{w.event_title}</strong> — {w.category} · Status: {w.status}
        </div>
      ))}
      {waitlist.length === 0 && <p>No waitlist entries.</p>}
    </div>
  );
}
