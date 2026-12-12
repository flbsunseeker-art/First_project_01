"""Deduplicated refresh of current quotes and closing snapshots."""

from datetime import date, datetime
import logging
from threading import Lock, Thread
from time import monotonic

from apps.api.core.config import settings
from apps.api.domain import ledger
from apps.api.repositories import storage
from apps.api.services import funds, valuation
from apps.api.services.overview import valuation_overview


logger = logging.getLogger(__name__)
_lock = Lock()
_state = {"status": "idle", "phase": None, "finished_at": None, "warnings": []}
_last_finished = float("-inf")
REOPEN_REFRESH_INTERVAL = 300


def status() -> dict:
    with _lock:
        state = _state.copy()
    current = valuation.latest_current_valuation()
    state["overview"] = valuation_overview(current) if current and not current["missing"] else None
    with storage.get_connection() as conn:
        state["complete_through"] = conn.execute(
            "SELECT MAX(snapshot_date) FROM daily_portfolio_snapshots WHERE status='ok' AND is_final=1"
        ).fetchone()[0]
    return state


def start(*, if_stale: bool = False) -> dict:
    storage.ensure_database()
    with _lock:
        recently_finished = if_stale and monotonic() - _last_finished < REOPEN_REFRESH_INTERVAL
        if _state["status"] != "running" and not recently_finished:
            _state.update(status="running", phase="quotes", warnings=[], finished_at=None)
            Thread(target=_run, name="stockpilot-market-refresh", daemon=True).start()
    return status()


def _finish(result: str, warnings: list[str]) -> None:
    global _last_finished
    with _lock:
        _last_finished = monotonic()
        _state.update(
            status=result, phase=None, warnings=warnings,
            finished_at=datetime.now().isoformat(timespec="seconds"),
        )


def _run() -> None:
    if settings.offline_mode:
        _finish("offline", [])
        return
    warnings: list[str] = []
    try:
        from apps.api.adapters import market_data

        positions = ledger.calculate_positions(date.today())
        ids = {key for key, position in positions.items() if position.shares > 0}
        ids.update(plan["security_id"] for plan in funds.list_plans(active_only=True))
        nav_errors = market_data.refresh_fund_navs(
            [item for item in ledger.list_securities() if item["id"] in ids],
            force=True, primary_only=True,
        )
        if nav_errors:
            logger.warning("Fund NAV refresh issues: %s", "; ".join(nav_errors))
            warnings.append(f"{len(nav_errors)} 只基金未能核对最新净值")
        installment_sync = funds.sync_recurring_investments(refresh_navs=False)
        with _lock:
            _state.update(phase="history", warnings=warnings.copy())
        result = valuation.auto_backfill(force=True, rebuild_since=installment_sync["earliest_date"])
        if result["status"] != "ok":
            warnings.extend(result["errors"] or ["收盘快照暂未补齐"])
        current = valuation.current_valuation(refresh_funds=False, force_refresh=True)
        warnings.extend(current["warnings"])
        if current["missing"]:
            warnings.append(f"缺少估值所需数据：{'、'.join(current['missing'])}")
    except Exception:
        logger.exception("Portfolio refresh failed")
        _finish("failed", [*warnings, "本次刷新未完成"])
        return
    _finish("failed" if current["missing"] else "partial" if warnings else "ok", warnings)
