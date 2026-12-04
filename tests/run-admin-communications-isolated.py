"""Disposable full-schema regression for Admin Customer Communications.

Reuses the reviewed Admin Presence baseline.  The candidates are applied only
to a random, unlinked local Supabase database; no hosted project is used.
"""
import importlib.util
from pathlib import Path

ROOT = Path(r"D:\Desktop\UU-V1")
BASELINE = Path.home() / "Downloads" / "uu_admin_presence_complete_v1.py"

spec = importlib.util.spec_from_file_location("admin_presence_baseline", BASELINE)
if not spec or not spec.loader:
    raise RuntimeError("Missing reviewed Admin Presence baseline runner")
baseline = importlib.util.module_from_spec(spec)
spec.loader.exec_module(baseline)

files = {}
for path in (ROOT / "supabase" / "migrations").glob("*.sql"):
    version = path.name.split("_", 1)[0]
    if version in baseline.VERSIONS:
        if version in files:
            raise RuntimeError(f"Duplicate registered migration: {version}")
        files[version] = (path.name, path.read_bytes())
if set(files) != set(baseline.VERSIONS):
    raise RuntimeError("The reviewed registered-migration baseline is incomplete")

candidates = (
    "20261203011328_marketplace_presence.sql",
    "20261203020000_admin_listing_moderation.sql",
    "20261203030000_admin_shop_user_moderation.sql",
    "20261203231820_admin_financial_read_console.sql",
    "20261204003752_admin_customer_communications.sql",
)
for name in candidates:
    if not (ROOT / "supabase" / "migrations" / name).is_file():
        raise RuntimeError(f"Missing candidate migration: {name}")

baseline.MIGRATION = b"\n".join(
    (ROOT / "supabase" / "migrations" / name).read_bytes() for name in candidates
)
baseline.ASSERTIONS += (
    b"\nset uu.admin_communications_isolated_test = 'yes';\n"
    + (ROOT / "tests" / "admin-customer-communications-db.sql").read_bytes()
)
baseline.local_replay(files, baseline.cli_args(), baseline.load_reviewed_history())
print("PASS Admin Customer Communications disposable full-schema regression")
