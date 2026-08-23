import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import api from '../api';

export default function WaitlistOffer() {
  const { seatId } = useParams();
  const nav = useNavigate();
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  async function accept() {
    setError('');
    try {
      const { data } = await api.post(`/waitlist/offer/${seatId}/accept`);
      setStatus('Seat held for you — redirecting to checkout…');
      setTimeout(() => nav(`/shows/${data.seat.show_id}`), 1500);
    } catch (err) {
      setError(err.response?.data?.error || 'This offer has expired or is no longer valid.');
    }
  }

  return (
    <div className="container" style={{ maxWidth: 480 }}>
      <h2>Your waitlist seat is ready</h2>
      <p>A seat from your waitlist is being held for you for a limited time. Accept it to proceed to checkout.</p>
      {status && <p style={{ color: '#8fdc8f' }}>{status}</p>}
      {error && <p style={{ color: '#dc8f8f' }}>{error}</p>}
      {!status && <button onClick={accept}>Accept & hold seat</button>}
    </div>
  );
}
