// Admin on a phone: the bottom bar has room for four pages, so "More" lists all of them.
import { Fragment } from "react";
import { Link } from "react-router-dom";
import { PageHead } from "../../components/common.jsx";
import Icon from "../../components/Icon.jsx";
import { ROLES } from "../../roles.js";

export default function AdminMore() {
  const items = ROLES.admin.nav;
  return (
    <div className="stack admin-page">
      <PageHead title="All admin pages" />
      <section className="card more-list">
        {items.map((n, i) => (
          <Fragment key={n.to}>
            {n.group !== items[i - 1]?.group && <div className="side-group">{n.group}</div>}
            <Link to={`/admin/${n.to}`} className="more-item"><Icon name={n.icon} size={20} /><span>{n.label}</span><Icon name="next" size={16} /></Link>
          </Fragment>
        ))}
      </section>
    </div>
  );
}
