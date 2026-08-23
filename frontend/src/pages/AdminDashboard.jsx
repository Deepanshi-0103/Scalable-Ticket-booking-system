import { useState } from 'react';
import api from '../api';

// Simple grid-based layout builder: admin specifies rows, seats per row, and
// which rows belong to which category. Generates the seats[] payload that
// POST /venues expects.
export default function AdminDashboard() {
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [rows, setRows] = useState(5);
  const [seatsPerRow, setSeatsPerRow] = useState(10);
  const [premiumRows, setPremiumRows] = useState(2); // first N rows are Premium
  const [premiumPrice, setPremiumPrice] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  async function submit(e) {
    e.preventDefault();
    setError('');
    const seats = [];
    for (let r = 0; r < rows; r++) {
      const rowLabel = String.fromCharCode(65 + r); // A, B, C...
      const category = r < premiumRows ? 'Premium' : 'Standard';
      for (let n = 1; n <= seatsPerRow; n++) {
        seats.push({ row_label: rowLabel, seat_number: n, category });
      }
    }
    try {
      await api.post('/venues', { name, address, seats });
      setStatus(`Venue "${name}" created with ${seats.length} seats.`);
      setName(''); setAddress('');
    } catch (err) {
      setError(err.response?.data?.error?.formErrors?.join(', ') || 'Failed to create venue');
    }
  }

  return (
    <div className="container" style={{ maxWidth: 520 }}>
      <h2>Admin: create venue</h2>
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <input placeholder="Venue name" value={name} onChange={(e) => setName(e.target.value)} required />
        <input placeholder="Address" value={address} onChange={(e) => setAddress(e.target.value)} />
        <label>Rows: <input type="number" min={1} value={rows} onChange={(e) => setRows(Number(e.target.value))} /></label>
        <label>Seats per row: <input type="number" min={1} value={seatsPerRow} onChange={(e) => setSeatsPerRow(Number(e.target.value))} /></label>
        <label>Premium rows (from front): <input type="number" min={0} value={premiumRows} onChange={(e) => setPremiumRows(Number(e.target.value))} /></label>
        {error && <p style={{ color: '#dc8f8f' }}>{error}</p>}
        {status && <p style={{ color: '#8fdc8f' }}>{status}</p>}
        <button type="submit">Create venue ({rows * seatsPerRow} seats)</button>
      </form>
    </div>
  );
}
