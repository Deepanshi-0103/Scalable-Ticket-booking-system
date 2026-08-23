import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api';

export default function Events() {
  const [events, setEvents] = useState([]);
  const [q, setQ] = useState('');
  const [type, setType] = useState('');

  useEffect(() => {
    const params = {};
    if (q) params.q = q;
    if (type) params.type = type;
    api.get('/events', { params }).then(({ data }) => setEvents(data));
  }, [q, type]);

  return (
    <div className="container">
      <h2>Browse events</h2>
      <div style={{ display: 'flex', gap: 10, marginBottom: 16 }}>
        <input placeholder="Search title…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">All types</option>
          <option value="movie">Movie</option>
          <option value="concert">Concert</option>
        </select>
      </div>
      <div className="event-grid">
        {events.map((ev) => (
          <Link key={ev.id} to={`/events/${ev.id}`} className="card" style={{ textDecoration: 'none' }}>
            <h3 style={{ margin: '0 0 6px' }}>{ev.title}</h3>
            <p style={{ margin: 0, opacity: 0.7, textTransform: 'capitalize' }}>{ev.event_type}</p>
          </Link>
        ))}
        {events.length === 0 && <p>No events found.</p>}
      </div>
    </div>
  );
}
