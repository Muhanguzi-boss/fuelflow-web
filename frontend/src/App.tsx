import { Link, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { RequireAuth, RequireRole } from './components/Guards';
import Dashboard from './pages/Dashboard';
import Deliveries from './pages/Deliveries';
import FuelTypes from './pages/FuelTypes';
import Inventory from './pages/Inventory';
import Login from './pages/Login';
import NewSale from './pages/NewSale';
import Notifications from './pages/Notifications';
import Pumps from './pages/Pumps';
import Receipt from './pages/Receipt';
import Reports from './pages/Reports';
import SalesHistory from './pages/SalesHistory';
import ShiftDetail from './pages/ShiftDetail';
import Shifts from './pages/Shifts';
import Staff from './pages/Staff';
import Suppliers from './pages/Suppliers';

function NotFound() {
  return (
    <div className="py-20 text-center">
      <p className="text-lg font-semibold text-slate-800">Page not found</p>
      <Link to="/" className="mt-2 inline-block text-sm text-orange-700 hover:underline">
        Back to dashboard
      </Link>
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route element={<RequireAuth />}>
        <Route element={<Layout />}>
          <Route index element={<Dashboard />} />
          <Route path="sales" element={<SalesHistory />} />
          <Route path="sales/:id" element={<Receipt />} />
          <Route path="shifts" element={<Shifts />} />
          <Route path="shifts/:id" element={<ShiftDetail />} />
          <Route path="notifications" element={<Notifications />} />

          <Route element={<RequireRole roles={['ATTENDANT']} />}>
            <Route path="sales/new" element={<NewSale />} />
          </Route>
          <Route element={<RequireRole roles={['OWNER', 'MANAGER']} />}>
            <Route path="inventory" element={<Inventory />} />
            <Route path="deliveries" element={<Deliveries />} />
            <Route path="suppliers" element={<Suppliers />} />
            <Route path="fuel-types" element={<FuelTypes />} />
            <Route path="pumps" element={<Pumps />} />
            <Route path="reports" element={<Reports />} />
          </Route>
          <Route element={<RequireRole roles={['OWNER']} />}>
            <Route path="staff" element={<Staff />} />
          </Route>
          <Route path="*" element={<NotFound />} />
        </Route>
      </Route>
    </Routes>
  );
}
