"""Shared test setup.

All test files use one temporary database when they run together. The admin tests make many accounts, and the older
tests count accounts on a fresh database, so the admin tests run last.
"""


def pytest_collection_modifyitems(items):
    items.sort(key=lambda item: "test_admin.py" in item.nodeid)    # stable sort: everything else keeps its order
