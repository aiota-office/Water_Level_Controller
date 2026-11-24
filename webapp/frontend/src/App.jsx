import { Navigate, Route, Routes, useParams } from "react-router-dom";
import { useAuth } from "./auth.jsx";
import { ROLES } from "./roles.js";
import RoleLayout from "./components/RoleLayout.jsx";
import Landing from "./pages/Landing.jsx";
import RoleLogin from "./pages/RoleLogin.jsx";
import ForgotPassword from "./pages/ForgotPassword.jsx";

import OwnerHome from "./pages/owner/OwnerHome.jsx";
import SitesMap from "./pages/staff/SitesMap.jsx";
import InstallRecord from "./pages/staff/InstallRecord.jsx";
import OwnerSchedules from "./pages/owner/OwnerSchedules.jsx";
import OwnerRequests from "./pages/owner/OwnerRequests.jsx";
import OwnerAnalytics from "./pages/owner/OwnerAnalytics.jsx";

import StaffHome from "./pages/staff/StaffHome.jsx";
import SupporterQueue from "./pages/staff/SupporterQueue.jsx";
import UsersPage from "./pages/staff/UsersPage.jsx";
import UserDetail from "./pages/staff/UserDetail.jsx";
import InstallWizard from "./pages/staff/InstallWizard.jsx";
import StaffRequests from "./pages/staff/StaffRequests.jsx";
import StaffAnalytics from "./pages/staff/StaffAnalytics.jsx";

import ProgrammedDevices from "./pages/developer/ProgrammedDevices.jsx";
import FirmwareBuilder from "./pages/developer/FirmwareBuilder.jsx";
import FirmwareLibrary from "./pages/developer/FirmwareLibrary.jsx";
import ProfilePage from "./pages/ProfilePage.jsx";
import DeveloperAnalytics from "./pages/developer/DeveloperAnalytics.jsx";

// Only the logged-in user's own role area opens; any other role's pages send them home.
function Guard({ role, children }) {
  const { user, checking } = useAuth();
  if (checking) return <div className="center muted">Loading…</div>;
  if (!user) return <Navigate to={`/${role}/login`} replace />;
  if (user.role !== role) return <Navigate to={`/${user.role}`} replace />;
  return children;
}

function ForgotRoute() {
  const { role } = useParams();
  if (!ROLES[role]) return <Navigate to="/" replace />;
  return <ForgotPassword role={role} />;
}

function LoginRoute() {
  const { role } = useParams();
  if (!ROLES[role]) return <Navigate to="/" replace />;
  return <RoleLogin role={role} />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/:role/login" element={<LoginRoute />} />
      <Route path="/:role/forgot" element={<ForgotRoute />} />

      <Route path="/owner" element={<Guard role="owner"><RoleLayout role="owner" /></Guard>}>
        <Route index element={<OwnerHome />} />
        <Route path="schedules" element={<OwnerSchedules />} />
        <Route path="requests" element={<OwnerRequests />} />
        <Route path="analytics" element={<OwnerAnalytics />} />
        <Route path="profile" element={<ProfilePage />} />
      </Route>

      <Route path="/technician" element={<Guard role="technician"><RoleLayout role="technician" /></Guard>}>
        <Route index element={<StaffHome />} />
        <Route path="install" element={<InstallWizard />} />
        <Route path="users" element={<UsersPage />} />
        <Route path="users/:ownerId" element={<UserDetail />} />
        <Route path="map" element={<SitesMap />} />
        <Route path="record/:controller" element={<InstallRecord />} />
        <Route path="requests" element={<StaffRequests />} />
        <Route path="analytics" element={<StaffAnalytics />} />
        <Route path="profile" element={<ProfilePage />} />
      </Route>

      <Route path="/supporter" element={<Guard role="supporter"><RoleLayout role="supporter" /></Guard>}>
        <Route index element={<SupporterQueue />} />
        <Route path="users" element={<UsersPage />} />
        <Route path="users/:ownerId" element={<UserDetail />} />
        <Route path="map" element={<SitesMap />} />
        <Route path="record/:controller" element={<InstallRecord />} />
        <Route path="install" element={<InstallWizard />} />
        <Route path="analytics" element={<StaffAnalytics />} />
      </Route>

      <Route path="/developer" element={<Guard role="developer"><RoleLayout role="developer" /></Guard>}>
        <Route index element={<ProgrammedDevices />} />
        <Route path="firmware" element={<FirmwareBuilder />} />
        <Route path="library" element={<FirmwareLibrary />} />
        <Route path="record/:controller" element={<InstallRecord />} />
        <Route path="profile" element={<ProfilePage />} />
        <Route path="analytics" element={<DeveloperAnalytics />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
