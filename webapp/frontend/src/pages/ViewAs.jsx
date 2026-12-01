// The tab an admin opens with "View as": it carries a read-only token in its own session storage and shows that
// user's pages. /view-ended says the view is over (it timed out, or was closed).
import { Link, Navigate } from "react-router-dom";
import { isViewMode } from "../api.js";
import { useAuth } from "../auth.jsx";
import Brand from "../components/Brand.jsx";

export function ViewAsStart() {
  const { user, checking } = useAuth();
  if (!isViewMode()) return <ViewEnded text="This tab has no view to show. Open it from Admin → People → a person → View as." />;
  if (checking) return <div className="center muted">Opening their pages…</div>;
  if (!user) return <ViewEnded />;
  return <Navigate to={`/${user.role}`} replace />;
}

export function ViewEnded({ text = "The read-only view has ended. You can close this tab." }) {
  return (
    <div className="center">
      <div className="card view-ended">
        <Brand />
        <h1>View closed</h1>
        <p className="muted">{text}</p>
        <Link to="/admin">Go to the admin pages</Link>
      </div>
    </div>
  );
}
