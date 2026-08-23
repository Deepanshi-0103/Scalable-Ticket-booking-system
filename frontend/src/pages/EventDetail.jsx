import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import api from '../api';

export default function EventDetail() {
  const { eventId } = useParams();
  const [shows, setShows] = useState([]);

  useEffect(() => {
    api.get(`/events/${eventId}/shows`).then(({ data }) => setShows(data));
  }, [eventId]);

  return (
    <div className="container">
      <h2>Showtimes</h2>
      {shows.map((s) => (
        <Link key={s.id} to={`/shows/${s.id}`} className="card" style={{ display: 'block', textDecoration: 'none' }}>
          <strong>{s.venue_name}</strong>
          <p style={{ margin: '4px 0 0', opacity: 0.8 }}>{new Date(s.show_datetime).toLocaleString()}</p>
        </Link>
      ))}
      {shows.length === 0 && <p>No showtimes scheduled yet.</p>}
    </div>
  );
}
