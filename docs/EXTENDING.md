# 扩展指南 · 一点以后

这份文档给下一版开发/下一个接手的 agent 看。原则：**原始事实只有一份，规则只有一个来源，UI 只读派生结果**。改功能前先判断它属于哪一层，不要把逻辑堆进组件。

## 1. 分层地图

```text
UI (src/ui)                 只读 ViewModel，派发回调；不复制阈值/平局判断
   ↓ 调用
应用状态 (src/application)  会话、同步、命令编排、结果 → 状态转移
   ↓ 调用端口
领域 (src/domain)           纯函数：夜晚归属、01:00、次数、结算；零依赖
基础设施 (src/infrastructure)  fetch、localStorage、schema 校验、迁移

server/src (CloudBase 函数)   只负责鉴权、HTTP、结构校验、持久化与并发
                            服务端口径必须与 src/domain 保持同一套（改规则两边同步 + 测试）
```

## 2. 最常见的扩展怎么做

### A. 只改外观 / 主题 / 动效
- 动 `src/styles/tokens.css` 的变量、各 section/sheet 的 CSS Module；不动领域、存储与 API。
- 新增文案/字号时若引入子集外的汉字，按 `scripts/subset-fonts.py` 顶部说明，把 Fusion Pixel 12px 比例版（简体中文）源 TTF 放到 `.font-sources/` 后运行 `python scripts/subset-fonts.py`；脚本只生成当前构建唯一引用的 `fusion-pixel-12px.woff2`（可选，未做会退回系统字体，不会崩）。
- 动效新加 `@keyframes` 时记得在 `prefers-reduced-motion: reduce` 下可用（全局会强制缩短，关键信息不能只靠动效传达）。
- 视觉验收：`npm run test:all`（自动构建并跑本地自动化套件），看 `tests/screenshots/` 里的 390×844 与 1440×1000 关键状态。

### B. 加一个展示型派生数据（例如周报、最长连熬、月历）
1. 在 `src/domain/` 写纯函数，输入 `LedgerData` / 记录数组，输出新值；写 vitest 覆盖空账、缺录、跨局。
2. 在 `src/application/selectors.ts` 调用它，把结果加入 `ViewModel`。
3. 在 `src/ui/sections/` 用 `vm.xxx` 渲染。**绝不把派生结果写回账本或 localStorage 缓存**（缓存只存只读快照）。
4. 如果文案里有阈值（如“连续 3 晚”），把常量放在领域文件里，并让文案从常量拼出来。

### C. 加数据字段（例如备注、心情、补觉）
改动清单（缺一项就会出现“页面能显示、服务端拒收”或相反）：
1. `src/domain/model.ts` 类型；如字段影响统计，新增纯领域函数。
2. `src/infrastructure/schema.ts` 校验（导入、缓存、API 回包共用）。
3. `server/src/ledger.js` 对应校验（服务端是最终写入门）。
4. 表单（`EvidenceSheet.tsx`）→ `ports.ts` 的 `EvidenceUpload`（`image` 可选）→ `cloudGateway.ts` → `server/src/app.js`：有图走 query/二进制，无图走 JSON，只写入睡时间和 `evidence:null`。
5. API `node --test`、前端 `vitest`、E2E 至少各加一条。
6. 若旧账本没有新字段：当前 `schemaVersion=1` 无迁移，可以在 `schema.ts` 读取时给默认值，或提升 `SCHEMA_VERSION` 并在 `src/infrastructure/migrations.ts` 写 `n→n+1` 纯迁移，同时服务端 `ledger.js` 接收新版本。生产库只有一个文档，重置/迁移前先 `init-cloud.cjs --force` 或手工备份（注意当前未做含截图文件的导出）。

### D. 导出 / 备份 / CSV
- **不要**把结算结果当原始数据导出；只导出 `data.rounds`、`data.records`（含 `evidence` 摘要）与当时规则版本号。
- 新增 `src/application/exportLedger.ts` 纯函数（可单测），UI 用 `Blob + URL.createObjectURL` 下载；不装大库。
- 截图字节在云存储中，不在账本里；完整备份需要后端增加“按证据打包/签名下载”的接口，或明确告诉用户只导出文字账本。
- 导入恢复必须走与 API 回包同样的 `parseLedgerDocument`，并考虑 `rev` CAS：推荐用后端新接口做服务端替换，而不是前端多端合并。

### E. 提醒 / 通知 / 加到主屏幕
- 交凭证提醒属于应用层：新增 `src/application/reminders.ts`、`src/infrastructure/notificationAdapter.ts`；权限拒绝不能阻塞记账。
- 本版本没有 Service Worker/Manifest，当前是单文件离线可用页面。若加 PWA，需要保证缓存更新策略：单文件 `index.html` 可用网络优先 + 更新提示；别缓存带 `Authorization` 的 API 响应或签名图片 URL。
- 推送若涉及后端定时任务，建议新开一个独立小函数，只发提醒，不直接改账本。

### F. 协助识别屏幕使用时间（OCR / 视觉模型）
- 产品结论：截图只说明“手机用到几点”，不证明真正入睡。自动识别最多做**预填建议**，必须保留本人确认和重选；不能让模型直接决定“过点 +1”与账单。
- 建议流程：用户主动点击「帮我读一下」→ 明确提示截图会发给哪个服务商 → 前端请求视觉接口 → 只取“建议的入睡时间”填进输入框 → 仍走现有提交校验（将来可加 `timeConfirmedAt` 标记）。
- API Key 只留当前浏览器会话或显式选择“记住”；不进仓库、不进账本、不进缓存。可复用 `咖啡手账` 项目的密钥生命周期思路，但不要共享其存储键。
- 识别失败/超时/限流：表单保留原截图与输入，给出“手动填写”退路；不要自动重试到扣费失控。

### G. 独立账号 / 分人权限
- 现在是单一邀请 token（拿到链接 = 两人共享读写），本地“座位”只影响 UI 归属。要强隔离时：
  - 服务端把一张邀请拆成两张个人 token（或 OAuth 绑定 openid），数据库存各自 hash + `playerId`；
  - 在 `server/src/app.js` 的鉴权结果中携带 `actorPlayerId`，`handleEvidence`/`handleDelete` 强制 `actor === payload.playerId`（或允许管理员代改的显式角色）；
  - 轮换邀请函改为分别轮换；
  - 前端 `SessionData` 已有 `playerId`，基本不用改 UI；E2E 增加“拿 A 的 token 改 B 记录 → 403”。
- 不要把用户账号映射进 `SleepRecord` 的领域类型里；记录只需知道属于哪一位玩家。

### H. 更多玩家 / 自定义规则
- 当前固定两位：`PLAYERS=['moyu','owen']`，结算用 `moyu >= owen ? 'moyu' : 'owen'`。要泛化时，先把 `settle` 改成接收并验证的 `HouseRule`（含平局归属），为每种规则写性质测试；再把 UI 的玩家写死处（颜色样式、头像、文案模板）改为数据驱动。
- 注意：“次数多的人请客”是用户原话，不是“分数低的人输”。保留 `settlement.ts` 里的注释与测试表，防止后续改反。

### I. 手机底部分类 / 新面板
- 窄屏断点是 `max-width: 900px`（`App.tsx` 的 `useCompactLayout` 与 CSS 保持一致）。分类统一定义在 `src/ui/components/BottomTabBar.tsx` 的 `TAB_ITEMS` / `tabForSection`；新增分类时同步补 `TabId`、面板节点、`tabpanel-<id>` 与对应 section id 映射。
- 各面板在窄屏保持挂载、用 `hidden` 切换，保留表单与支线本地状态；跨分类跳转统一走 `navigateToSection(sectionId)`，不要直接 `document.getElementById(...).scrollIntoView()` 跳到 `display:none` 的区块。`#bill` / `#ledger` / `#rules` 等 hash 深链和 Toast「看比分」都依赖这层映射。
- 底栏按钮必须保留 `role=tablist/tab`、`aria-selected`、`aria-controls`、方向键/Home/End 切换、≥44px 点击区域和底部安全区 padding；已有手机 E2E 直接点可见按钮，新增/移动区块后同步更新 `tests/tab-layout-e2e.mjs`。

### J. 周末补交与请客记录（本轮已有实现，改动时保持契约）
- 补交判定在 `selectors.ts`：`ViewModel.canSubmit` 仍只代表开放期，`canBackfill` 只代表 active 周 `weekend_closed`；`selectMissedNights(data, round, playerId)` 返回本人缺失的周日~周四夜，`selectBackfillNight` 返回最晚遗漏夜。Hero/Ledger CTA 与 `NightDetailSheet`「补交这一夜」都只对本人缺失夜出现，最终边界必须由服务端预检 + `store.mutate` transform 的 `evidenceNightWritableError` 权威校验。
- 请客字段是 `round.play.meal.restaurant?` / `dinedAt?`（成对、旧票兼容），写入只走 `LedgerStore.saveMealDetails(roundId, {restaurant,dinedAt})` → `/api/play` 的 `dine`；校验常量在 `src/domain/play.ts` 与 `server/src/play.js` 保持一致，UI 组件 `MealNoteEditor` 不做乐观写入。不要把这套记录混进 `records` 或计分字段。

## 3. 时间与规则：别复制粘贴

- 北京时间工具在 `src/domain/night.ts`，服务端对应 `server/src/ledger.js`；两边都用**固定 UTC+8 偏移**而不是运行环境本地时区。不要用 `new Date().getHours()` 或 `getDate()` 判定“今天”。
- 夜归属 `nightOfLocalDateTime`：`hour >= 18 ? 当天 : 前一天`；`resolveSleptAt(nightDate, clock)` 处理 `clock < 18:00` 落到次日。
- 过点 `isLateNight` / `isLateClock`：`hour < 18 && minutes > 60`（严格大于 01:00）。测试必须包含 00:59 / 01:00 / 01:01 / 17:59 / 18:00 / 23:59。
- 结算 `settle(late, hasRecords)`：`hasRecords=false → payer=null`；否则 `payer = late.moyu >= late.owen ? 'moyu' : 'owen'`；`tie = hasRecords && equal`。
- 截止：`nightDeadlineInstant(D) = D+1 18:00 北京时间`；`isSubmissionTimely` 用 `recordSubmittedAt(record)`（有图取 `evidence.submittedAt`，无图回退 `createdAt`，均为服务端 ISO UTC）比较。客户端只展示章，“是否迟交”不要用设备本地时间判断后在 UI 写死。

## 4. 并发、缓存与失败

- 服务端写入口是 `server/src/store.js`：所有状态变更通过 `mutate` → `where({_id, rev}).update(...)`。严格操作传 `baseRev`（删除、开局、轮换）；凭证上传不传 `baseRev`，CAS 冲突时基于最新文档重跑纯变换，最多 4 次，并且写入前复核 `tokenHash` 与鉴权时一致（防止轮换与在途上传竞态）。不要绕过 `store.mutate` 直接写 collection。
- 轮换邀请函的 token 由前端 `generateInviteToken()` 先生成，作为 `pendingToken` 写进 session 后才请求服务端；若响应丢失，用新 token 探测 `/api/state` 判断是否已切换，旧 token 的 401 也优先采用本机 pending/更新的 session。改轮换流程时保留这层，不要把新 token 只放在响应里。
- 多标签页下 `expireSession(failedToken)` 先看 sessionStorage 里是否有比 failedToken 更新的 token 或 pendingToken，有就采用并重新加载，绝不把另一个标签页刚写好的新邀请函清掉。
- 凭证替换与补图：同一 `(roundId, playerId, nightDate)` 复用旧记录 `id/createdAt`。记录可无图（`evidence:null`）；补图时分配新 `evidenceId` 挂到原记录，原记录无图则没有旧云文件/待删项；替换旧图才把旧文件放进 `pendingDeletes`，由 `flushPendingDeletes` 清。上传/变更失败时必须删掉刚上传的新文件，避免孤儿。
- 周末补交只走 `/api/evidence` 的新增分支：已有 `(roundId, playerId, nightDate)` 记录时 `WEEKEND_CLOSED` 拒绝，预检和 CAS 重试中都要重查；失败方刚上传的图必须由既有 catch 清理。`/api/update-time` 与 `/api/delete` 继续用只读窗口拒绝，不能给周末开修改或撤回口子。
- 前端“先落盘再显示成功”的次序同样重要：`acceptSnapshot` 验证后才写缓存、更新 UI；失败不提交，保留已填表单和图片。
- 轮询 4.5 秒；`refresh` 内部合并并发请求；401 会清本地 token 与缓存回入席页；网络错误时如有缓存则显示离线横幅，不伪装成空账。
- localStorage 键：`after-one.session.v1`（token + 本机座位）、`after-one.snapshot-cache.v1`（owner token + 账本元数据）；不存图片、不存临时 URL。改键名需考虑旧用户迁移（读取旧键后写入新键）。

## 5. API 网关坑（已踩过）

CloudBase 默认网关：

- 云函数**文本请求体最大 100KB**（含 JSON/base64）→ 超过直接 413 `EXCEED_MAX_PAYLOAD_SIZE`，函数都收不到。
- **非文本请求体（如 image/jpeg）最大 6MB** → 凭证改走二进制。
- 因此 `/api/evidence` **有图**时元数据在 query、图片在原始 body。不要再把有图上传改回 JSON+base64；**没图**时允许同一路径收 JSON `{roundId,playerId,nightDate,clock}`，不访问云存储。如果将来新增其他文件上传，沿用二进制模式并在服务端校验文件容器与大小。
- 服务端云函数看到的二进制 body 会被网关以 base64 包装并置 `isBase64Encoded=true`；`requestBodyBytes(event)` 已处理 Buffer、原始字符串和 base64 字符串三种形态。本地 `node --test` 与 E2E mock 已覆盖。

## 6. 验收命令与门槛

```powershell
npm test               # 领域/状态机/schema/对账展示等
npm run test:api       # handler+store+mockCloud
npm run build          # check:css + tsc + Vite 单文件
npm run test:quality   # test:all 覆盖、docs 与 dist 一致、字体脚本/文档命令等工程门禁（需先 build）
npm run test:e2e       # 真实 Edge：双设备验收（手机 390 摸鱼 + 桌面 1440 Owen + 320 窄屏）
npm run test:mobile    # 移动端专项（默认夜、草稿保护、滚动、抽屉等）
npm run test:tabs      # 手机五分类标签：面板切换、键盘/aria、对比度与 320/390 无溢出
npm run test:meal-notes # 请客记录：兑现后记录/修改餐厅与时间、离线、验证、归档旧票
npm run test:round3-backfill # 周末补交：无图/有图、迟交计分、已有记录只读、归档/未开账拒绝
npm run test:fun       # 互动玩法
npm run test:fixes     # 修复回归
npm run test:ui-review # 大图/确认层焦点、无邀请函轮换混淆、可访问性与时钟校准
npm run test:ui-r2     # 主题共享状态、跨时区页脚年份、对话框内剪贴板回退
npm run test:optional-image # 可选截图：无图入账、补图、改时间/撤回与无图计分
npm run test:contrast  # 对比度扫描：先自检扫描器，任一低对比文本即非零退出
npm run test:all       # 先 build，再跑当前已接入的本地自动化套件（不含真实云端 smoke）
node scripts/smoke-cloud.cjs   # 真实 CloudBase API 冒烟（会撤回测试记录）
node scripts/smoke-ui-live.mjs # 真实线上页面冒烟（会撤回测试记录）
```

- 本地自动化测试不依赖 `.private`：截图由 `tests/mobile-probe.mjs` 在测试内生成，API 使用内存 MockCloud；不要给单测新增私有凭据/图片依赖。
- 修改结算/时间/入账口径：三套测试都必须动；不能只改 UI 文案或只改单测。
- 修改 `src/` 任意代码后 `npm run build` 会自动 `tsc --noEmit`；`docs/index.html` 是构建产物副本，发布前运行 `npm run docs:sync` 覆盖，`test:quality` 会校验两者字节一致。改文案若引入子集外的字，按 `scripts/subset-fonts.py` 说明重做字体子集。
- 修改服务端后必须 `tcb fn deploy ...`；正式账本已有真实数据时只做只读验收或用内存 MockCloud 回归，不要运行会写入/撤回/重置的 `smoke-cloud.cjs`、`smoke-ui-live.mjs` 或 `init-cloud.cjs --force`。
- 不要为“清测试数据”重置正式账本：测试写正式账本本身就是事故，清理还会丢掉两人的真实记录与截图。

## 7. 已知后续优先级建议

1. 导出 CSV / 文字备份（截图可选打包下载）
2. 交凭证本地提醒 / 加到主屏幕
3. 逐人独立 token 或轻量账号，服务端强制本人操作
4. 视觉模型只做预填 + 主观确认增强（含“放下手机时间 vs 入睡时间”两个字段？需重新定义规则）
5. 只读分享页 / 月度对账单海报
