import { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import api from '../api';
import SeatMap from '../components/SeatMap';
import { useAuth } from '../context/AuthContext';

export default function ShowDetail() {
  const { showId } = useParams();
  const { user } = useAuth();
  const nav = useNavigate();
  const [selected, setSelected] = useState([]);
  const [selectedMeta, setSelectedMeta] = useState({}); // id -> {row,seat_number,category}
  const [holdExpiresAt, setHoldExpiresAt] = useState(null);
  const [secondsLeft, setSecondsLeft] = useState(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [waitlistCategory, setWaitlistCategory] = useState('');
  const abandonedRef = useRef(false);

  // Countdown display for the active hold
  useEffect(() => {
    if (!holdExpiresAt) return setSecondsLeft(null);
    const tick = () => {
      const diff = Math.max(0, Math.floor((new Date(holdExpiresAt) - Date.now()) / 1000));
      setSecondsLeft(diff);
      if (diff === 0) {
        setSelected([]);
        setHoldExpiresAt(null);
        setStatus('Your hold expired — seats were released.');
      }
    };
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [holdExpiresAt]);

  // Auto-release held seats if the customer navigates away without confirming
  // (checkout abandonment) — this is a best-effort client signal; the
  // server-side cron TTL sweep is the authoritative fallback either way.
  useEffect(() => {
    return () => {
      if (selected.length > 0 && !abandonedRef.current) {
        api.post(`/seats/show/${showId}/release`, { seat_ids: selected }).catch(() => {});
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function toggleSeat(seat) {
    if (!user) return setError('Please log in to select seats.');
    setSelected((prev) => {
      const already = prev.includes(seat.id);
      if (already) return prev.filter((id) => id !== seat.id);
      return [...prev, seat.id];
    });
    setSelectedMeta((prev) => ({ ...prev, [seat.id]: seat }));
  }

  async function placeHold() {
    setError('');
    try {
      const { data } = await api.post(`/seats/show/${showId}/hold`, { seat_ids: selected });
      setHoldExpiresAt(data.expires_at);
      setStatus('Seats held. Complete checkout before the timer runs out.');
    } catch (err) {
      setError(err.response?.data?.error || 'Could not hold seats — someone may have taken them.');
    }
  }

  async function confirmBooking() {
    setError('');
    try {
      abandonedRef.current = true;
      const { data } = await api.post(`/bookings/show/${showId}/confirm`, { seat_ids: selected });
      setStatus(`Booked! Reference ${data.booking_ref}. Check your email for the QR ticket.`);
      setSelected([]);
      setHoldExpiresAt(null);
    } catch (err) {
      setError(err.response?.data?.error || 'Booking failed — hold may have expired.');
      abandonedRef.current = false;
    }
  }

  async function joinWaitlist() {
    if (!waitlistCategory) return;
    try {
      await api.post('/waitlist/join', { show_id: showId, category: waitlistCategory });
      setStatus(`Added to the waitlist for ${waitlistCategory}. We'll email you if a seat opens up.`);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not join waitlist');
    }
  }

  return (
    <div className="container">
      <h2>Select your seats</h2>
      <SeatMap showId={showId} selected={selected} onToggleSeat={toggleSeat} />

      {secondsLeft !== null && (
        <p className="timer">Hold expires in {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')}</p>
      )}
      {error && <p style={{ color: '#dc8f8f' }}>{error}</p>}
      {status && <p style={{ color: '#8fdc8f' }}>{status}</p>}

      <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
        {!holdExpiresAt ? (
          <button disabled={selected.length === 0} onClick={placeHold}>Hold {selected.length} seat(s)</button>
        ) : (
          <button onClick={confirmBooking}>Confirm & pay</button>
        )}
      </div>

      <div className="card" style={{ marginTop: 24 }}>
        <h4 style={{ marginTop: 0 }}>Sold out category? Join the waitlist</h4>
        <div style={{ display: 'flex', gap: 10 }}>
          <input placeholder="Category (e.g. Premium)" value={waitlistCategory} onChange={(e) => setWaitlistCategory(e.target.value)} />
          <button className="secondary" onClick={joinWaitlist}>Join waitlist</button>
        </div>
      </div>
    </div>
  );
}
