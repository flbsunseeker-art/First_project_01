import tempfile
import unittest
from datetime import date, datetime
from pathlib import Path
from unittest.mock import patch

from apps.api.domain import ledger
from apps.api.adapters import market_data
from apps.api.repositories import storage
from apps.api.services import diagnosis, valuation, weekly


class WeeklyReviewTests(unittest.TestCase):
    def test_opportunity_count_and_history_exclude_current_or_later_reports(self):
        periods = [date(2026, 11, day) for day in (1, 8, 15, 22, 29)]
        source = diagnosis.Evidence(title="公告", url="https://example.com", published_on=date(2026, 10, 1))
        def candidate(n):
            return diagnosis.Opportunity(title=f"观察{n}", reasoning="新披露", risk="成本", check="下季", evidence=["a"])
        data = dict(summary="组合", strategy_summary="", outside_summary="", findings=[],
                    strategies=[], evidence={"a": source}, outside=[candidate(i) for i in range(3)])
        with self.assertRaises(ValueError):
            diagnosis.Analysis(**{**data, "outside": [candidate(i) for i in range(4)]})
        report = diagnosis.Analysis(**data)
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(storage, "DB_FILE", Path(tmp) / "test.db"),
            patch.object(diagnosis, "scan_week", return_value={
                "start": "2026-11-02", "end": "2026-11-06", "assets": []
            }),
        ):
            storage.ensure_database()
            for index, day in enumerate(periods):
                report.outside = [candidate(index), candidate(8), candidate(9)]
                diagnosis.publish(day, report)
            history = diagnosis.research_context(periods[3])["recent_opportunities"]
            self.assertEqual([entry["titles"][0] for entry in history], ["观察2", "观察1", "观察0"])
            report.outside = [candidate(1), candidate(1)]
            with self.assertRaisesRegex(ValueError, "重复"):
                diagnosis.publish(periods[4], report, keep_snapshot=True)

    def test_tracking_survives_a_gap_and_ends_explicitly_without_repeating_findings(self):
        first, second, third = date(2026, 11, 15), date(2026, 12, 6), date(2026, 12, 13)
        issue = diagnosis.TrackedIssue(
            id="cash", title="回款", original_view="回款有待验证", update="暂未披露",
            status="继续核实", next_check="下季现金流量表",
        )
        analysis = diagnosis.Analysis(
            summary="本周无新增重点", strategy_summary="", outside_summary="",
            findings=[], strategies=[], outside=[], evidence={}, tracking=[issue],
        )
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(storage, "DB_FILE", Path(tmp) / "ledger.db"),
            patch.object(diagnosis, "scan_week", return_value={
                "start": "2026-11-09", "end": "2026-11-13", "assets": []
            }) as scan,
        ):
            sid = ledger.create_security("A", "600003", "示例")
            ledger.record_trade(sid, "2026-11-20", "BUY", 10, 10)
            ledger.record_trade(sid, "2026-12-07", "BUY", 10, 12)
            diagnosis.publish(first, analysis)
            analysis.summary = "内容发生变化"
            with self.assertRaisesRegex(ValueError, "已归档"):
                diagnosis.publish(first, analysis)
            scan.return_value = {"start": "2026-11-30", "end": "2026-12-04", "assets": []}
            ctx = diagnosis.research_context(second)
            self.assertEqual(ctx["previous_review"]["tracking"][0]["id"], "cash")
            self.assertEqual([e["day"] for e in ctx["ledger_changes"]["events"]], ["2026-11-20"])
            analysis.tracking = []
            with self.assertRaisesRegex(ValueError, "缺少复核"):
                diagnosis.publish(second, analysis)
            analysis.tracking = [issue, issue]
            with self.assertRaisesRegex(ValueError, "ID 重复"):
                diagnosis.publish(second, analysis)
            analysis.tracking = [issue]
            issue.original_view = "重写原判断"
            with self.assertRaisesRegex(ValueError, "保留原判断"):
                diagnosis.publish(second, analysis)
            issue.original_view = "回款有待验证"
            issue.next_check = ""
            with self.assertRaisesRegex(ValueError, "验证条件"):
                diagnosis.publish(second, analysis)
            issue.status = "结束跟踪"
            issue.update = "本期已完成核对。"
            issue.evidence = ["missing"]
            with self.assertRaisesRegex(ValueError, "引用不存在"):
                diagnosis.publish(second, analysis)
            issue.evidence = []
            diagnosis.publish(second, analysis, check_only=True)
            self.assertEqual(len(diagnosis.read_report()["editions"]), 1)
            backups = Path(tmp) / "backups"
            self.assertEqual(list(backups.glob("ledger.research-*.db")), [])
            diagnosis.publish(second, analysis)
            self.assertEqual(len(list(backups.glob("ledger.research-*.db"))), 1)
            self.assertEqual(diagnosis.read_report()["report"]["analysis"]["tracking"][0]["status"], "结束跟踪")
            self.assertEqual(diagnosis.research_context(third)["previous_review"]["tracking"], [])

    def test_new_diagnosis_archive_starts_fresh_and_rejects_future_evidence(self):
        cutoff = date(2026, 11, 22)
        source = diagnosis.Evidence(
            title="测试公告", url="https://example.com/report", published_on=cutoff
        )
        analysis = diagnosis.Analysis(
            summary="组合观察", strategy_summary="维持", outside_summary="暂无",
            findings=[], strategies=[], outside=[], evidence={"filing": source},
        )
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(storage, "DB_FILE", Path(tmp) / "ledger.db"),
            patch.object(diagnosis, "scan_week", return_value={"assets": []}),
        ):
            with weekly.archive() as conn:
                conn.execute("INSERT INTO editions VALUES ('2026-11-13', 1, '{}', '2026-11-15')")
            self.assertIsNone(diagnosis.read_report()["report"])
            with self.assertRaisesRegex(ValueError, "披露日期"):
                diagnosis.publish(cutoff, analysis)
            analysis.evidence.clear()
            diagnosis.publish(cutoff, analysis)
            diagnosis.publish(cutoff, analysis)
            result = diagnosis.read_report()
            self.assertEqual([item["cutoff"] for item in result["editions"]], ["2026-11-22"])
            self.assertEqual(result["report"]["number"], 1)
            self.assertEqual(result["report"]["analysis"]["summary"], "组合观察")
            self.assertEqual(result["report"]["snapshot"]["stock_ranks"], {"gains": [], "losses": []})

    def test_editorial_revision_reuses_snapshot_and_validates_deferred_sources(self):
        cutoff = date(2026, 11, 22)
        analysis = diagnosis.Analysis(
            summary="初稿", strategy_summary="", outside_summary="",
            findings=[], strategies=[], outside=[], evidence={},
        )
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(storage, "DB_FILE", Path(tmp) / "ledger.db"),
            patch.object(diagnosis, "scan_week", return_value={"assets": [], "total_cny": "100.01"}) as scan,
        ):
            with self.assertRaisesRegex(ValueError, "找不到"):
                diagnosis.publish(cutoff, analysis, keep_snapshot=True)
            diagnosis.publish(cutoff, analysis)
            scan.side_effect = AssertionError("修订正文不应重算历史持仓")
            analysis.summary = "修订稿"
            analysis.deferred.append(diagnosis.DeferredCandidate(title="备选行业", reason="仍待验证", evidence=["filing"]))
            with self.assertRaisesRegex(ValueError, "引用不存在"):
                diagnosis.publish(cutoff, analysis, keep_snapshot=True)
            self.assertEqual(diagnosis.read_report()["report"]["analysis"]["summary"], "初稿")
            analysis.evidence["filing"] = diagnosis.Evidence(
                title="公告", url="https://example.com/filing", published_on=date(2026, 11, 20),
            )
            diagnosis.publish(cutoff, analysis, keep_snapshot=True)
            report = diagnosis.read_report()["report"]
            self.assertEqual(report["snapshot"]["total_cny"], "100.01")
            self.assertEqual(report["analysis"]["deferred"][0]["title"], "备选行业")
            scan.assert_called_once_with(cutoff)

    def test_diagnosis_rankings_use_only_stocks_and_order_by_signed_floating_pnl(self):
        amounts = {
            "A:GAIN": "30", "US:GAIN": "200", "HK:GAIN": "50", "A:FLAT": "0",
            "A:LOSS1": "-15", "US:LOSS2": "-12", "A:LOSS3": "-9", "HK:LOSS4": "-1",
            "A:LOSS5": "-200", "A:LOSS6": "-30", "FUND:GAIN": "500", "A:ETF": "-300",
        }
        assets = [{"key": key, "floating_pnl_cny": amount} for key, amount in amounts.items()]
        ranks = diagnosis._stock_ranks(assets, amounts.keys() - {"FUND:GAIN", "A:ETF"})
        self.assertEqual(ranks["gains"], ["US:GAIN", "HK:GAIN", "A:GAIN"])
        self.assertEqual(ranks["losses"], ["A:LOSS5", "A:LOSS6", "A:LOSS1", "US:LOSS2", "A:LOSS3"])

    def test_nav_pagination_reads_past_first_page(self):
        with patch.object(market_data.requests, "get") as fetch:
            fetch.return_value.json.side_effect = [
                {
                    "TotalCount": 2,
                    "Data": {"LSJZList": [{"FSRQ": "2026-11-13", "DWJZ": "1.23"}]},
                },
                {
                    "TotalCount": 2,
                    "Data": {"LSJZList": [{"FSRQ": "2026-11-12", "DWJZ": "1.22"}]},
                },
            ]
            rows = market_data._fund_nav_history(
                "018043", date(2026, 11, 12), date(2026, 11, 13)
            )
            self.assertEqual(len(rows), 2)
            self.assertEqual(fetch.call_args.kwargs["params"]["pageIndex"], 2)

    def test_profitable_growing_business_with_negative_cash_requires_review(self):
        stock = {"market": "A", "code": "000001", "industry": "家电制造", "price": "15"}
        filing = dict(
            period="2026-06-30",
            available="2026-08-18",
            label="2026年中报",
            sales="8",
            earnings="10",
            profit="100",
            bps="10",
            eps="2",
            cash_ps="-1",
        )
        weekly.assess(stock, [filing], "2026-09-18")
        self.assertEqual(stock["direction"], "优先复核回款")
        self.assertIn("1.50", stock["valuation"])
        self.assertIn("-0.50", stock["reason"])

    def test_saturday_scan_uses_only_confirmed_days_and_actual_cutoff(self):
        saturday = datetime.fromisoformat("2026-12-12T15:05:00+08:00")
        sunday = date(2026, 12, 13)
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(storage, "DB_FILE", Path(tmp) / "ledger.db"),
            patch.object(diagnosis, "datetime", wraps=datetime) as clock,
        ):
            clock.now.return_value = saturday
            sid = ledger.create_security("A", "600000", "示例")
            ledger.record_trade(sid, "2026-12-04", "BUY", 10, 100)
            for day, price in [("2026-12-04", "100"), ("2026-12-10", "104")]:
                with storage.get_connection() as conn:
                    conn.execute("INSERT INTO market_prices VALUES (?,?,?,'test','ok',?)", (sid, day, price, day))
                valuation._save_snapshot(valuation.value_portfolio(date.fromisoformat(day)))
            valuation._record_incomplete(date(2026, 12, 11), "净值未齐")
            scan = diagnosis.scan_week(sunday)
            self.assertTrue(scan["partial"])
            self.assertEqual(scan["end"], "2026-12-10")
            self.assertEqual(scan["weekly_pnl_cny"], 40)
            self.assertEqual(scan["assets"][0]["weekly_pnl_cny"], 40)
            self.assertEqual(scan["cutoff"], saturday.isoformat())
            with self.assertRaisesRegex(ValueError, "尚未完成跨市场收盘"):
                diagnosis.scan_week(date(2026, 12, 20))

    def test_historical_archive_flows_ranking_and_cutoff(self):
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(storage, "DB_FILE", Path(tmp) / "ledger.db"),
            patch.object(weekly, "evidence", return_value=[]),
        ):
            storage.ensure_database()
            stock = ledger.create_security("A", "600000", "股票", "银行")
            fund = ledger.create_security(
                "FUND", "000001", "基金", asset_type="MUTUAL_FUND"
            )
            ledger.record_trade(stock, "2026-09-11", "BUY", 10, 100)
            ledger.record_trade(fund, "2026-09-18", "BUY", 100, 1)
            for day, prices in [
                ("2026-09-11", [(stock, 100)]),
                ("2026-09-18", [(stock, 110), (fund, 1)]),
            ]:
                with storage.get_connection() as conn:
                    for sid, price in prices:
                        conn.execute(
                            "INSERT INTO market_prices VALUES (?,?,?,'test','ok',?)",
                            (sid, day, str(price), day),
                        )
                valuation._save_snapshot(
                    valuation.value_portfolio(date.fromisoformat(day))
                )
            week = date(2026, 9, 18)
            result = weekly.report(week)
            self.assertEqual(weekly.D(result["profit"]), 100)
            self.assertEqual(weekly.D(result["flow"]), 100)
            self.assertEqual([s["name"] for s in result["gain"]], ["股票"])
            self.assertFalse(result["loss"])
            self.assertEqual(result["gain"][0]["direction"], "等待证据")
            self.assertEqual(weekly.report(week)["revision"], 1)
            self.assertEqual(weekly.report(week, 1)["profit"], result["profit"])
            card = result["gain"][0]
            weekly.assess(
                card,
                [{"period": "2026-06-30", "available": "2026-09-19"}],
                "2026-09-18",
            )
            self.assertIsNone(card["report"])
