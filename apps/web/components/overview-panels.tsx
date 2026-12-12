"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { apiGet, apiSend } from "../lib/api";
import { formatMoney, formatPercent, pnlClass, toNumber } from "../lib/format";
import type { BenchmarkComparison, Contribution, MarketRefresh, Overview, PerformanceHistory, ReturnPeriod } from "../lib/types";
import { LoadError } from "./load-state";
import { SeriesChart } from "./series-chart";
import { Badge, Card } from "./ui";

const periods: { id: ReturnPeriod; label: string }[] = [
  { id: "today", label: "今天" },
  { id: "quarter", label: "本季度" },
  { id: "half_year", label: "近半年" },
  { id: "rolling_year", label: "近一年" },
  { id: "year", label: "今年" },
];

const indices = [
  { id: "csi300", label: "沪深 300", color: "#ffbf60" },
  { id: "csi500", label: "中证 500", color: "#ba9aff" },
] as const;
const mySeries = { label: "我的组合", color: "var(--accent-cyan)" };
const valueRanges = [
  { months: 1, label: "近一个月" },
  { months: 3, label: "近三个月" },
  { months: 6, label: "近半年" },
  { months: 12, label: "近一年" },
];

function monthsBefore(date: string, months: number) {
  const [year, month, day] = date.split("-").map(Number);
  const targetMonth = month - 1 - months;
  const lastDay = new Date(Date.UTC(year, targetMonth + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, targetMonth, Math.min(day, lastDay))).toISOString().slice(0, 10);
}

function ContributionPanel({ items, label, source, pnl, showYear, weekend }: {
  items?: Contribution[] | null; label: string; source?: string; pnl?: string | null; showYear?: () => void;
  weekend: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const rows = items ?? [];
  const gains = rows.filter((item) => Number(item.pnl) > 0);
  const losses = rows.filter((item) => Number(item.pnl) < 0);
  const flat = rows.filter((item) => Number(item.pnl) === 0);
  const maximum = Math.max(...rows.map((item) => Math.abs(Number(item.pnl))), 0);
  const canExpand = gains.length > 5 || losses.length > 5 || flat.length > 0;

  function column(title: string, group: Contribution[]) {
    return <section aria-label={title}>
      <h3>{title}<small>{group.length} 项</small></h3>
      {group.length === 0 ? <p className="muted-copy">这段时间没有{title}。</p> : <ol>
        {(expanded ? group : group.slice(0, 5)).map((item) => (
          <li key={item.id}>
            <div className="contribution-name"><span title={item.name}>{item.name}</span>
              <small>{item.market} · {item.code}</small></div>
            <div className={`contribution-track ${pnlClass(item.pnl)}`} aria-hidden="true">
              <i style={{ width: `${Math.abs(Number(item.pnl)) / maximum * 100}%` }} />
            </div>
            <strong className={pnlClass(item.pnl)}>{formatMoney(item.pnl, { signed: true })}</strong>
          </li>
        ))}
      </ol>}
    </section>;
  }

  return <Card className="contributions">
    <div className="section-heading">
      <h2>收益来源分析</h2>
      <span aria-live="polite">{label} · {source} · 人民币</span>
    </div>
    {!items ? <div className="contribution-empty">
      <span>{weekend ? "今天是周末，切换周期可查看已确认的收益来源。" :
        pnl == null ? `${label}暂无可核算的收益，待估值完整后显示。` :
        "明细缺少核算数据或与区间收益不符，暂不展示排名。"}</span>
      {showYear && <button type="button" className="button button-ghost" onClick={showYear}>查看今年收益</button>}
    </div> : <>
      <div id="contribution-details">
        <div className="contribution-grid">
          {column("正贡献", gains)}
          {column("负贡献", losses)}
        </div>
        {expanded && flat.length > 0 && <p className="flat-contributions">
          零贡献 · {flat.map((item) => `${item.name}（${item.market} · ${item.code}）`).join("、")}
        </p>}
      </div>
      <div className="contribution-footer">
        <span>{expanded ? "全部贡献" : "每组最多显示前 5 项"} · 含期内清仓，已剔除资金进出</span>
        {canExpand && <button className="button button-ghost" type="button" aria-expanded={expanded}
          aria-controls="contribution-details" onClick={() => setExpanded(!expanded)}>
          {expanded ? "收起明细" : `查看全部 ${rows.length} 项`}
        </button>}
      </div>
    </>}
  </Card>;
}

export function OverviewMetrics({
  snapshot, history,
}: { snapshot: Overview; history: PerformanceHistory | null }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [period, setPeriod] = useState<ReturnPeriod>("quarter");
  const [refresh, setRefresh] = useState<MarketRefresh | null>(null);
  const [statusUnavailable, setStatusUnavailable] = useState(false);
  const [starting, setStarting] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const loadedThrough = history?.days.filter((day) => day.status === "ok").at(-1)?.date;

  useEffect(() => {
    const abort = new AbortController();
    let timer: number | undefined;
    let wasRunning = attempt > 0;
    let pending = false;
    async function poll(checkIfStale = false) {
      if (pending) return;
      pending = true;
      window.clearTimeout(timer);
      try {
        const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(5_000)]);
        const path = "/api/v1/data/refresh";
        const data = checkIfStale
          ? await apiSend<MarketRefresh>("POST", path + "?if_stale=true", undefined, signal)
          : await apiGet<MarketRefresh>(path, signal);
        if (abort.signal.aborted) return;
        setStatusUnavailable(false);
        setRefresh(data);
        if (data.status === "running") {
          wasRunning = true;
          timer = window.setTimeout(() => void poll(), 1000);
        } else if (wasRunning || (data.complete_through && data.complete_through > (loadedThrough ?? ""))) {
          wasRunning = false;
          router.refresh();
        }
      } catch {
        if (abort.signal.aborted) return;
        setStatusUnavailable(true);
        if (wasRunning) timer = window.setTimeout(() => void poll(), 2000);
      } finally {
        pending = false;
      }
    }
    function onVisibility() {
      if (document.visibilityState === "visible") void poll(true);
    }
    void poll(attempt === 0);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      abort.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [attempt, loadedThrough, router]);

  async function retry() {
    setStarting(true);
    try {
      const data = await apiSend<MarketRefresh>("POST", "/api/v1/data/refresh");
      setStatusUnavailable(false);
      setRefresh(data);
      setAttempt((value) => value + 1);
    } catch {
      setStatusUnavailable(true);
    } finally {
      setStarting(false);
    }
  }

  const live = refresh?.overview;
  const overview = live ?? snapshot;
  const quoteRange = overview.quote_through &&
    (overview.quote_from && overview.quote_from !== overview.quote_through
      ? `${overview.quote_from} 至 ${overview.quote_through}` : overview.quote_through);
  const source = overview.snapshot_date
    ? `快照 · ${overview.snapshot_date}` : quoteRange ? `行情 · ${quoteRange}`
      : overview.updated_at ? `估值于 ${overview.updated_at}` : "暂无估值";
  const selected = history?.periods[period];
  const realtime = period === "today" && live?.today_pnl_cny != null;
  const label = periods.find((item) => item.id === period)!.label;
  const pnl = realtime ? live.today_pnl_cny : selected?.pnl;
  const rate = realtime ? live.today_pnl_pct : selected?.return_pct;
  const weekend = period === "today" && pnl == null && !!history &&
    [0, 6].includes(new Date(history.as_of).getUTCDay());
  const periodSource = realtime ? live.valuation_date : selected?.from_date && selected.through
    ? `${selected.partial ? "部分区间 · " : ""}${selected.from_date}${selected.through === selected.from_date ? "" : ` 至 ${selected.through}`}`
    : weekend ? "周末休市" : "暂无区间数据";
  const refreshing = starting || (!statusUnavailable && (!refresh || refresh.status === "running"));
  const through = refresh?.complete_through ?? loadedThrough;
  const warnings = refresh?.warnings ?? [];
  const waitingForNav = warnings.some((item) => item.includes("只基金的当日净值"));
  const state = refreshing ? "更新中" : statusUnavailable ? "状态未知" : refresh?.status === "offline" ? "离线"
    : refresh?.status === "failed" ? "更新失败" : waitingForNav ? "待补净值"
    : refresh?.status === "partial" ? "部分待更新" : through ? "已更新" : "查看详情";
  const message = refreshing
    ? (refresh?.phase === "history" ? "正在补齐收盘快照和每日收益…" : "正在核对最新行情及基金净值…")
    : statusUnavailable ? "暂时无法读取刷新状态。"
    : refresh?.status === "offline" ? "离线模式 · 使用本地数据。"
    : refresh?.status === "ok" ? "行情刷新已完成。"
    : refresh?.status === "idle" ? "可手动刷新行情。"
    : waitingForNav && live ? "部分基金净值尚未取得，收益只算到最近的完整收盘日。"
    : live ? "部分数据未能更新，详见下方说明。"
    : snapshot.snapshot_date ? "暂未取得完整的新估值，已保留最近完整快照。"
    : "暂未取得可用的组合估值。";

  return (
    <section aria-label="资产指标">
      <header className="page-heading home-heading">
        <h1>持仓总览</h1>
        <div className="market-tools">
          <button className="market-status" type="button" aria-haspopup="dialog"
            data-tone={refreshing ? "busy" : statusUnavailable || warnings.length ? "warn" : "normal"}
            onClick={() => dialog.current?.showModal()} title="查看刷新详情">
            <span aria-live="polite">{through && `收盘至 ${through.slice(5)} · `}{state}</span>
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor">
              <path d="m6 3 5 5-5 5" strokeWidth="1.6" />
            </svg>
          </button>
          {refresh?.status !== "offline" && <button type="button" className="market-retry"
            disabled={refreshing} onClick={() => void retry()} aria-label="刷新行情" title="刷新行情">
            <svg width="16" height="16" aria-hidden="true" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 4v6h-6M4 20v-6h6M20 10a8 8 0 0 0-14-3M4 14a8 8 0 0 0 14 3" />
            </svg>刷新
          </button>}
        </div>
      </header>
      <dialog ref={dialog} aria-labelledby="market-title" className="market-dialog"
        onClick={(event) => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
        <div>
          <div className="section-heading">
            <h2 id="market-title">刷新详情</h2>
            <button type="button" aria-label="关闭刷新详情" onClick={() => dialog.current?.close()}>×</button>
          </div>
          <p role="status">{message}</p>
          <dl>
            <dt>持仓估值</dt><dd>{source}</dd>
            <dt>完整收盘快照</dt><dd>{through ?? "暂无"}</dd>
            <dt>最近刷新</dt><dd>{refresh?.finished_at?.replace("T", " ") ?? (refreshing ? "进行中" : "暂无")}</dd>
          </dl>
          {!!warnings.length && <ul>{warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>}
          <small>启动后会在后台补算缺失的交易日。行情或净值到齐后，也可点「刷新」重新核算。</small>
        </div>
      </dialog>
      <div className="metric-grid overview-metrics">
        {[
          { label: "总资产市值", value: formatMoney(overview.total_market_value_cny), tone: null },
          { label: "总资产成本", value: formatMoney(overview.total_cost_cny), tone: null },
          { label: "累计收益金额", value: formatMoney(overview.total_pnl_cny, { signed: true }), tone: overview.total_pnl_cny },
          { label: "累计收益率", value: formatPercent(overview.total_pnl_pct, { signed: true }), tone: overview.total_pnl_pct },
        ].map((metric) => (
          <Card className="metric-card" key={metric.label}>
            <span>{metric.label}</span>
            <strong className={pnlClass(metric.tone)}>{metric.value}</strong>
            <small>{source}</small>
          </Card>
        ))}
        <Card className="metric-card metric-window-card">
          <div className="metric-period-heading">
            <span>{label}收益金额</span>
            <select className="period-select" aria-label="收益统计周期" value={period}
              onChange={(event) => setPeriod(event.target.value as ReturnPeriod)}>
              {periods.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
            </select>
          </div>
          <strong className={pnlClass(pnl)}>{formatMoney(pnl, { signed: true })}</strong>
          <small>{periodSource}</small>
        </Card>
        <Card className="metric-card metric-window-card">
          <div className="metric-period-heading"><span>{label}收益率</span></div>
          <strong className={pnlClass(rate)}>{formatPercent(rate, { signed: true })}</strong>
          <small>{periodSource}</small>
        </Card>
      </div>
      <ContributionPanel key={period} items={realtime ? live.today_contributions : selected?.contributions}
        label={label} source={periodSource} pnl={pnl} weekend={weekend}
        showYear={period !== "year" && history?.periods.year.contributions ? () => setPeriod("year") : undefined} />
    </section>
  );
}

export function ValueChart({ history }: { history: PerformanceHistory }) {
  const [months, setMonths] = useState(1);
  const last = history.days.filter((day) => day.market_value !== null).at(-1);
  const from = last ? monthsBefore(last.date, months) : null;
  const days = last && from ? history.days.filter((day) => day.date >= from && day.date <= last.date) : [];
  const first = days.find((day) => day.market_value !== null);
  const showsPartialCoverage = first && history.fund_coverage_from && first.date < history.fund_coverage_from;
  const points = days.map((day) => ({
    label: day.date.slice(5), date: day.date, values: [toNumber(day.market_value)],
    detail: day.market_value === null ? "当日快照不完整"
      : history.fund_coverage_from && day.date < history.fund_coverage_from ? "场外基金尚未纳入" : undefined,
  }));
  return (
    <Card className="chart-card">
      <div className="section-heading value-chart-heading">
        <h2>总资产市值趋势</h2>
        <div className="segmented-control" role="group" aria-label="总资产市值趋势周期">
          {valueRanges.map((range) => (
            <button type="button" key={range.months} aria-pressed={months === range.months}
              onClick={() => setMonths(range.months)}>{range.label}</button>
          ))}
        </div>
      </div>
      {first && last && <p className="chart-period" aria-live="polite">{first.date} 至 {last.date} · 人民币</p>}
      <SeriesChart key={months} points={points} series={[{ label: "总市值", color: "var(--accent-cyan)" }]}
        label="总资产市值趋势" markerDate={history.fund_coverage_from} />
      {showsPartialCoverage &&
        <p className="chart-note">场外基金自 {history.fund_coverage_from} 纳入估值。此前为当时已记录的资产。</p>}
    </Card>
  );
}

export function BenchmarkPanel({ initial }: { initial: BenchmarkComparison | null }) {
  const [result, setResult] = useState<{
    initial: BenchmarkComparison; comparison: BenchmarkComparison | null;
  } | null>(null);
  useEffect(() => {
    if (!initial?.needs_refresh) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(32_000)]);
    void apiGet<BenchmarkComparison>("/api/v1/analytics/benchmarks", signal)
      .catch(() => null)
      .then((comparison) => {
        if (!controller.signal.aborted) setResult({ initial, comparison });
      });
    return () => controller.abort();
  }, [initial]);

  // A navigation or ledger refresh must never reuse a previous snapshot's response.
  const resolved = result?.initial === initial ? result : null;
  const comparison = resolved?.comparison?.points.length ? resolved.comparison : initial;
  if (comparison?.points.length) return <BenchmarkChart comparison={comparison} />;
  return <Card className="chart-card">
    <h2>持仓组合与指数对比</h2>
    {initial?.needs_refresh && !resolved
      ? <p className="muted-copy" role="status">正在更新指数收盘数据…</p>
      : <LoadError message={initial ? "指数行情或共同区间数据不足。" : "指数数据暂不可用。"} />}
  </Card>;
}

function BenchmarkChart({ comparison }: { comparison: BenchmarkComparison }) {
  const [enabled, setEnabled] = useState({ csi300: true, csi500: true });
  const selected = indices.filter((item) => enabled[item.id]);
  const last = comparison.points.at(-1);
  const points = comparison.points.map((point) => ({
    label: point.date.slice(5), date: point.date,
    values: [toNumber(point.portfolio), ...selected.map((item) => toNumber(point[item.id]))],
  }));

  return (
    <Card className="chart-card">
      <div className="section-heading">
        <h2>持仓组合与指数对比</h2>
        <Badge>累计收益率</Badge>
      </div>
      {comparison.from_date && <p className="chart-period">
        {comparison.from_date} 至 {comparison.through}{comparison.partial ? " · 部分快照缺失" : ""}
      </p>}
      {last && <div className="benchmark-metrics">
        <div>
          <span className="benchmark-series-label">
            <i aria-hidden="true" style={{ background: mySeries.color }} />{mySeries.label}
          </span>
          <strong className={pnlClass(last.portfolio)}>{formatPercent(last.portfolio, { signed: true })}</strong>
        </div>
        {indices.map((item) => {
          const delta = toNumber(comparison.excess[item.id]);
          const rounded = delta === null ? null : Number(delta.toFixed(2));
          return <div key={item.id}>
            <span className="benchmark-series-label">
              <i aria-hidden="true" style={{ background: item.color }} />{item.label}
            </span>
            <strong className={pnlClass(last[item.id])}>{formatPercent(last[item.id], { signed: true })}</strong>
            <small className="benchmark-excess">
              <span>跑赢指数</span>
              <b className={pnlClass(rounded)}>{formatPercent(rounded, { signed: rounded !== 0 })}</b>
            </small>
          </div>;
        })}
      </div>}
      <SeriesChart points={points} series={[mySeries, ...selected]} unit="percent" label="持仓组合与指数对比" />
      <div className="series-legend" aria-label="图表图例">
        <span><i style={{ background: mySeries.color }} />我的组合</span>
        {indices.map((item) => (
          <button type="button" aria-pressed={enabled[item.id]} key={item.id}
            onClick={() => setEnabled((current) => ({ ...current, [item.id]: !current[item.id] }))}>
            <i style={{ background: item.color }} />{item.label}
          </button>
        ))}
      </div>
      <p className="chart-note">组合收益已剔除资金进出，指数采用价格指数收盘值。</p>
    </Card>
  );
}
