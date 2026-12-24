import { Route, Routes } from 'react-router';
import { GuestOnly, RequireAuth } from './auth/guards';
import AppLayout from './components/AppLayout';
import AuthPage from './pages/AuthPage';
import DashboardPage from './pages/DashboardPage';
import PublicPage from './pages/PublicPage';
import StatusPage from './pages/StatusPage';
import WorkspacePage from './pages/WorkspacePage';
import WorkspaceSettingsPage from './pages/WorkspaceSettingsPage';
import WorkspacesPage from './pages/WorkspacesPage';

export default function App() {
  return (
    <Routes>
      <Route element={<GuestOnly />}>
        {/* The keys reset the form and its errors when switching between the two pages. */}
        <Route path="/login" element={<AuthPage key="login" mode="login" />} />
        <Route path="/register" element={<AuthPage key="register" mode="register" />} />
      </Route>
      <Route element={<RequireAuth />}>
        <Route element={<AppLayout />}>
          <Route path="/" element={<WorkspacesPage />} />
          <Route path="/workspaces/:id" element={<WorkspacePage />} />
          <Route path="/workspaces/:id/dashboard" element={<DashboardPage />} />
          <Route path="/workspaces/:id/settings" element={<WorkspaceSettingsPage />} />
        </Route>
      </Route>
      <Route path="/public/:token" element={<PublicPage />} />
      <Route path="/status" element={<StatusPage />} />
      <Route path="*" element={<p className="p-8">Page not found.</p>} />
    </Routes>
  );
}
