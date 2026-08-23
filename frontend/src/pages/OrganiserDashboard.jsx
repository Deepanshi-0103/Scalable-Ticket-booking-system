import { useEffect, useState } from 'react';
import api from '../api';

export default function OrganiserDashboard() {
  const [events, setEvents] = useState([]);
  const [venues, setVenues] = useState([]);
  const [newEvent, setNewEvent] = useState({ title: '', description: '', event_type: 'movie' });
  const [showForm, setShowForm] = useState({ event_id: '', venue_id: '', show_datetime: '', pricing: [{ category: 'Standard', price: 200 }] });
  const [summaries, setSummaries] = useState({});
  const [error, setError] = useState('');

  function refresh() {
    api.get('/events').then(({ data }) => setEvents(data));
    api.get('/venues').then(({ data }) => setVenues(data));
  }
  useEffect(refresh, []);

  async function createEvent(e) {
    e.preventDefault();
    setError('');
    try {
      await api.post('/events', newEvent);
      setNewEvent({ title: '', description: '', event_type: 'movie' });
      refresh();
    } catch (err) {
      setError(err.response?.data?.error?.formErrors?.join(', ') || 'Failed to create event');
    }
  }

  async function createShow(e) {
    e.preventDefault();
    setError('');
    try {
      await api.post('/events/shows', showForm);
      alert('Show created');
    } catch (err) {
      setError(JSON.stringify(err.response?.data?.error) || 'Failed to create show');
    }
  }

  async function loadSummary(eventId) {
    const { data } = await api.get(`/organiser/events/${eventId}/summary`);
    setSummaries((prev) => ({ ...prev, [eventId]: data }));
  }

  return (
    <div className="container">
      <h2>Organiser dashboard</h2>
      {error && <p style={{ color: '#dc8f8f' }}>{error}</p>}

      <div className="card">
        <h4 style={{ marginTop: 0 }}>Create event</h4>
        <form onSubmit={createEvent} style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <input placeholder="Title" value={newEvent.title} onChange={(e) => setNewEvent({ ...newEvent, title: e.target.value })} required />
          <select value={newEvent.event_type} onChange={(e) => setNewEvent({ ...newEvent, event_type: e.target.value })}>
            <option value="movie">Movie</option>
            <option value="concert">Concert</option>
          </select>
          <input placeholder="Description" value={newEvent.description} onChange={(e) => setNewEvent({ ...newEvent, description: e.target.value })} />
          <button type="submit">Create</button>
        </form>
      </div>

      <div className="card">
        <h4 style={{ marginTop: 0 }}>Schedule a show</h4>
        <form onSubmit={createShow} style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <select value={showForm.event_id} onChange={(e) => setShowForm({ ...showForm, event_id: e.target.value })} required>
            <option value="">Select event…</option>
            {events.map((ev) => <option key={ev.id} value={ev.id}>{ev.title}</option>)}
          </select>
          <select value={showForm.venue_id} onChange={(e) => setShowForm({ ...showForm, venue_id: e.target.value })} required>
            <option value="">Select venue…</option>
            {venues.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
          <input type="datetime-local" value={showForm.show_datetime} onChange={(e) => setShowForm({ ...showForm, show_datetime: e.target.value })} required />
          <input
            placeholder="Standard price"
            type="number"
            value={showForm.pricing[0].price}
            onChange={(e) => setShowForm({ ...showForm, pricing: [{ category: 'Standard', price: Number(e.target.value) }] })}
          />
          <button type="submit">Schedule</button>
        </form>
      </div>

      <h3>Your events</h3>
      {events.map((ev) => (
        <div className="card" key={ev.id}>
          <strong>{ev.title}</strong>
          <button className="secondary" style={{ marginLeft: 10 }} onClick={() => loadSummary(ev.id)}>Load revenue summary</button>
          {summaries[ev.id]?.map((s) => (
            <p key={s.show_id} style={{ margin: '6px 0', opacity: 0.85 }}>
              {new Date(s.show_datetime).toLocaleString()} — {s.seats_sold}/{s.total_seats} seats sold, ₹{s.revenue} revenue, {s.bookings_count} bookings
            </p>
          ))}
        </div>
      ))}
    </div>
  );
}
