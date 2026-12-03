"""Disposable full-schema regression for the local Admin moderation candidates only."""
import importlib.util
from pathlib import Path

root = Path(r"D:\Desktop\UU-V1")
baseline_path = Path.home() / "Downloads" / "uu_admin_presence_complete_v1.py"
spec = importlib.util.spec_from_file_location("admin_presence_baseline", baseline_path)
if not spec or not spec.loader:
    raise RuntimeError("Missing reviewed Admin Presence baseline runner")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

files = {}
for path in (root / "supabase" / "migrations").glob("*.sql"):
    version = path.name.split("_", 1)[0]
    if version in module.VERSIONS:
        if version in files:
            raise RuntimeError(f"Duplicate registered migration: {version}")
        files[version] = (path.name, path.read_bytes())
if set(files) != set(module.VERSIONS):
    raise RuntimeError("The reviewed 202-migration baseline is incomplete")

for name in (
    "20261203011328_marketplace_presence.sql",
    "20261203020000_admin_listing_moderation.sql",
    "20261203030000_admin_shop_user_moderation.sql",
):
    if not (root / "supabase" / "migrations" / name).is_file():
        raise RuntimeError(f"Missing candidate migration: {name}")
module.MIGRATION = b"\n".join(
    (root / "supabase" / "migrations" / name).read_bytes()
    for name in (
        "20261203011328_marketplace_presence.sql",
        "20261203020000_admin_listing_moderation.sql",
        "20261203030000_admin_shop_user_moderation.sql",
    )
)
module.ASSERTIONS += b"\n" + (
    root / "tests" / "fixtures" / "admin-listing-moderation-assertions.sql"
).read_bytes()
module.local_replay(files, module.cli_args(), module.load_reviewed_history())
print("PASS Admin Shop/User moderation disposable full-schema regression")
