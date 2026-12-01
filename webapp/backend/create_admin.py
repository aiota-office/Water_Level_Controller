"""Make an Admin login: the account that runs the whole service (all four other logins, devices, requests, settings,
audit log). It is not offered on the home page; it logs in at /admin/login.

    python create_admin.py admin@yourcompany.com "Your Name"

You are asked for the password (it is not shown, and only its hash is stored). For a script, set NEW_ADMIN_PASSWORD
instead. Run it in this backend folder with the same .env (DATABASE_URL) as the server.
"""
import getpass
import os
import re
import sys

from sqlalchemy import select

from app.db import Base, SessionLocal, engine
from app.models import User
from app.security import hash_secret


def main() -> int:
    if len(sys.argv) < 2 or sys.argv[1] in ("-h", "--help"):
        print(__doc__)
        return 1
    email = sys.argv[1].strip().lower()
    name = sys.argv[2].strip() if len(sys.argv) > 2 else "Admin"
    if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email):
        print("That is not an email address.")
        return 1
    password = os.getenv("NEW_ADMIN_PASSWORD") or getpass.getpass("Password for the new admin (at least 8 characters): ")
    if len(password) < 8:
        print("The password must have at least 8 characters.")
        return 1
    Base.metadata.create_all(engine)
    with SessionLocal() as db:
        existing = db.scalars(select(User).where(User.email == email)).first()
        if existing is not None:
            print(f"{email} already has a {existing.role} account. Use another email, or change its role in the admin pages.")
            return 1
        db.add(User(email=email, password_hash=hash_secret(password), name=name, role="admin"))
        db.commit()
    print(f"Admin {email} created. Log in at /admin/login.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
