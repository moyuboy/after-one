# 一点以后 · 2 号桌夜账

> 一点以后，算加餐。

给摸鱼和 Owen 两个人的晚睡对赌小网页：第二天白天各自记下昨晚实际几点睡，iPhone「屏幕使用时间」截图选填；谁在凌晨 01:00 后入睡的次数更多，谁请对方吃饭，平局算摸鱼的。

- **线上地址**：<https://moyuboy.github.io/after-one/>
- **邀请链接**：只私聊发给对方。公开仓库和 README 里都不放 token；当前链接只保存在本机 `.private/share-link.txt`（已 gitignore）。
- 没有有效邀请函时，公开页面只会显示「入席登记」，看不到任何账本、姓名记录或截图。

![手机首屏](docs/preview-mobile-hero.png)

![桌面对账单：2:2 平局归摸鱼](docs/preview-desktop-bill.png)

## 玩法与规则（按自然工作周更新）

1. **一局就是一个自然工作周**：每周 **周日 18:00** 自动开启新一周（旧的一周自动封账留档，只读保存在「全部记录」里，无需手动点「开新一局」）。
2. **比拼夜（共 5 夜）：周日、周一、周二、周三、周四**。因为周一到周五要上班，所以周日晚上到周四晚上要早睡，这 5 个夜里过了 01:00 就算过点。
3. **周五晚、周六晚不纳入比拼**：周五 18:00（18:00 整仍算按时交）后本周封账，到下周日 18:00 前为周末休息期。封账后既有记录只读、不改时间、不重交、不撤回；但**本人还没入账的当前周比拼夜（周日~周四）仍可补交遗漏**，界面会直接给出「补交遗漏（N 夜）」入口。
4. **每个比拼夜各自记一笔**：第二天白天各填本人确认的入睡时间；「屏幕使用时间」截图**选填**，忘记截图也能只记时间入账，有图时一并保存与展示。截止到次日 18:00（18:00 整算按时），不要替对方代交。
5. **一夜怎么算**：按北京时间（UTC+8），从 D 日 18:00 到 D+1 日 17:59 算 D 这一夜。
6. **01:00 线**：01:00 整不算；01:01 起才算「过点」，按分钟记，不四舍五入。
7. **谁买单**：过点次数更多的一方请客。次数一样（包括已开账的 0:0）按老规矩算摸鱼请。本周完全没交凭证时不讨债，显示「还没开张」。
8. **只改时间 / 重交与撤回**：修正入睡时间不改原截图与提交时间（不会把「按时」刷成「迟交」）；开放期内可换图重交或撤回本人当前周记录。周末封账后既有的记录不可改、重交或撤回。
9. **周末补交规则**：只在活动周的周末封账期开放，只给「本人尚无记录」的周日~周四比拼夜新增一条（有图或无图均可），每人每夜仍最多一条；按实际提交时间标「迟交」并计入原周比分、全勤、契约与年鉴。周五/周六夜、归档周、未开账周仍不可交；两人各自补自己的座位，互不能改对方或本人已有记录。

### 支线互动（只图一乐，不进主账）

「同桌活动室」挂在当前周 `round.play` 可选字段上，所有玩法都**不改过点次数，也不换买单人**；每周日 18:00 随新周自动清零，旧周的互动记录随旧周留档。旧账本没有 `play` 字段照常通过校验。

- **本周之最 + 头像小挂件**：从本周比拼夜凭证派生最早睡 / 最晚睡 / 最惊险（离 01:00 最近）/ 最稳；早睡王戴王冠、本周买单人围围兜、刚好 01:00 入睡的「守门员」挂小闹钟，另显示全勤搭子与守门员标签。
- **本周预言家**：开账期间每人押一票「这周谁请客」（摸鱼请 / Owen 请）；押完封票不可改，封票期间普通界面只向对方显示「已押 · 封票中」，不提前展示押注内容，周末封账后揭晓并记入周报。空账流局。**这里的封票只约束改票与界面展示，不是服务端保密**：同桌共用邀请凭证，账本状态响应与本机缓存仍含已有押注，不具备防止查看的能力。
- **本周贴纸**：6 张预设像素贴纸（这周我必早睡 / 坐等你请 / 先睡为敬 / 让让你 / 说到做到 / 不熬夜，不嘴硬）；开放期间可随时换，周末封账定格，两人已选的贴纸会出现在首屏小票上。
- **早睡契约**：每人每周可选 1 个个人目标（本周 0 过点 / 至少 3 夜准点 / 至少 3 夜 00:30 前睡 / 5 夜全勤）；开放期可换可取消；封账后按真实凭证结算「说到做到 / 没达成」，未交凭证不算达成「0 过点」。
- **开饭事务所**：有凭证即生成饭票存根，封账后可盖「已兑现」（往期封账周的饭票可在年鉴里补盖）；账单定格后两人都可以摇请客老虎机，从 12 道菜里摇出「本周菜单」，可再摇一次。**饭票兑现后可记录请客餐厅与用餐时间**（当前周票卡和年鉴里的历史饭票都能记、能改）：餐厅 1–40 个字符，时间为北京时间墙上时间；只写在这张饭票上，不改兑现人、兑现时间、记录与比分。
- **周报小票**：封账后（已归档周在「全部记录」里）可打开「第 NN 周 · 打烊结算」：买单结果、本周之最、5 夜时间轴、本周支线回放（预言 / 菜单 / 贴纸 / 契约）、像素评语；一键复制纯文字战报。开放期有记录时可看标注「进行中」的预览版。
- **同桌年鉴 + 成就徽章墙**：全历史累计凭证、存档夜数、已走周数、累计过点、最早睡纪录、最晚收工、请客次数；8 枚成就徽章（第一张存档 / 零点前睡 / 01:00 守门员 / 全勤搭子 / 老规矩本人 / 十夜同桌 / 三周常客 / 百夜存档）；含饭票夹，可兑现待兑现饭票。

### 界面一览

| 手机首屏 / 小票 | 交凭证（底部抽屉） |
| --- | --- |
| ![手机首屏](docs/preview-mobile-hero.png) | ![交凭证](docs/preview-mobile-evidence.png) |

| 夜账票根架 | 账本管理 |
| --- | --- |
| ![夜账](docs/preview-desktop-ledger.png) | ![账本管理](docs/preview-desktop-settings.png) |

视觉是 **2 号桌像素街机 + 夜账小票骨架**：FC 卡带米黄与暖黑硬边框（关灯模式为深夜靛紫底）、巨幅像素 `01:00` 打烊线、方角像素票根、0 模糊硬投影与“请客 / 老规矩”像素标签；立绘素材保留定制的像素胸像与全身像（`pixelSpriteAssets.ts` 内联）。亲近感藏在“两位常客、2 号桌、照旧、老规矩”里；语气是损友互怼但有温度。

## 像素立绘与角色辨认

角色像素立绘使用摸鱼与 Owen 定制的双人像素立绘原稿（提取胸像与全身像内联到 `src/ui/components/pixelSpriteAssets.ts`）：
- **摸鱼（moyu）＝白毛**：银白短发、细银框眼镜、眯眼比耶、深色棒球外套配灰卫衣。
- **Owen（owen）＝鹿角**：黑短发配红棕鹿角发箍、黑方框眼镜、黑大衣配红格围巾与斜挎包。

## 可点击性约定（一眼分清哪里能点）

- **能点的元素**（按钮、导航链接、夜账卡片、折叠条、快捷时间胶囊）统一采用**立体凸起按键**：不透明实色底 + 2px 深色实线边框 + 底部 4px 硬厚边投影（0 模糊），动作文字配图标或 `▶` 箭头，按下 `translate(2px, 2px)` 模拟按键下沉；纯图标撤回键也加上「撤回」文字和浅红实色底。
- **不能点的展示信息**（「过点 +1 / 准点 / 迟交 / 按时」状态、日期标签、买单结论框、提示条）一律采用**平面浅色贴纸**：浅红/浅绿/浅米灰柔和底色配深色字，去掉粗黑框和按钮硬阴影，不与立体按键混淆。
- 手机底部固定五类标签栏：小票 / 对账 / 活动 / 夜账 / 规矩，一次只显示当前分类面板，不再从上到下平铺整页；当前标签高对比高亮，点击区域 ≥44px，适配底部安全区，可用键盘方向键切换，也支持 `#bill` 等深链。桌面宽屏保留五个区块的纵览。

## 这一版做了什么

- **双人共享账本**：一条邀请链接、两台手机共享云端账本；每 4.5 秒静默对账，写入用乐观锁 + 服务端重试，双方同时交凭证不会互相覆盖。
- **各自手机各自交**：每台设备本地认领“摸鱼 / Owen”座位；各自上传、各自确认时间、各自撤回或重交。页面上只能操作自己座位的凭证（服务端当前共用一把邀请钥匙，不能强制识别真人，靠两个人守规矩；后续可换逐人 token）。
- **屏幕使用时间凭证**：浏览器本地压缩（长边 ≤1600px、JPEG 0.84 起步、去 EXIF、铺白底），上传原图放私有云存储；查看时用 10 分钟有效的签名地址，不把截图放进浏览器缓存或公开链接。
- **滚动修复（重要）**：`body` 只能限制横向溢出（`overflow-x: clip`），不能写 `overflow: hidden`（会被传播到视口导致手机整页无法上下滑动）；手机端 E2E 用真实触摸事件回归「整页可滑动 / 开关抽屉后仍可滑动」。
- **手机优先重构（2 号桌在手机上就是主力工具）**：手机改用底部分类标签栏（小票 / 对账 / 活动 / 夜账 / 规矩）真正切换面板，首屏小票先亮「谁请 / 过点比分」，再列两人入睡时间、印章与补交/交凭证入口；入席页在 390×844 一屏内完成粘贴入座；近 7 夜票根仍可逐夜点开，桌规三则手机默认折叠。桌面保留巨幅 `01:00` 杂志式构图与五区块纵览。
- **懂作息的默认夜与快捷时间**：北京时间 18:00 前默认当前夜（早上醒来记昨夜）；18:00 后若昨夜自己还没交凭证，默认落到「昨夜待补」并高亮快捷按钮；常用入睡时间一键填入（23:30 / 00:00 / 00:30 / 01:00 / 01:30 / 02:30），「此刻」只在深夜 00:00–06:00 且记当前夜时出现（杜绝白天补昨夜填出上午入睡）。
- **关灯模式（夜间不刺眼）**：顶栏「☾ / ☼」或跟随系统 `prefers-color-scheme` 切换深/浅色，偏好持久化在 `localStorage`（`after-one.theme.v1`），首帧脚本提前写入 `<html data-theme>` 避免深夜打开先闪一屏亮米色；同步 `theme-color` 与 `color-scheme`。
- **iOS 适配细节**：日期/邀请/复制输入字号 ≥16px（不触发 iOS 聚焦自动放大）；抽屉为吸顶标题 + 独立滚动区 + **吸底提交栏**，配合 `window.visualViewport` 随软键盘/时间滚轮动态收缩，CTA 始终贴可视区底部；支持系统返回键/手势优先关抽屉（不会退出网站）、iOS 15 背景滚动锁定与卸载焦点恢复；未交草稿点关闭会先弹**内联确认**（不叠第二个 `<dialog>`，兼容 iOS 15 焦点圈）。
- **页内大图预览与双人并排**：夜晚详情把摸鱼、Owen 两张凭证并排放在同一行，一屏同时对照；点缩略图在当前页内全屏查看原图，不跳 Safari 新标签页。
- **对账单与夜猫鉴定**：大号比分、过点占比条、待结账单与请客章；`还没开张 / 摸鱼请 / Owen 请 / 平局老规矩` 四种状态都有独立文案。
- **夜账明细**：近 7 夜票根（点任意一张看记录、补交或重交）；全部记录按局筛选；已归档周只读，当前周末只有本人缺失的比拼夜会标「待补交」并可进详情补交。
- **账本管理**：换座、复制当前邀请函、换新邀请函（旧链接立即失效）、退出本机（只清本机，不动云端）。不再手动开局：周日 18:00 自动封账上一周并开启新一周；旧周记录与截图留档只读。
- **同桌活动室（支线互动）**：本周之最 + 头像挂件、本周预言家、本周贴纸、早睡契约、饭票存根 + 请客老虎机、周报小票、同桌年鉴与徽章墙；全部不参与计分，详见上文「支线互动」。
- **离线与失败兜底**：缓存只保存账本元数据，离线可看上次同步内容、交凭证要等联网；失效邀请函自动回到入席登记并说明原因；不把异常当空账。
- **可访问性**：原生 `<dialog>` 模态与焦点圈定、Esc/点背景关闭、按钮动词化、`aria-pressed`/`aria-label`/`aria-live`、不靠颜色单独传意；支持键盘完成全流程。
- **趣味细节**：提交后的像素过点标记、首屏小票直接可见的「交凭证」主按钮、可复制的“对账联”文字战报与像素贴纸挂件。

## 快速开始

环境：Node.js ≥ 22（本机 v24.16.0）、npm；本地浏览器测试依赖本机 Microsoft Edge（可通过 `EDGE_PATH` 指定路径）。测试用凭证截图由测试内生成，不读取 `.private`。

若要运行 `scripts/init-cloud.cjs` 或 `scripts/smoke-cloud.cjs`（它们直接 require `server/node_modules/@cloudbase/node-sdk` 与 `server/src/*`），还需先装服务端依赖：`npm ci --prefix server`。

```powershell
npm install
npm run dev       # 本地开发 http://127.0.0.1:5173
npm run build     # 单文件产物 dist/index.html（内联 JS/CSS/子集字体）
npm run preview   # 预览构建产物
```

> 本地开发/预览默认连接线上 CloudBase API；想使用真实数据，请打开自己的邀请链接。`dist/index.html` 是单文件产物，直接双击只能查看公开入席页——`file://` 直连 HTTPS API 会被浏览器的 CORS 拦住；要真实读写账本，请使用线上地址，或 `npm run preview` / `npm run dev` 的本地 http 地址。
> 当前线上邀请函保存在本机 `.private/share-link.txt`，如需重新发送可在页面「账本管理 → 复制当前邀请函」获取。

### 测试

```powershell
npm run check:css # 双向校验 CSS Modules：无未定义类引用、无未使用死类、动态键走白名单、无孤儿 CSS Module
npm test          # Vitest：领域规则 / 对账展示 / 默认夜策略 / 邀请解析 / 同步状态机 / schema / 支线派生
npm run test:api  # node --test "server/tests/*.test.cjs"：全部服务端测试（handler、周滚动、/api/play、时间策略、运维脚本安全）
npm run build
npm run test:quality # 工程门禁：test:all 覆盖所有套件与测试文件、禁 route.continue、字体 cmap 覆盖界面全部用字、docs 与 dist 一致、文档命令存在等（需先 build）
npm run check:font   # 单独检查内嵌像素字体子集是否覆盖全部界面用字（纯 Node 解析 WOFF2 cmap）
npm run test:e2e  # Playwright + Edge：生产版 dist 走双设备真实浏览器验收
npm run test:mobile # 移动端专项：默认夜矩阵、只改时间、键盘压缩、草稿保护、返回手势、真实触摸滑动、头像不被裁切、未开账/封账带路
npm run test:tabs # 手机底部分类标签布局：五个面板真正切换、aria/键盘、深浅对比度、320/390 无溢出与安全区
npm run test:meal-notes # 请客记录专项：兑现后记录餐厅与用餐时间、修改/归档、校验/离线与旧票兼容
npm run test:round3-backfill # 周末补交专项：无图/有图补交、迟交计分、已有记录只读、归档与未开账拒绝
npm run test:structure # 结构修复专项：跨 900px 断点不丢表单草稿、年鉴内错误可见与 modal Toast、跨周 409 ROUND 立即强刷
npm run test:fun  # 互动玩法：预言封票与揭晓、贴纸、早睡契约、饭票/老虎机、周报、年鉴、跨周清零
npm run test:fixes # 修复回归：预览与定稿周报、时钟偏差与减少动效、跨标签页封票提示、年鉴合法凭证口径
npm run test:ui-review # UI 回归：大图灯箱、草稿确认焦点、复制失败文案、无障碍选图、跳转与时钟校准
npm run test:ui-r2 # 第二轮 UI 回归：主题共享状态、跨时区页脚年份、dialog 内剪贴板回退与焦点
npm run test:optional-image # 可选截图专项：只交时间零上传、无图改时间/撤回、补图同记录挂证据、无图照常计分
npm run test:contrast # 浅色/深色各页面与抽屉的 WCAG 对比度全量文本扫描；先跑合成页面自检，发现任一低对比文本即非零退出
npm run test:affordance # 可点击性门禁：五个分类面板与主要抽屉的边框/硬阴影/热区（≥44×40）全部达标，否则非零退出
npm run test:pixel-style # 像素一致性门禁：全站 0 非零圆角、0 柔和阴影、SVG crispEdges 与像素字体生效，否则非零退出
npm run test:all  # 先 build（含 check:css 与 tsc），再依次跑上述本地自动化套件（含 test:quality 与对比度门禁）
```

- `npm run test:api` 直接驱动生产用的 `server/src/app.js` 与 `store.js`，只把 CloudBase 的数据库/存储换成内存替身。
- `npm run test:quality` 是不启动浏览器的工程门禁：校验 `test:all` 没有漏掉任何 `test:*` 套件和 `tests/*.mjs` 测试脚本（孤儿测试直接失败）、`build` 含 CSS 配对检查与 `tsc --noEmit`、`docs/index.html` 与刚构建的 `dist/index.html` 字节一致、本地测试不读取 `.private` 且不使用 `route.continue()`（防止绕过 MockCloud 直连线上）、内嵌像素字体子集 cmap 覆盖全部界面用字、字体子集脚本只生成 CSS 引用的字体、README/EXTENDING 里的 `npm run` 与 `node scripts/...` 真实存在，以及对比度门禁的违规→非零退出映射。CI 配置在 `.github/workflows/ci.yml`（Windows runner，用系统自带 Edge 跑完整 `test:all`）。
- `npm run test:contrast` 内置一张合成页面的扫描器自检（16px 低对比必须被检出，正常文本与 24px 大字不得误报）；6 个真实页面/抽屉场景发现任一低于 WCAG 阈值的文本时以退出码 1 结束，不再只打印告警。
- 本地浏览器测试（`test:e2e`、`test:mobile`、`test:tabs`、`test:meal-notes`、`test:round3-backfill`、`test:structure`、`test:fun`、`test:fixes`、`test:ui-review`、`test:ui-r2`、`test:optional-image`、`test:contrast`、`test:affordance`、`test:pixel-style`）使用测试内生成的截图与本地内存 CloudBase 替身，不读取 `.private`、不访问真实云端；单独运行前需先 `npm run build`，`npm run test:all` 会自动构建并依次执行这些套件。自定义 `page.route` 包装 API 时只能用 `route.fallback()` 交回下一层 MockCloud，绝不能用 `route.continue()`（后者会跳过 context 拦截直达线上）。
- 所有账本状态/写入响应额外带 `serverNow`（服务端 UTC 时间）：前端用它校准周状态显示，缺失或格式不对不会污染快照。旧版服务端不返回该可选字段时兼容；离线缓存不保存该字段。
- 读请求以发出时的快照代次作废过期回包：写入成功或更新快照之后，旧轮询的响应（含失败）不得覆盖状态、缓存或离线标记；换邀请函仍清除旧 token 的结果。
- 支线内部时间戳只接受规范 UTC 时间（`YYYY-MM-DDTHH:mm:ss.sssZ`）；菜单、饭票禁止未知字段，客户端与服务端执行同一校验。请客记录的 `meal.restaurant` / `meal.dinedAt` 必须成对出现：餐厅去首尾空白后 1–40 个 Unicode 字符且无控制/换行，`dinedAt` 为严格的北京时间墙上时间 `YYYY-MM-DDTHH:mm`；旧饭票两字段都缺省仍合法。
- `npm run test:fixes` 修复回归：周报预览仅显示契约当前进度、封账后才定稿；本机时钟快/慢由服务端时间校准；减少动效设置下老虎机直接定格但仍落库；旧标签页改押被拒时提示已封票；年鉴只统计比拼夜凭证。
- `npm run test:e2e` 会起本地静态页（路径 `/after-one/`）和本地替身 API，把浏览器对生产 API 域名的请求用 Playwright 路由转到本地，因此同样经过真实的 CORS、预检、二进制上传与两套 `localStorage` 上下文。截图输出到 `tests/screenshots/`（已忽略）。
- 线上真链路另有两个冒烟脚本：`node scripts/smoke-cloud.cjs`、`node scripts/smoke-ui-live.mjs`。**它们有严格只读前置门槛**（仅当云端账本 0 条记录、处于开放期且距周五封账 ≥30 分钟才会尝试写入；否则只读检查后直接退出 0 跳过，不写任何数据；即使满足条件，周末封账等异常也可能使撤回失败而留下测试记录，rev 也会递增）。正式有数据的账本日常验收请用只读检查，详见下文第 4 节。

## 目录结构

```text
.
├─ index.html                    # 入口 HTML，内联 favicon，无外部资源
├─ src/
│  ├─ main.tsx / App.tsx         # 组装根：唯一 store、弹层与 toast、4.5s 轮询、手机五分类面板切换
│  ├─ domain/                    # 纯函数，不碰 React/DOM/网络
│  │  ├─ model.ts                # 玩家、局、记录、凭证类型；SleepRecord.evidence 可为 null（无图）
│  │  ├─ week.ts / night.ts       # 周/比拼夜窗口、封账判定（week）与北京时间夜归属/截止/按时判定（night）
│  │  ├─ rules.ts                # HOUSE_RULE：18:00 开夜、01:00 整不算
│  │  ├─ tally.ts                # 按局聚合：已入账夜、过点、待交
│  │  ├─ settlement.ts           # 唯一结算函数：多者请客；平局 -> HOUSE_RULE.tiePayer
│  │  └─ play.ts                 # 支线互动字段约束与常量（贴纸/契约/餐厅与用餐时间）
│  ├─ application/               # 用例与端口
│  │  ├─ ports.ts                # LedgerGateway / SessionStorage / SnapshotCache / Result
│  │  ├─ invite.ts               # 邀请链接/邀请码解析与生成（只收合法 token）
│  │  ├─ defaultNight.ts         # 默认夜 / 补交默认夜选择策略（纯函数）
│  │  ├─ ledgerStore.ts          # 会话+同步状态机：刷新、提交、撤回、只改时间、支线、轮换、离线、跨周强刷
│  │  ├─ billPresentation.ts     # 对账单文案/进度条标签，只消费 Settlement（不重算规则）
│  │  ├─ funSelectors.ts         # 支线派生 ViewModel（本周之最、年鉴、贴纸、契约等）
│  │  └─ selectors.ts            # 派生 ViewModel / 近 7 夜 / 周列表与遗漏夜
│  ├─ infrastructure/            # 可替换的浏览器/网络实现
│  │  ├─ cloudGateway.ts         # fetch 封装、错误码映射、二进制证据上传、响应 schema 复验
│  │  ├─ sessionStorage.ts       # localStorage：会话、座位、仅元数据的缓存
│  │  ├─ schema.ts               # 账本结构校验与共享回包解析 parseRemoteSnapshotBody（网关/store/缓存三处共用）
│  │  └─ migrations.ts           # 版本迁移表（v1 为空，预留 n→n+1）
│  ├─ lib/
│  │  ├─ image.ts                # 截图在本地缩放、铺白底、JPEG 压缩、EXIF 去除
│  │  └─ clipboard.ts            # 剪贴板写入与兼容回退
│  ├─ styles/                    # tokens / global / 字体 @font-face
│  ├─ assets/fonts/              # 内嵌像素字体子集 fusion-pixel-12px.woff2（必须覆盖全部界面用字）
│  └─ ui/
│     ├─ sections/               # HeroSection（小票）、BillSection（对账）、PlaySection（活动）、Ledger、Rules
│     ├─ gates/                  # Gates.tsx（入席登记、认座、加载与错误门）
│     ├─ sheets/                 # Sheet、SheetContext、SheetHistory、ConfirmProvider、ConfirmDialogBody、confirmModel、各业务抽屉
│     ├─ components/             # Brand、BottomTabBar、PlayerAvatar、PixelAvatars、SheetHeader、ThemeToggleButton、Toast、Icons 等
│     └─ hooks/                  # useNow（北京时间/回前台校准）、useTheme、useCopyFeedback
├─ server/                       # CloudBase 云函数（CommonJS，独立部署）
│  ├─ index.js                   # 只做运行时装配
│  ├─ cloudbaserc.json           # 函数名 afterone-api / Nodejs20.19 / 30s / 256MB
│  ├─ src/
│  │  ├─ config.js / constants.js # env 配置上限（config）与共享常量 PLAYERS/尺寸上限等（constants）
│  │  ├─ time.js / http.js       # 时间原语（time）与 CORS、JSON 响应、鉴权、随机 ID（http）
│  │  ├─ week.js                 # 周窗口、比拼夜/封账判定、WEEKEND_CLOSED_MESSAGE
│  │  ├─ ledger.js               # 结构校验（读 config 上限）+ 初始文档 + 周滚动 ensureWeeklyRounds
│  │  ├─ play.js                 # 支线动作校验与应用（含 dine 请客记录）
│  │  ├─ images.js               # 仅校验图片容器边界，不解码像素
│  │  ├─ store.js                # 唯一写入口：CAS、追加重试、待删队列
│  │  └─ app.js                  # HTTP 语义、鉴权、路由；不直接拼库字段
│  └─ tests/                     # node:test API 测试（api / time-and-policy / ops-scripts）+ 内存 CloudBase 替身
├─ scripts/
│  ├─ lib/                       # init-cloud-core.cjs（纯决策与安全写入顺序）、smoke-common.cjs（前置门槛与安全撤回）
│  ├─ init-cloud.cjs             # 初始化/重置云端账本的安全 CLI（先写并复核云端，再写本地 .private）
│  ├─ smoke-cloud.cjs            # 真实云端 API 冒烟（受空账本/开放期/提前 30 分钟门槛保护）
│  ├─ smoke-ui-live.mjs          # 真实线上页面冒烟（支持 AFTERONE_API / AFTERONE_TOKEN，同样受安全门槛保护）
│  ├─ sync-docs.mjs              # 把 dist/index.html 字节级同步到 docs/index.html
│  └─ subset-fonts.py            # 按可渲染文案原子重建 fusion-pixel-12px.woff2 子集（新增汉字后必须跑）
├─ tests/                         # 浏览器 E2E（全部接入 test:all）、对比度/可点击性/像素门禁、字体 cmap 检查与工程门禁
├─ .github/workflows/ci.yml      # CI：Windows runner 安装依赖、构建、校验 docs 同步并跑完整 npm run test:all
├─ docs/                         # GitHub Pages 发布目录（index.html）、EXTENDING.md、archive/ 历史归档与预览图
├─ licenses/                     # 字体 OFL 文本（当前构建只使用 FusionPixel-OFL.txt）
└─ .private/                     # 邀请 token、分享链接、测试原图；绝不入库、绝不部署
```

**依赖边界**：领域层零依赖；`ledgerStore` 只认 `LedgerGateway`；`cloudGateway` 是唯一直接 `fetch` 的地方；React 组件不直接调用领域阈值或自己维护第二份比分。结算规则只写在 [settlement.ts](src/domain/settlement.ts)，按钮文案只读它的结果。

## 关键设计决策

| 主题 | 决策与原因 |
| --- | --- |
| 视觉 | 像素街机面板 + 夜账小票骨架：首屏巨幅像素 `01:00` 与方角小票面板，深/浅双主题硬边框与硬阴影，票根架替代通用数据卡片；全站 0 圆角、0 柔和阴影由 `test:pixel-style` 强制保证。 |
| 时间口径 | 统一 **北京时间（UTC+8）固定墙上时间**，不依赖设备本地时区。`sleptAt` 存 `YYYY-MM-DDTHH:mm`，`nightDate` 落库但由单一函数派生并复验；不依赖 DST。 |
| 结算 | `settle(late, hasRecords)`：空账 `payer=null`；否则 `late.moyu >= late.owen ? 'moyu' : 'owen'`。**次数多的人买单**不是“次数少的人赢”；平局归摸鱼。`billPresentation.ts` 只消费 Settlement，不重算；该规则同时被前端单测与浏览器 E2E 覆盖。 |
| 可选截图与入账口径 | 一条记录由本人确认的入睡时间入账，截图选填：有图时 `SleepRecord.evidence` 为完整元数据，无图为 `null`；两种记录都按 `sleptAt` 计算过点与比分。没图以首次记时 `createdAt` 判按时，之后可只改时间，也可给同一条记录补图；补图不改记录 ID 与 `createdAt`。旧有图记录原样兼容。 |
| 截图证据边界 | 屏幕使用时间只能说明手机亮屏到几点，无法证明真正睡着；而且有时会忘记截图。所以截图是可选的辅助凭证，不作为入账或计分的前置条件，不做自动判读，也不把截图包装成测谎仪。 |
| 迟交 | 截止点是该夜次日 18:00（北京时间，18:00 整仍算按时）。晚于 18:00 仍可补，盖「迟交」章，次数照算；没交的夜不入账。原则是“有据可查”，不是用漏记占便宜。 |
| 周末补交边界 | 仅在活动周 `weekend_closed`（周五 18:00:00.001 后至周日 18:00 前）允许为本人缺失的周日~周四比拼夜新增一条（有图/无图均可），按实际提交时间标「迟交」并进入原周全部既有派生。已有记录、周五/周六夜、未开账周和已归档周仍拒绝；`/api/update-time`、`/api/delete` 在周末始终只读。预检与 CAS transform 使用同一权威校验，并发同夜只成功一条，失败上传自动清理。 |
| 手机信息架构 | ≤900px 使用底部分类标签栏（小票 / 对账 / 活动 / 夜账 / 规矩）并一次只显示一个 `tabpanel`，隐藏而非卸载以保留表单/玩法状态；桌面保留五区块纵览。分类映射同时驱动 hash 深链与跨分类带路，底栏适配安全区且每个 tab 可键盘操作。 |
| 请客记录 | 兑现后的饭票 `round.play.meal` 可增配 `restaurant`、`dinedAt`，通过 `/api/play` 的 `dine` action 严格 CAS 写入；只改这两个字段，不触碰 `redeemedAt`/`redeemedBy`、`records`、其他 `play` 或计分。当前周与已归档的已兑现饭票都可补记/修改，未兑现与空账拒绝；旧饭票无字段兼容显示为空记录。 |
| 首发范围 | 两人固定、无账号体系、无第三方登录。用一条 256-bit 能力邀请链接共享账本，每台设备本地认领座位；按需求把“同性情侣日常记录”的暧昧感控制在“常客、同屋、2 号桌、老规矩”的克制程度。 |
| 在线化（中途加入） | 收到用户“用屏幕使用时间截图作证据，每个人第二天白天上传”的新要求后，从纯本地版升级为“共享账本 + 各自上传”；保留本地只读缓存与离线提示作为弱网兜底，不引入离线写入冲突。 |
| 网关 100KB 坑 | 实测 CloudBase 网关对文本请求体限制 100KB（`EXCEED_MAX_PAYLOAD_SIZE`），base64 图片会超限。凭证改走 `image/jpeg` 二进制体 + query 元数据，利用 6MB 非文本上限；截图压缩后最大 2.8MB，正常在 0.2–1MB。 |

更细的扩展指南见 [docs/EXTENDING.md](docs/EXTENDING.md)。

## 云端结构（腾讯云 CloudBase · 上海）

- 环境：`cloud1-d1g9c82fbbbbd6406`（个人版，当前有效期至 2027-04-19）
- 云函数：`afterone-api`（Event 函数 + HTTP 网关路由 `/after-one-api`，Nodejs20.19，30s，256MB）
- 默认域名：`https://cloud1-d1g9c82fbbbbd6406-1504393417.ap-shanghai.app.tcloudbase.com`
- API 基址：`…/after-one-api`；前端常量在 [cloudGateway.ts](src/infrastructure/cloudGateway.ts)，可用 `VITE_API_BASE` 覆盖。
- 文档数据库集合 `after_one_ledgers`，唯一文档 `main`，ACL 为仅管理端可读写；客户端只能走云函数。
- 云存储：`afterone/evidence/<ev_xxx>.jpg`；只通过 API 鉴权换 10 分钟临时 URL。
- 前端：GitHub Pages 仓库 `moyuboy/after-one`，发布 `main` 分支 `/docs` 目录。

### API 一览

所有接口除 `/health` 外都要 `Authorization: Bearer <邀请 token>`；响应统一 `{ ok, ... }` 或 `{ ok: false, code, error }`。

| 方法与路径 | 作用 |
| --- | --- |
| `GET /health` | 无鉴权健康检查 |
| `GET /api/state` | 读当前账本 + `rev` + `updatedAt`（不含 `tokenHash`/`fileId`） |
| `POST /api/evidence?roundId=&playerId=&nightDate=&clock=&width=&height=` | 有截图：提交/重交记录，`Content-Type: image/jpeg\|png\|webp` 原始二进制体；无 `baseRev`，CAS 冲突自动基于最新文档重试（最多 4 次）。活动周 `weekend_closed` 时只允许为本人尚无记录的当前周比拼夜新增（补交），已有记录仍 `400 WEEKEND_CLOSED` |
| `POST /api/evidence`（JSON） | **无截图只记时间**：`Content-Type: application/json`，`{ roundId, playerId, nightDate, clock }`；写入 `evidence:null`，不上传云文件；同一晚之后提交图片会给原记录补图。周末补交与有图同窗口，已有记录/周五周六/归档周/未开账周拒绝 |
| `POST /api/update-time` | 只改已入账记录的入睡时间；`{ playerId, nightDate, clock, baseRev }` 严格 CAS；保留已有 `evidence`（原图、SHA-256、原 `submittedAt`；无图仍为 `null`），只更新 `sleptAt` 与 `updatedAt` 并重算次数；周末封账期始终拒绝 |
| `GET /api/evidence-url?evidenceId=ev_…` | 换取 10 分钟签名原图地址 |
| `POST /api/delete` | 撤回本人当前局某夜凭证；`{ playerId, nightDate, baseRev }` 严格 CAS；周末封账期始终拒绝 |
| `POST /api/round/new` | 已停用的旧手动开新局入口，固定返回 400 `AUTO_WEEKLY`；现在由服务端在每周日 18:00 自动封账开新周 |
| `POST /api/play` | 支线互动统一入口；`{ action: 'predict'\|'sticker'\|'goal'\|'menu'\|'redeem'\|'dine', playerId, roundId, baseRev, ... }` 严格 CAS。`predict`（pick）/`sticker`（sticker）/`goal`（goal 或 null）只在当前周开放期；`menu`（dish）只在当前周周末封账且有凭证时；`redeem` 在当前周封账或往期已归档周且有凭证时；`dine`（`restaurant`, `dinedAt`）要求目标周饭票已兑现，当前周或已归档周都可补记/覆盖餐厅与用餐时间，只写 `round.play.meal` 的这两个字段。任何 action 都不改 `records` 与计分字段 |
| `POST /api/rotate` | 轮换邀请 token；`{ baseRev, newToken? }`。客户端先生成 `newToken` 并作为 `pendingToken` 落本机，再请求服务端；成功后旧 token 立刻 401。响应丢失时客户端用 `newToken` 探测恢复，不会出现“新 token 只在丢失的响应里” |

**并发与清理**：上传采用“先上传云文件 → 原子 CAS 挂载元数据（重试时复用同一文件）→ 失败删新文件”；替换/撤回时旧文件进入 `pendingDeletes`，正常请求末尾及后续读请求会尽力清理，清理失败不阻塞主操作，留待下次重试；云文件已经不存在按清理成功处理，避免队列死头。鉴权通过后、写入前会复核 `tokenHash`：轮换邀请函与在途上传竞态时，旧链接发起的上传会被拒绝并删除已传文件。多标签页下旧 token 收 401 时会先读取本机 session 与 `pendingToken`，采用新邀请函而不是把新 token 清掉。

### 隐私与安全边界

- 邀请 token 为 256-bit 随机串，只存 SHA-256 摘要；首次打开 `#k=` 后由 store 立即 `history.replaceState` 从地址栏抹掉，只留在当前浏览器 localStorage；不入库、不进 README、不随构建产物发布。
- 打开邀请链接 = 拥有这张桌子的读写权限。**要只私聊发给摸鱼和 Owen**；怀疑外传就在「账本管理 → 换新邀请函」，旧链接立即失效。
- **身份是自觉分席，不是安全边界**：本机座位决定页面上的按钮归属，但服务端当前只验邀请 token，不验“操作者是不是本人”。两个信任的人共用一把钥匙；若需强隔离，按 [docs/EXTENDING.md](docs/EXTENDING.md) 换逐人 token 并在服务端校验 actor。
- 截图在浏览器压缩后经 HTTPS 上传，云存储不公开读；查看原图要带邀请函换临时 URL；服务端只返回白名单字段，响应里没有 `tokenHash`、`fileId`、`evidenceFiles`、`pendingDeletes`。
- 截图仍可能包含通知、电量、状态栏等敏感信息；上传前页面会提醒先在相册裁掉/挡住不想让对方看到的内容。当前版本不会自动裁切或脱敏。
- 数据只在私有 CloudBase 环境与各设备的缓存里，不接任何分析、统计或广告 SDK。

## 本地维护与部署

### 1. 修改前端并发布 GitHub Pages

```powershell
npm run build
npm run docs:sync   # 字节级同步 dist/index.html → docs/index.html；test:quality 会校验两者一致
git add -A
git commit -m "feat: ..."
git push origin main
# 等 GitHub Pages 构建（约 30–60 秒）
Invoke-WebRequest https://moyuboy.github.io/after-one/ -UseBasicParsing | Select-Object StatusCode
```

### 2. 重新部署云函数

本机 CloudBase CLI 登录态在 `~/.config/.cloudbase/auth.json`，不要入库。已在 `server/` 目录实测：

```powershell
cd server
tcb fn deploy afterone-api --dir . --force --deployMode zip --install-dependency true
```

（`tcb` 为 CloudBase CLI；本机旧会话用的安装路径是 `E:\deepseek\.tmp\cloudbase-cli\node_modules\.bin\tcb.cmd`。）若网关路由需要补建：`tcb gateway route add --path /after-one-api --target function:afterone-api`。函数不需要固定 Secret 环境变量，运行时直接用 SCF 角色临时凭据。 

### 3. 初始化 / 重置云端账本

前置：已执行 `npm ci --prefix server`（脚本 require `server/node_modules/@cloudbase/node-sdk`）。

```powershell
node scripts/init-cloud.cjs                 # 首次初始化：仅在云端不存在 main 文档时创建并生成新 token；已存在则绝不覆盖本地链接
node scripts/init-cloud.cjs --force         # 显式清空重建云端数据：保留云端原有 tokenHash（不重发链接、不复活本地旧 token）
node scripts/init-cloud.cjs --force --rotate-token   # 重置并换一张新邀请函
```

`init-cloud.cjs` 的安全约束（由 `scripts/lib/init-cloud-core.cjs` 与 `server/tests/ops-scripts.test.cjs` 固定）：

- **顺序**：先读取云端文档 → 决策 → **先写并复核云端成功** → 最后才更新本地 `.private/`（不会再出现本地先写新 token 而云端失败导致链接失效）。
- **不带 `--force` 且云端已存在**：绝不写本地 `.private/` 文件；若本地 token 与云端 `tokenHash` 不一致，以退出码 `2` 报错退出并提示核对链接（不会悄悄改掉你本地保存的邀请函）。
- **`--force` 不带 `--rotate-token`**：保留云端已有的 `tokenHash`（把云端状态重新对齐，绝不把本地旧 token 写回云端复活已废弃链接）。
- **轮换 token 必须显式组合 `--force --rotate-token`**：单独传 `--rotate-token` 会被参数校验直接拒绝（退出非零，零副作用）。`--force` 会清空云端账本与截图，**正式账本严禁运行**。
- 脚本只读写 `.private/` 与 `after_one_ledgers/main`；不触碰同一环境里的其他项目集合/函数。

### 4. 真机 / 真实线上验收

- 真机建议：iPhone Safari 打开邀请链接 → 允许相册选图 → 交一次凭证；另一台打开同一链接确认 4.5 秒内看到。
- 本地 E2E 覆盖了：邀请码校验、错误与未来时间提示、截图压缩、二进制上传、真实签名图加载、双设备自动同步、01:00/01:01 边界、平局归摸鱼、Owen 多熬请客、重交、撤回、封账开新局、周末遗漏补交与既有记录只读、请客餐厅/时间记录、手机底部分类切换、往期只读、轮换失效与重入、离线缓存恢复。
- **日常线上验收只做只读检查**（`GET /health`、带鉴权 `GET /api/state` 校验 `rev` 与页面加载），或直接使用完全不连线上 CloudBase 的本地内存账本测试（`npm run test:mobile` / `npm run test:e2e`）。
- **`smoke-cloud.cjs` 与 `smoke-ui-live.mjs` 的安全门槛**（共用 `scripts/lib/smoke-common.cjs`）：
  - 仅在同时满足「云端 `records.length === 0`（完全空账本）」「当前周 `status === 'open'`（开放期，非周末封账）」「距周五 18:00 封账 ≥ 30 分钟」时才允许写入测试凭证；任一不满足时打印原因并以退出码 `0` 跳过写入（不会污染正式账本，也不会因封账撤回失败留垃圾）。
  - 支持环境变量 `AFTERONE_API`（指定 API 基址）与 `AFTERONE_TOKEN`（指定邀请 token；`smoke-ui-live.mjs` 默认读取 `.private/share-link.txt`）；测试用截图内嵌带合法 CRC 的最小 PNG，不依赖私有原图文件。
  - 清理逻辑会重取最新 `rev`、抗 409 重试；若跨封账窗口导致撤回失败，错误提示**绝不会**建议你运行 `init-cloud --force` 重置正式账本。
  - 即使写入+撤回全部成功，`rev` 也会增加（产生过写入版本）；因此正式双人使用的账本**不建议运行 smoke 脚本**。

## 字体与许可

| 字体 | 用途 | 许可 | 来源 |
| --- | --- | --- | --- |
| Fusion Pixel（缝合像素字体 12px） | 全站像素中文与英数字显示 | SIL OFL 1.1 | <https://github.com/TakWolf/fusion-pixel-font> |

构建只使用 Fusion Pixel：`src/assets/fonts/fusion-pixel-12px.woff2` 按页面实际可渲染字符串子集化（约 28KB）后内联进单文件产物；OFL 全文在 [licenses/FusionPixel-OFL.txt](licenses/FusionPixel-OFL.txt)。**新增界面文案后必须确保新字在子集内**：`test:quality`（`npm run check:font` 亦可单跑）会用纯 Node 解析 WOFF2 的 cmap，发现任何界面用字缺字形立即非零失败（不再允许静默回退成系统黑体导致像素风混杂）。若缺字，把官方 12px 比例版（简体中文）源文件 `fusion-pixel-12px-proportional-zh_hans.ttf` 放到 `.font-sources/`，运行 `python scripts/subset-fonts.py`（依赖 `fonttools` 与 `brotli`，支持 `--source` / `--output`）重新生成，再重新构建。脚本会跳过 `.test.*` 测试文件、像素素材 dataURL 与代码注释，只收集真实可渲染字符串，并采用临时文件 + `os.replace` 原子替换。

## 已知边界与后续路线

- **邀请链接即权限**：没有逐人独立账号；页面按本地座位区分“我的 / 对方的”，服务端无法阻止拿到同一链接的人改对方记录。若要强隔离，需要拆成两套角色 token 或账号体系，属于下一版。
- **不自动识别截图**：采用“本人确认时间 + 可选截图辅助核对”，避免视觉模型把女生/男生截图里的总时长或柱状图读错而误判请客。后续若加 OCR，只做辅助预填，仍保留人工确认与原图对照。
- **仅覆盖截图、不验证真实睡眠**：截图只证明设备使用，不证明真正入睡；“我放下手机后失眠到三点”这种事实需要两人自己认。
- **没有推送提醒**：每天白天交凭证靠两个人自己记得；后续可加 PWA/本地通知或 Serverless 定时提醒，不要影响记分主链路。
- **离线只能看**：离线缓存不含图片与临时 URL；离线时交凭证会保留表单内容并提示联网重试，不会偷偷排队导致冲突。
- **环境有效期**：CloudBase 个人版环境到期后需续期或迁移；迁移入口为 `server/src/config.js`（集合/函数配置）、`server/cloudbaserc.json`（部署环境）、前端 `src/infrastructure/cloudGateway.ts`（默认 API 基址，可用 `VITE_API_BASE` 覆盖）以及本机 `.private/` 配置；两个 smoke 脚本支持 `AFTERONE_API` 指定新环境地址。
- **未做**：逐人独立账号、导出 CSV/完整备份（含截图文件）、月度报告、自定义规则/第三位玩家、自动 OCR、原生 App、推送。架构已为这些预留了端口与纯派生层（见 [docs/EXTENDING.md](docs/EXTENDING.md)）。
