import { Routes, Route, Link, Navigate } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import Login from './pages/Login';
import Register from './pages/Register';
import Events from './pages/Events';
import EventDetail from './pages/EventDetail';
import ShowDetail from './pages/ShowDetail';
import MyBookings from './pages/MyBookings';
import WaitlistOffer from './pages/WaitlistOffer';
import OrganiserDashboard from './pages/OrganiserDashboard';
import AdminDashboard from './pages/AdminDashboard';

function Protected({ role, children }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  if (role && user.role !== role) return <Navigate to="/events" replace />;
  return children;
}

export default function App() {
  const { user, logout } = useAuth();
  return (
    <>
      <nav className="nav">
        <Link to="/events">Events</Link>
        {user?.role === 'customer' && <Link to="/my-bookings">My bookings</Link>}
        {user?.role === 'organiser' && <Link to="/organiser">Organiser</Link>}
        {user?.role === 'admin' && <Link to="/admin">Admin</Link>}
        <span className="spacer" />
        {user ? (
          <>
            <span style={{ opacity: 0.7 }}>{user.name} ({user.role})</span>
            <button className="secondary" onClick={logout}>Log out</button>
          </>
        ) : (
          <>
            <Link to="/login">Log in</Link>
            <Link to="/register">Register</Link>
          </>
        )}
      </nav>

      <Routes>
        <Route path="/" element={<Navigate to="/events" replace />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/events" element={<Events />} />
        <Route path="/events/:eventId" element={<EventDetail />} />
        <Route path="/shows/:showId" element={<ShowDetail />} />
        <Route path="/my-bookings" element={<Protected><MyBookings /></Protected>} />
        <Route path="/waitlist-offer/:seatId" element={<Protected><WaitlistOffer /></Protected>} />
        <Route path="/organiser" element={<Protected role="organiser"><OrganiserDashboard /></Protected>} />
        <Route path="/admin" element={<Protected role="admin"><AdminDashboard /></Protected>} />
      </Routes>
    </>
  );
}
