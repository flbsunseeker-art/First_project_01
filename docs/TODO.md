# StockPilot TODO

## 0. 当前目标

按新的目标架构推进 StockPilot：

```text
Next.js / React frontend
FastAPI backend
SQLite first, PostgreSQL ready
```

原则：

- 先保核算正确，再做页面完整，最后做视觉精修。
- 每个阶段都保持本地可运行、可测试。
- 任务拆解结合当前已有实现，优先迁移、复用和加固，不从零重写。
- 稳定 checkpoint 做本地 Git commit，方便回溯和回滚。
- milestone 完成并验证通过后，由 Codex 判断是否同步远端；开发小步中不频繁 push。

## 0.1 验收精简原则

为节约开发 token 和本地执行成本，后续 milestone 不重复跑完整 PRD 验收，只做与本阶段改动直接相关的验证：

- 文档或配置变更：检查格式、路径和启动说明是否一致。
- 后端领域逻辑变更：跑对应单元测试和一次 API smoke test。
- 数据库迁移变更：跑迁移备份、schema version、旧数据保留的最小验证。
- 前端页面变更：跑 typecheck/build，并在桌面和移动宽度各做一次关键页面 smoke。
- 跨模块重构：优先验证公开接口和现有测试，不逐文件做机械确认。

完整回归只在以下情况执行：

- milestone 收口准备 push；
- 数据模型、核算公式或迁移逻辑发生变化；
- 用户反馈具体数值异常；
- 从旧 Streamlit 入口正式切换到新架构。

## 0.2 Git 节奏

建议节奏：

- 文档和架构对齐完成：本地 commit。
- 每个 milestone 完成：本地 commit。
- milestone 验收通过且工作区干净：push 到远端。
- 中途实验性代码：不急着 commit，先跑通再整理。

push 判断条件：

- 当前 milestone 的验收项通过；
- 相关测试通过；
- `git status` 中没有不应提交的数据库、备份、缓存或临时文件；
- commit 范围清楚，能解释“这次为什么值得同步”。

默认远端：

- `origin`
- 当前分支优先保持用户所在分支，除非明确需要新建开发分支。

## 1. Milestone 1：项目骨架重组

目标：建立前后端分离的基础工程，不急着迁移所有功能。

复用策略：

- 保留现有 `ledger.py`、`valuation.py`、`market_data.py`、`storage.py` 作为迁移来源。
- 不在骨架阶段重写核算逻辑。
- 先把 FastAPI 和 Next.js 跑通，再逐步搬迁现有模块。

任务：

- [x] 创建 `apps/api` FastAPI 后端目录。
- [x] 创建 `apps/web` Next.js 前端目录。
- [x] 建立共享运行说明：后端端口、前端端口、环境变量。
- [x] 将 SQLite 默认路径迁移到 `data/portfolio.db`。
- [x] 保留现有 `portfolio.db` 的备份和迁移路径。
- [x] 更新 `.gitignore`，确保数据库、备份、缓存不入库。
- [x] 保留旧 Streamlit 入口作为临时参考，不再新增功能。

最小验收：

- [x] `apps/api` 可启动并返回 health check。
- [x] `apps/web` 可启动并访问首页占位页。
- [x] 现有测试仍可运行。

备注：

- 当前本机 Codex 环境有 Node，但没有系统级 `npm` / `pnpm` / `yarn` / `corepack`。
- 已使用项目本地 `.tools/pnpm` 安装前端依赖并完成 Next.js 首页验证。

## 2. Milestone 2：后端领域服务迁移

目标：把现有账本、估值、行情和存储逻辑迁移到 FastAPI 后端内部。

任务：

- [x] 迁移 `storage.py` 到 `apps/api/repositories` 或 `apps/api/infrastructure`。
- [x] 迁移 `ledger.py` 到 `apps/api/domain` / `apps/api/services`。
- [x] 迁移 `valuation.py` 到 `apps/api/services`。
- [x] 迁移 `market_data.py` 和 `fetcher.py` 到 `apps/api/adapters`。
- [x] 迁移 `report.py` 到 `apps/api/services`。
- [x] 保持核心计算模块不依赖 FastAPI request/response。
- [x] 补齐后端配置：数据库路径、离线模式、行情源开关。

最小验收：

- [x] 现有账本、估值、行情、报告测试在新路径下通过。
- [x] FastAPI 可以调用迁移后的服务返回 health/overview smoke 结果。
- [x] 核心计算模块仍不依赖 FastAPI。

## 3. Milestone 3：数据库 schema v3-v4

目标：补齐 PRD 明确的数据字段和迁移能力。

任务：

- [x] 为 `trades` 增加 `reason_category` 字段。
- [x] 为 `trades` 增加 `note` 字段。
- [x] 建立 schema migration 机制。
- [x] 迁移现有 v2 数据到 v3。
- [x] 迁移前自动备份数据库。
- [x] v3 阶段完成 `metadata.schema_version = 3` 迁移。
- [x] 数据库版本升级到 v4。
- [x] schema v4 增加资产类型、基金分类、精确期初成本和外部基线金额。
- [x] schema v4 增加固定定投计划和幂等执行记录。
- [x] 为未来 PostgreSQL 避免使用难迁移的 SQLite 专有写法。

最小验收：

- [x] 迁移前会生成数据库备份。
- [x] 旧数据迁移后证券、期初持仓、行业、快照数量一致。
- [x] `reason_category` 和 `note` 可以保存、读取。

## 4. Milestone 4：核心 API

目标：前端不直接访问数据库，统一通过 FastAPI 读取和写入。

任务：

- [x] `GET /api/v1/health`
- [x] `GET /api/v1/overview`
- [x] `GET /api/v1/holdings`
- [x] `GET /api/v1/holdings/allocation/industry`
- [x] `GET /api/v1/holdings/allocation/market`
- [x] `PATCH /api/v1/securities/{id}/industry`
- [x] `GET /api/v1/trades`
- [x] `POST /api/v1/trades`
- [x] `PATCH /api/v1/trades/{id}`
- [x] `DELETE /api/v1/trades/{id}`
- [x] `GET /api/v1/analytics/daily-returns`
- [x] `GET /api/v1/analytics/snapshots/{date}`
- [x] `GET /api/v1/analytics/value-trend` 支持股票、场外基金分组查询
- [x] `GET /api/v1/data/status`
- [x] `POST /api/v1/data/backfill`
- [x] `POST /api/v1/data/backup`
- [x] `GET /api/v1/report/html`

最小验收：

- [x] OpenAPI 文档可访问。
- [x] 总览、持仓、交易、收益、数据状态各有一个 smoke 测试。
- [x] 交易写入接口能触发重算入口。

## 5. Milestone 5：Next.js 前端基础

目标：先搭起可用页面壳和统一视觉基线。

任务：

- [x] 创建 Next.js App Router 项目。
- [x] 建立暗色主题 token。
- [x] 建立响应式 App shell。
- [x] 建立桌面端导航。
- [x] 建立移动端底部 Tab。
- [x] 封装 API client。
- [x] 封装基础 UI 组件：Card、Badge、Button、Table、Dialog、Form。
- [x] 建立红涨绿跌格式化工具。

最小验收：

- [x] `pnpm typecheck` 和 `pnpm build` 通过。
- [x] 桌面和移动宽度下页面可正常构建，待后续浏览器视觉复核。
- [x] 前端只通过 API client 访问后端。

## 6. Milestone 6：核心页面

目标：完成 MVP 用户每天真正会用的页面。

任务：

- [x] 总览页：KPI、数据状态、总市值趋势、每日收益概览。
- [x] 持仓页：持仓表、移动端持仓卡片、股票行业分布、四类资产分布。
- [x] 交易页：新增交易、编辑交易、删除交易、交易流水。
- [x] 收益分析页：收益日历、每日收益柱状图、总市值趋势。
- [x] 设置与数据页：证券行业编辑、同步状态、备份、HTML 报告。

最小验收：

- [x] 每个核心页面可构建并通过 API 展示后端数据。
- [x] 盈利为红、亏损为绿。
- [x] 移动端能完成总览、持仓、收益查看。

## 7. Milestone 7：导入导出与报告

目标：保证本地数据安全和可迁移。

任务：

- [x] 交易记录 CSV 导入。
- [x] 交易记录 CSV 导出。
- [x] 数据库手动备份。
- [x] HTML 报告导出 API。
- [x] HTML 报告补齐总成本、收益率、今日收益、行业/市场分布。

最小验收：

- [x] CSV 导入导出可完成一轮往返。
- [x] 备份文件保存在本地且不入 Git。
- [x] HTML 报告包含总成本、收益率、行业/市场分布。

## 8. Milestone 8：旧实现收口

目标：完成从原型到目标架构的切换。

任务：

- [x] 确认 Next.js + FastAPI 覆盖现有 Streamlit 核心能力。
- [x] 标记 Streamlit `app.py` 为 deprecated 或移入 legacy。
- [x] 清理 `portfolio.py` 旧兼容层。
- [x] 更新 README 启动方式。
- [x] 更新测试命令。

最小验收：

- [x] 新架构本地启动路径清晰。
- [x] 旧入口不再作为主使用路径。
- [x] 文档与代码结构一致。

## 9. 轻量回归清单

仅在 milestone 收口、核算逻辑变化或准备远端同步前执行：

- [x] 多次买入移动平均成本正确。
- [x] 部分卖出已实现盈亏和剩余成本正确。
- [x] 超额卖出被拒绝。
- [x] 买入 / 卖出现金流不误算为每日市场收益。
- [x] 新增资产基线不误算为每日市场收益。
- [x] 固定定投按净值日幂等生成，不重复记账。
- [x] 行业分布之和等于总市值。
- [x] 手动行业修改能持久保存。
- [x] 缺行情或缺汇率时有明确状态。
- [x] 总览、持仓、行业分布、收益分析使用同一套后端结果。

## 10. 当前优先级

当前进入 v0.2「可信日常使用版」，目标是每天看清资产状态，并在交易后完成记录与复盘。

### P0：数据可信

- [x] 修复短周期行情和汇率缺口未触发刷新问题。
- [x] 实时汇率失败时使用最近缓存汇率，不静默使用固定默认值。
- [x] 依据 2026-09-18 最新持仓完成交易校准并回填历史快照。
- [x] 新增场外基金资产类型，不再将基金伪装成 A 股证券。
- [x] 导入 2026-09-19 已确认基金份额、精确成本和最新净值，忽略待确认金额。
- [x] 基金净值通过独立接口刷新，缓存 60 秒并展示净值日期。
- [x] 已启用的定投按交易日自动记账，待确认申购在下一交易日净值发布后补写。
- [x] schema v5 支持持仓对账和作废未成交的自动定投流水，保留历史并重算受影响的收益。
- [ ] 明确“最近应有交易日”口径，补充 A 股、港股、美股节假日处理。
- [ ] 前端 API 失败时展示异常状态，移除伪装为正常结果的零值/空列表兜底。
- [ ] 数据状态展示行情、汇率、组合快照三个独立截止时间。

### P0：账本输入闭环

- [ ] 增加期初持仓新增与修改界面。
- [ ] 在前端补齐交易编辑能力，并从原交易日期开始重算。
- [ ] 交易流水支持按证券、日期、理由筛选，并展示备注。
- [ ] 为移动端增加交易历史卡片；当前通用表格在窄屏会被隐藏。
- [ ] 明确券商摊薄成本与 StockPilot 移动平均成本的差异说明。

### P0：复盘闭环

- [x] 可回看的组合周报、周内标的贡献、个股盈亏双榜及有来源的方向性研究。

- [ ] 收益日历支持点击日期进入当日详情。
- [ ] 单日详情展示当日盈亏、买卖现金流和个股贡献。
- [ ] 从单日详情关联当天交易理由与备注。

### P1：界面效率

- [ ] 首页首屏弱化重复品牌介绍，把数据新鲜度和核心资产指标前置。
- [ ] 修复移动端持仓数量与排序控件挤压成竖排的问题。
- [ ] 保持桌面高密度信息展示，同时为移动端使用专用卡片结构。
- [ ] 补齐加载态、异常态、空态及键盘焦点可见性检查。

## 11. V1.5 看全局

- [x] 总览和持仓作为主导航，交易、研究和数据从工具入口打开。导航先展示目标页，各数据区域独立处理加载和重试。
- [x] 总览保留六张卡，最后两张联动切换周期。分别展示人民币总市值和组合与两指数的收益率对比。
- [x] 持仓按四组展示固定表头和底层投向分布，列出待核实金额的构成，有效定投放在页尾。
- [x] 总览内的收益日历支持日、周、月、年四种粒度和柱形图。
- [x] 验证桌面、窄屏、慢接口及失败重试。避免在美股收盘前生成组合最终快照。

## 12. V1.5.1 收益来源与持续诊断

- [x] 默认本季度，五个周期联动收益来源，正负贡献各前五及全部明细，校验清仓、定投、补录、校准和汇率。
- [x] 项目级诊断技能与可选研究示例，隔离副本回放同一截止日并比较结果。
- [x] 归档跟踪未结判断，支持草稿校验、证据检查、备份及旧版回看。
- [x] 合并问题与建议，保留榜单、扫描明细与来源。验证四个页面桌面和模拟窄屏交互。
- [x] 区分跟踪优先级和验证状态，独立发现持仓外机会并与近三期比对。
- [x] 精简启动依赖检查，复用数据库初始化检查，首页异步更新缺失指数。
