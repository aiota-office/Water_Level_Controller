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

import AdminDashboard from "./pages/admin/AdminDashboard.jsx";
import AdminUsers from "./pages/admin/AdminUsers.jsx";
import AdminUserDetail from "./pages/admin/AdminUserDetail.jsx";
import AdminRoles from "./pages/admin/AdminRoles.jsx";
import AdminDevices from "./pages/admin/AdminDevices.jsx";
import AdminStock from "./pages/admin/AdminStock.jsx";
import AdminRequests from "./pages/admin/AdminRequests.jsx";
import AdminAlerts from "./pages/admin/AdminAlerts.jsx";
import AdminFirmware from "./pages/admin/AdminFirmware.jsx";
import AdminReports from "./pages/admin/AdminReports.jsx";
import AdminAudit from "./pages/admin/AdminAudit.jsx";
import AdminHealth from "./pages/admin/AdminHealth.jsx";
import AdminSettings from "./pages/admin/AdminSettings.jsx";
import AdminMore from "./pages/admin/AdminMore.jsx";
import ControlRoom from "./pages/admin/ControlRoom.jsx";
import DeviceScan from "./pages/DeviceScan.jsx";
import StickerSheet from "./pages/StickerSheet.jsx";
import PolicyPage from "./pages/PolicyPage.jsx";
import AdminEnquiries from "./pages/admin/AdminEnquiries.jsx";
import { ViewAsStart, ViewEnded } from "./pages/ViewAs.jsx";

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
      <Route path="/privacy" element={<PolicyPage kind="privacy" />} />
      <Route path="/terms" element={<PolicyPage kind="terms" />} />
      <Route path="/cookies" element={<PolicyPage kind="cookies" />} />
      <Route path="/:role/login" element={<LoginRoute />} />
      <Route path="/:role/forgot" element={<ForgotRoute />} />
      {/* Where the QR sticker on a device leads */}
      <Route path="/d/:deviceId" element={<DeviceScan />} />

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
        <Route path="stickers" element={<StickerSheet />} />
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
        <Route path="stickers" element={<StickerSheet />} />
        <Route path="record/:controller" element={<InstallRecord />} />
        <Route path="profile" element={<ProfilePage />} />
        <Route path="analytics" element={<DeveloperAnalytics />} />
      </Route>

      {/* Admin: runs the whole service. Map, a site and an installation record reuse the staff pages. */}
      <Route path="/admin" element={<Guard role="admin"><RoleLayout role="admin" /></Guard>}>
        <Route index element={<AdminDashboard />} />
        <Route path="users" element={<AdminUsers />} />
        <Route path="users/:userId" element={<AdminUserDetail />} />
        <Route path="roles" element={<AdminRoles />} />
        <Route path="devices" element={<AdminDevices />} />
        <Route path="map" element={<SitesMap />} />
        <Route path="site/:ownerId" element={<UserDetail />} />
        <Route path="record/:controller" element={<InstallRecord />} />
        <Route path="stock" element={<AdminStock />} />
        <Route path="stickers" element={<StickerSheet />} />
        <Route path="requests" element={<AdminRequests />} />
        <Route path="alerts" element={<AdminAlerts />} />
        <Route path="enquiries" element={<AdminEnquiries />} />
        <Route path="firmware" element={<AdminFirmware />} />
        <Route path="reports" element={<AdminReports />} />
        <Route path="audit" element={<AdminAudit />} />
        <Route path="health" element={<AdminHealth />} />
        <Route path="settings" element={<AdminSettings />} />
        <Route path="profile" element={<ProfilePage />} />
        <Route path="more" element={<AdminMore />} />
      </Route>

      {/* The control room: full screen, without the sidebar (for a TV in the office) */}
      <Route path="/admin/control-room" element={<Guard role="admin"><ControlRoom /></Guard>} />

      {/* An admin's read-only "view as" tab, and the page shown when that view is over */}
      <Route path="/view-as" element={<ViewAsStart />} />
      <Route path="/view-ended" element={<ViewEnded />} />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
