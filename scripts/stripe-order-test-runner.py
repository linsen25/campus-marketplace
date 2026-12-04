#!/usr/bin/env python3
"""Safe, repeatable Stripe Order test runner.

AUDIT, MOCK, DB and REPORT are non-mutating.  E2E is deliberately separate:
it delegates to the browser runner only when the caller supplies both the
Run-ID and an explicit ``--execute`` acknowledgement.  The browser runner
uses the already-running local TEST launcher; it never starts a listener,
changes Stripe mode, or writes an order state directly.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
REPORT = Path(
    os.environ.get(
        "UU_STRIPE_TEST_REPORT",
        str(Path(os.environ.get("TEMP", ".")) / "uu-stripe-order-automation-report.json"),
    )
)

TESTS = {
    "MOCK": [
        "tests/order-payment-b21.cjs",
        "tests/order-payment-b22.cjs",
        "tests/order-refund-b23.cjs",
        "tests/stripe-webhook-handler.cjs",
    ],
    "DB": [
        "tests/order-payment-b21-db.cjs",
        "tests/order-payment-b22-db.cjs",
        "tests/order-refund-b23-db.cjs",
    ],
}

E2E_RUNNER = "tests/stripe-order-e2e.browser.cjs"
APP_ORIGIN = os.environ.get("UU_STRIPE_E2E_ORIGIN", "http://127.0.0.1:3000")
EXPECTED_RUN_ID = "UU-STRIPE-E2E-20261203-01"


def run(test: str) -> dict[str, object]:
    completed = subprocess.run(
        ["node", test], cwd=ROOT, text=True, capture_output=True, timeout=120
    )
    return {
        "test": test,
        "exitCode": completed.returncode,
        "stdout": completed.stdout[-4000:],
        "stderr": completed.stderr[-4000:],
    }


def audit() -> dict[str, object]:
    required = [
        "scripts/dev-v1-uu.cjs",
        "lib/server/stripe-order-payment.ts",
        "lib/server/stripe-webhook-handler.ts",
        "lib/server/stripe-order-reconciliation.ts",
        "lib/server/stripe-order-refund.ts",
        "pages/api/stripe/webhook.ts",
        "pages/api/stripe/worker.ts",
    ]
    missing = [item for item in required if not (ROOT / item).is_file()]
    return {
        "requiredFiles": required,
        "missing": missing,
        "status": "PASS" if not missing else "FAIL",
        "realE2E": "BLOCKED: explicit Run ID and separate authorization required",
        "financialSafety": "Refund, transfer, payout and Shop Billing are not invoked by this runner",
    }


def probe_running_test_app() -> dict[str, object]:
    """Read-only liveness check for the launcher the user already started."""
    try:
        # The Next dev stream may retain a GET response while compiling a
        # route.  A connection-closing HEAD checks the same listener without
        # depending on that response body lifecycle.
        request = urllib.request.Request(
            f"{APP_ORIGIN}/", method="HEAD", headers={"Connection": "close"}
        )
        with urllib.request.urlopen(request, timeout=10) as response:
            return {"status": "PASS", "httpStatus": response.status, "origin": APP_ORIGIN}
    except (urllib.error.URLError, TimeoutError, OSError) as error:
        return {"status": "BLOCKED", "origin": APP_ORIGIN, "reason": str(error)}


def run_e2e(run_id: str | None, execute: bool) -> tuple[dict[str, object], int]:
    if run_id != EXPECTED_RUN_ID:
        return (
            {
                "status": "BLOCKED",
                "reason": "E2E requires the exact authorized Run ID.",
                "runId": run_id,
            },
            2,
        )
    launcher = probe_running_test_app()
    if launcher["status"] != "PASS":
        return ({"status": "BLOCKED", "runId": run_id, "launcher": launcher}, 2)
    if not execute:
        return (
            {
                "status": "BLOCKED",
                "reason": "Pass --execute only after the existing TEST launcher safety gate is open.",
                "runId": run_id,
                "launcher": launcher,
            },
            2,
        )
    script = ROOT / E2E_RUNNER
    if not script.is_file():
        return ({"status": "FAIL", "reason": f"Missing {E2E_RUNNER}", "runId": run_id}, 1)
    command = ["node", str(script), "--run-id", run_id, "--origin", APP_ORIGIN]
    seller_cdp = os.environ.get("UU_STRIPE_SELLER_CDP")
    buyer_cdp = os.environ.get("UU_STRIPE_BUYER_CDP")
    if seller_cdp:
        command.extend(["--seller-cdp", seller_cdp])
    if buyer_cdp:
        command.extend(["--buyer-cdp", buyer_cdp])
    completed = subprocess.run(
        command,
        cwd=ROOT,
        text=True,
        capture_output=True,
        timeout=60 * 60,
    )
    status = "PASS" if completed.returncode == 0 else "BLOCKED" if completed.returncode == 2 else "FAIL"
    return (
        {
            "status": status,
            "runId": run_id,
            "launcher": launcher,
            "browserRunner": E2E_RUNNER,
            "exitCode": completed.returncode,
            "stdout": completed.stdout[-8000:],
            "stderr": completed.stderr[-8000:],
        },
        completed.returncode if completed.returncode in (0, 1, 2) else 1,
    )


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["AUDIT", "MOCK", "DB", "E2E", "REPORT"])
    parser.add_argument("--run-id")
    parser.add_argument("--execute", action="store_true")
    args = parser.parse_args()
    started = dt.datetime.now(dt.timezone.utc).isoformat()
    result: dict[str, object] = {"startedAt": started, "mode": args.mode}
    if args.mode == "AUDIT":
        result["audit"] = audit()
    elif args.mode in TESTS:
        result["tests"] = [run(test) for test in TESTS[args.mode]]
    elif args.mode == "E2E":
        result["e2e"], exit_code = run_e2e(args.run_id, args.execute)
    else:
        if REPORT.is_file():
            print(REPORT.read_text(encoding="utf-8"))
            return 0
        result["status"] = "BLOCKED"
        result["reason"] = "No prior runner report exists."
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    REPORT.write_text(json.dumps(result, indent=2), encoding="utf-8")
    result["reportPath"] = str(REPORT)
    print(json.dumps(result, indent=2))
    if args.mode == "E2E":
        return exit_code
    if args.mode == "AUDIT":
        return 0 if result["audit"]["status"] == "PASS" else 1
    tests = result.get("tests", [])
    return 1 if any(test["exitCode"] != 0 for test in tests) else 0


if __name__ == "__main__":
    raise SystemExit(main())
