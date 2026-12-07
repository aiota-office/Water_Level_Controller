"""Shared test setup.

All test files use one temporary database when they run together. The admin tests make many accounts, and the older
tests count accounts on a fresh database, so the admin tests run last.
"""

import os

os.environ.setdefault("ALLOW_INSECURE_DEFAULTS", "1")      # the tests use example secrets



def pytest_collection_modifyitems(items):
    # stable sort: the older tests first (they count accounts on a fresh database), then the admin and 0.7.0 feature tests
    items.sort(key=lambda item: any(name in item.nodeid for name in ("test_admin.py", "test_features.py")))
