"""Staff accounts from the command line (technician / supporter / developer).

    python manage_staff.py list
    python manage_staff.py add technician ravi@example.com "Ravi" <password>
    python manage_staff.py password ravi@example.com <new password>
    python manage_staff.py disable ravi@example.com
    python manage_staff.py enable ravi@example.com

Uses the same database as the backend (DATABASE_URL in backend/.env).
"""
import sys

from sqlalchemy import select

from app.db import Base, SessionLocal, engine
from app.deps import revoke_sessions
from app.main import add_missing_columns
from app.models import User
from app.security import hash_secret

STAFF = ("technician", "supporter", "developer")


def main(argv: list[str]) -> int:
    Base.metadata.create_all(engine)
    add_missing_columns()
    if not argv or argv[0] not in ("list", "add", "password", "disable", "enable"):
        print(__doc__)
        return 1
    cmd = argv[0]
    with SessionLocal() as db:
        if cmd == "list":
            for u in db.scalars(select(User).where(User.role.in_(STAFF)).order_by(User.role, User.id)):
                print(f"{u.role:<11} {u.email:<35} {u.name or '-':<20} {'active' if u.is_active else 'DISABLED'}")
            return 0
        if cmd == "add":
            if len(argv) != 5 or argv[1] not in STAFF:
                print('Use: add technician|supporter|developer <email> "<name>" <password>')
                return 1
            role, email, name, pw = argv[1], argv[2].strip().lower(), argv[3], argv[4]
            if len(pw) < 6:
                print("Password must be at least 6 characters")
                return 1
            if db.scalars(select(User).where(User.email == email)).first():
                print("This email already has an account")
                return 1
            db.add(User(email=email, name=name, role=role, password_hash=hash_secret(pw)))
            db.commit()
            print(f"Created {role} {email}")
            return 0
        if len(argv) < 2:
            print(__doc__)
            return 1
        u = db.scalars(select(User).where(User.email == argv[1].strip().lower())).first()
        if u is None:
            print("No account with that email")
            return 1
        if cmd == "password":
            if len(argv) != 3 or len(argv[2]) < 6:
                print("Use: password <email> <new password, min 6>")
                return 1
            u.password_hash = hash_secret(argv[2])
            revoke_sessions(db, u.id)      # anyone logged in with the old password is logged out
        else:
            u.is_active = cmd == "enable"
            if cmd == "disable":
                revoke_sessions(db, u.id)
        db.commit()
        print("Done")
        return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
