# StockPilot Architecture

## 0. 文档信息

- 产品名称：StockPilot
- 当前阶段：MVP 重构早期
- 关联文档：[PRD.md](./PRD.md)、[DESIGN.md](./DESIGN.md)
- 目标架构：Next.js + FastAPI + SQLite-first
- 技术目标：支持 Web 端和移动端响应式体验，同时保留 Python 在账本、估值、行情和历史补算上的优势。

## 1. 技术选型结论

StockPilot 从现在开始不再把 Streamlit 作为目标产品架构。Streamlit 只视为早期原型，用于理解现有能力和验证部分计算逻辑。

目标技术栈：

```text
Frontend:
  Next.js + React + TypeScript
  Responsive Web / PWA first

Backend:
  FastAPI
  Python domain services

Database:
  SQLite first
  PostgreSQL ready

Core:
  Ledger / Valuation / Market Data / Backfill
  Framework-independent Python modules
```

选择理由：

- Next.js / React 更适合长期 Web UI、移动端适配、组件复用和产品化体验。
- FastAPI 能保留当前 Python 核算逻辑，并提供清晰 API、类型校验和 OpenAPI 文档。
- SQLite 适合本地优先、单用户、低运维的个人账本工具。
- 通过 Repository / Service 边界预留 PostgreSQL，不在 MVP 期过早引入复杂数据库运维。

## 2. 架构原则

1. **账本为真相源**：证券、期初持仓和交易流水是系统唯一可信输入。
2. **估值可重建**：每日持仓快照和组合快照是派生结果，可从账本、行情和汇率重算。
3. **前后端分离**：前端只做交互和展示，后端负责数据、核算和补算。
4. **本地优先**：MVP 默认 SQLite 本地保存，不上传持仓、交易、成本和收益数据。
5. **可迁移数据库**：业务服务不直接依赖 SQLite 特性，为未来 PostgreSQL 做准备。
6. **统一人民币口径**：所有组合级指标、分布和趋势统一折算为 CNY。
7. **缺数据不伪造**：行情或汇率缺失时写入异常状态，不生成貌似准确的收益。
8. **Web/PWA 优先**：先做响应式 Web，移动端以 PWA / 手机浏览器体验为第一阶段目标。

## 3. 总体分层

```text
┌─────────────────────────────────────────────────────┐
│ Frontend                                             │
│ Next.js / React / TypeScript                         │
│ Pages, Components, Charts, Forms, PWA shell          │
├─────────────────────────────────────────────────────┤
│ API Layer                                            │
│ FastAPI routers, request/response schemas            │
├─────────────────────────────────────────────────────┤
│ Application Services                                 │
│ LedgerService, ValuationService, BackfillService     │
│ ImportExportService, ReportService, DataStatusService│
├─────────────────────────────────────────────────────┤
│ Domain Core                                          │
│ Moving-average ledger, Decimal valuation, allocation │
├─────────────────────────────────────────────────────┤
│ Infrastructure                                       │
│ Repositories, SQLite, market data adapters, backups  │
└─────────────────────────────────────────────────────┘
```

当前 Python 模块的迁移方向：

- `ledger.py` -> Domain + `LedgerService`
- `valuation.py` -> Domain + `ValuationService` + `BackfillService`
- `market_data.py` / `fetcher.py` -> Market data adapters
- `storage.py` -> Repository + migration + backup
- `report.py` / `templates/report.html` -> Report service
- `legacy/app.py` -> 原型参考，后续由 Next.js 前端替代
- `legacy/portfolio.py` -> 旧兼容层，后续下线

## 4. 目标目录结构

建议重构后的目录：

```text
stock_portfolio/
├── apps/
│   ├── web/                         # Next.js frontend
│   │   ├── app/
│   │   ├── components/
│   │   ├── lib/
│   │   └── package.json
│   └── api/                         # FastAPI backend
│       ├── main.py
│       ├── routers/
│       ├── schemas/
│       ├── services/
│       ├── domain/
│       ├── repositories/
│       ├── adapters/
│       └── migrations/
├── docs/
│   ├── PRD.md
│   ├── DESIGN.md
│   ├── ARCHITECTURE.md
│   └── TODO.md
├── data/
│   └── portfolio.db                 # local runtime db, gitignored
├── backups/                         # local db backups, gitignored
└── tests/
```

MVP 也可以先保持较轻目录，不必一步到位 monorepo 化，但前后端边界要从一开始建立。

## 5. 数据模型

### 5.1 核心实体

```text
Security
  id
  market: A / HK / US / FUND
  asset_type: STOCK / ETF / MUTUAL_FUND
  code
  name
  currency: CNY / HKD / USD
  industry
  fund_category
  industry_manual
  active

OpeningPosition
  id
  security_id
  start_date
  shares
  average_cost
  cost_amount
  baseline_value_cny
  source_note

Trade
  id
  security_id
  trade_date
  sequence
  side: BUY / SELL
  shares
  price
  reason_category
  note

MarketPrice
  security_id
  price_date
  close_price
  source
  status
  fetched_at

ExchangeRate
  currency
  rate_date
  cny_rate
  source
  status
  fetched_at

DailyPositionSnapshot
  snapshot_date
  security_id
  shares
  average_cost
  close_price
  cny_rate
  market_value_cny
  cost_value_cny
  unrealized_pnl_cny

DailyPortfolioSnapshot
  snapshot_date
  total_market_value_cny
  daily_pnl_cny
  cumulative_pnl_cny
  realized_pnl_cny
  unrealized_pnl_cny
  buy_flow_cny
  sell_flow_cny
  external_flow_cny
  status
  is_final
  error_message
  calculated_at

SyncRun
  id
  started_at
  finished_at
  start_date
  end_date
  status
  details

FundInvestmentPlan
  id
  security_id
  amount_cny
  start_date
  active

FundPlanExecution
  plan_id
  security_id
  nav_date
  amount_cny
  nav
  shares
  trade_id
```

说明：

- 金额、价格、汇率和股数在 Python 中使用 `Decimal`。
- SQLite 中继续以文本保存精确数值；API 输出时统一转为字符串或格式化数字，避免前端浮点误差。
- 行业属于 `Security`，不在每笔交易中重复保存。
- `Trade.reason_category` 和 `Trade.note` 是接下来必须补齐的字段。

### 5.2 数据关系

```mermaid
erDiagram
    securities ||--o| opening_positions : has
    securities ||--o{ trades : records
    securities ||--o{ market_prices : priced_by
    securities ||--o{ daily_position_snapshots : snapshotted_as
    securities ||--o| fund_investment_plans : scheduled_by
    fund_investment_plans ||--o{ fund_plan_executions : produces
    trades ||--o| fund_plan_executions : records
    daily_portfolio_snapshots ||--o{ daily_position_snapshots : contains
    sync_runs }o--o{ market_prices : fetches
    sync_runs }o--o{ exchange_rates : fetches
```

## 6. API 设计

API 使用 `/api/v1` 前缀。

### 6.1 Overview

```text
GET /api/v1/overview
```

返回：

- 总持仓成本
- 股票总市值
- 累计盈亏
- 累计收益率
- 今日盈亏
- 今日收益率
- 数据更新时间
- 数据状态

### 6.2 Holdings

```text
GET /api/v1/holdings
GET /api/v1/holdings/allocation/industry
GET /api/v1/holdings/allocation/market
PATCH /api/v1/securities/{security_id}/industry
```

返回当前持仓、股票行业分布和资产分布。资产分布按 A 股、港股、美股、场外基金四类聚合，并统一折算为 CNY。

### 6.3 Trades

```text
GET /api/v1/trades
POST /api/v1/trades
PATCH /api/v1/trades/{trade_id}
DELETE /api/v1/trades/{trade_id}
POST /api/v1/trades/import
GET /api/v1/trades/export
```

交易写入后触发受影响日期之后的快照重算。

### 6.4 Analytics

诊断页通过 `GET /api/v1/research/diagnosis?cutoff=YYYY-MM-DD` 读取周报，默认读取最新发布期。读页和发布独立，刷新页面只读归档。新版发布记录保存在账本旁的 `*.research.db`，相同截止日只对应一期。

本地执行 `python -m scripts.publish_diagnosis YYYY-MM-DD` 可查看当期账本扫描。核对公开披露并按 `Analysis` 结构整理诊断后，添加 `--analysis <json 文件>` 校验证据截止日、持仓关联、建议关联和组合归因，然后发布。归档键为北京时间周日。周六跨市场收盘后可提前生成，保留实际资料截止时刻、预期周五及最后完整估值日。

```text
GET /api/v1/analytics/daily-returns
GET /api/v1/analytics/snapshots/{date}
GET /api/v1/analytics/value-trend
```

支持收益日历、每日盈亏柱状图，以及通过 `asset_group=stocks|funds` 分别查询股票和场外基金市值趋势。

### 6.5 Data

```text
GET /api/v1/data/status
POST /api/v1/data/backfill
POST /api/v1/data/backup
GET /api/v1/report/html
```

用于数据状态、历史补算、数据库备份和 HTML 报告。

## 7. 核心流程

### 7.1 启动与补算

```text
FastAPI startup
  -> ensure_database()
  -> run migrations
  -> auto_backfill()
  -> write SyncRun
```

前端加载首页时读取：

```text
GET /overview
GET /analytics/daily-returns
GET /data/status
```

### 7.2 记录交易

```text
POST /trades
  -> validate input
  -> ledger.record_trade(...)
  -> valuation.rebuild_from(trade_date)
  -> return updated overview + trade
```

规则：

- 禁止卖出超过当时持仓。
- 同日多笔交易按 `sequence` 处理。
- 修改或删除历史交易后，从最早受影响日期重算。

### 7.3 每日收益

```text
每日盈亏 =
  当日资产总市值
  - 上一估值日资产总市值
  - 当日买入成交金额
  - 当日新增资产基线金额
  + 当日卖出成交金额
```

首个快照作为基线，`daily_pnl_cny = null`。

### 7.4 当前实时估值

```text
current_valuation()
  -> refresh mutual-fund NAVs (60-second cache)
  -> materialize missing fixed-plan purchases idempotently
  -> calculate_positions(today)
  -> fetch live prices / rates
  -> fallback to cached prices if needed
  -> return temporary valuation
```

当日盘中估值标记为临时数据，不覆盖正式历史快照。

## 8. 前端架构

Next.js 页面：

```text
/
  overview dashboard
/holdings
  holdings table/cards + allocation
/trades
  trade form + trade list
/analytics
  calendar + value trend + daily return
/settings
  securities, data status, backup, report
```

组件分层：

- `components/layout`：App shell、导航、移动端底部 Tab。
- `components/dashboard`：KPI、状态条、图表卡片。
- `components/holdings`：持仓表、移动端持仓卡片、行业/市场分布。
- `components/trades`：交易表单、交易流水、导入导出。
- `components/analytics`：收益日历、趋势图、明细面板。
- `components/ui`：Button、Card、Badge、Table、Dialog、Form。

状态策略：

- MVP 使用 React server/client fetch + 轻量本地 state。
- API 请求统一封装在 `lib/api.ts`。
- 表单校验使用前端 schema，并以后端校验为最终准则。

## 9. 数据库策略

MVP：

- SQLite 作为默认数据库。
- 数据库文件默认放在 `data/portfolio.db`。
- 本地备份放在 `backups/`。
- 使用 migration 脚本管理 schema。

PostgreSQL-ready 约束：

- 业务层不直接拼接复杂 SQLite 专有 SQL。
- Repository 封装数据访问。
- 时间统一 ISO 字符串或后续迁移为 timezone-aware datetime。
- Decimal 统一由 domain 层处理，数据库只负责持久化。
- 不在前端保存任何敏感账本状态。

未来切 PostgreSQL 的触发条件：

- 多用户账号体系。
- 云端同步。
- 多设备并发写入。
- 权限隔离。
- 更复杂的数据审计和任务队列。

## 10. 行情与汇率适配

目标适配策略：

- A 股普通股票历史行情：优先 AkShare 股票接口，失败后尝试 yfinance。
- A 股 ETF 历史行情：优先 AkShare 新浪 ETF 专用接口，避免 yfinance 日线延迟。
- 场外基金净值：AkShare 基金单位净值接口，写入统一 `market_prices` 缓存；不调用 A 股行情接口。
- 港股历史行情优先从腾讯获取不复权日线，异常或缺日时从东方财富补缺。启动时在后台从最早未完成日期补算。港股同市场已出现行情的交易日若有持仓缺价，或基金净值尚未覆盖估值日，保留缺口并显示原因。
- 美股历史行情：yfinance。
- 历史汇率：独立汇率适配器，短期使用 yfinance。
- 实时行情：新浪接口覆盖 A 股、港股和美股，失败时使用最近可信缓存；前端不直接调用行情源。

缓存策略：

- 当前估值结果缓存 60 秒；持仓或交易变更后主动失效。
- 基金净值刷新缓存 60 秒；以净值日期而非抓取时间判断数据新鲜度。
- 固定定投只在存在对应净值时落账，`(plan_id, nav_date)` 唯一约束保证幂等。
- 历史行情写入 `market_prices`。
- 汇率写入 `exchange_rates`。
- 同一区间重复补算幂等。
- 外部数据源异常写入 `sync_runs.details`。

## 11. 错误与数据状态

状态类型：

- `ok`：快照完整可信。
- `incomplete`：缺少行情、汇率或估值失败。
- `partial`：同步任务部分日期成功、部分失败。
- `failed`：同步任务整体失败。

展示要求：

- 首页显示全局数据状态。
- 设置页展示完整同步记录和失败原因。
- 收益日历中异常日期明确标记。
- 缺失数据不参与伪准确收益展示。

## 12. 测试策略

后端 P0：

- 旧持仓迁移为期初持仓。
- 多次买入移动平均成本。
- 部分卖出已实现盈亏。
- 超额卖出拒绝。
- 买入/卖出现金流不误算为市场收益。
- 新导入基金基线不误算为市场收益。
- 固定定投重复同步不产生重复交易。
- 场外基金使用基金净值源并保留净值日期。
- 补算幂等。
- 行业分布之和等于总市值。
- 手动行业修改持久保存。

API P0：

- Overview API 返回一致口径。
- Trades API 新增、修改、删除后触发重算。
- Data status API 返回行情/汇率/补算状态。

前端 P0：

- 总览 KPI 展示正确。
- 持仓列表 Web 表格和移动端卡片可读。
- 交易表单基础校验可用。
- 收益日历和趋势图使用同一快照数据。

## 13. 当前差距

对照目标架构，当前实现还需：

1. 创建 FastAPI backend scaffold。
2. 创建 Next.js frontend scaffold。
3. 把现有 Python 核算模块迁入 backend domain/services。
4. 补齐交易理由和备注字段。
5. 建立 API schema 与路由。
6. 建立 SQLite migration 机制。
7. 将 Streamlit UI 替换为 Next.js 页面。
8. 补齐数据状态、导入导出、HTML 报告 API。
9. 补齐 Web 和移动端响应式页面。
10. 下线 `legacy/portfolio.py` 旧兼容层和 Streamlit 原型入口。

## 14. 演进顺序

建议开发顺序：

1. **搭建后端骨架**：FastAPI app、settings、database、health check。
2. **迁移领域服务**：ledger、valuation、market data、storage。
3. **补齐数据库迁移**：schema v4、资产类型、基金定投、交易理由、备注、data path。
4. **开放核心 API**：overview、holdings、trades、analytics、data status。
5. **搭建前端骨架**：Next.js、主题 token、导航、API client。
6. **实现核心页面**：总览、持仓、交易、收益分析、设置。
7. **导入导出与报告**：CSV、备份、HTML report。
8. **替换旧入口**：停止使用 Streamlit，保留必要迁移脚本。

## 15. 非目标

MVP 不设计：

- 券商账户连接。
- 多账户体系。
- 现金余额和资金流水。
- 手续费、分红、融资融券。
- 自动投资建议。
- 云端同步。
- 多用户权限。

这些能力如果未来加入，需要重新扩展账本模型、权限模型和估值口径，不能直接塞进当前 MVP。

## V1.5.1 区间贡献与周报归档

历史收益与贡献使用同一个 SQLite 读事务。performance 按有收益的连续估值段复用 weekly.attribution，以期末市值减期初市值，剔除交易和外部资金变化。历史校准优先取当日冻结的估值价格和汇率，交易按交易日期折算。实时估值从持仓、前次持仓、买卖及校准的标的并集计算。以 Decimal 汇总后按分对账，未通过时 contributions 返回 null。前端只负责展示。

诊断技能位于 `.agents/skills/stockpilot-diagnosis/`。脚本支持先用 `--discover` 只看账本，完整扫描再提供上期判断和近三期机会，供独立选题后比对。Analysis.tracking 使用稳定 ID 记录原判断、进展和验证条件，持久化在原 diagnosis_editions 的 JSON 中，无需数据库迁移。发布检查上期未结事项、证据日期及引用，已有周报时先备份研究库。旧归档不重写。应用仅读取报告，研究与写入由对话主动触发。

启动脚本轻量检查依赖，按需加载历史行情依赖，保留前后端就绪检查。数据库在进程内按文件标识、时间戳和版本复用初始化检查结果，文件发生变化后重新检查。账本和估值仍从数据库读取。首页服务端用 `cached_only=true` 读取本地指数，缺数据时由浏览器异步请求更新，外部行情延迟不阻塞首屏。
