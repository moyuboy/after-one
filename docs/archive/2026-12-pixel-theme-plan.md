> 历史归档草稿（已实施完毕，仅作存档；现行规则与角色设定以 README.md、PRODUCT.md、DESIGN.md 为准）。

# 2. 全站像素风与像素小人 plan

## 状态
进行中

## 不卡死计数
0

## 目标与验收口径（冻结）
1. 用户反馈上一版圆滑手绘小人“好丑”，要求：① 重画**真像素风（Pixel Art）双人小人**（摸鱼：深棕短发/半框黑眼镜/酒红条纹围巾/黑大衣；Owen：银灰碎发/金细框眼镜/黑高领/深蓝灰牛仔外套）围坐在桌边吃夜宵的像素插画；② 整个网页 UI 统一改为像素风（像素字体、硬像素边框、硬阴影 0 模糊、方角、像素图标、像素角色头像）。
2. 保留上一轮手机优先成果：手机首屏直接看买单结论与双人状态、底栏常驻交凭证按钮、抽屉吸底 CTA 不滚屏可见、默认夜规则、只改时间保留提交时间、关灯深色模式。
3. 字体合规：只用 SIL OFL 1.1 开源且允许子集化的像素字体（Fusion Pixel 12px，zh_hans 子集 ~30KB，已内嵌；已弃用禁止拆分的 Zpix 并清除文件）。
4. 并行执行：4 个子 agent 按互斥文件范围同时实施，lead 统一负责公共 token/字体/配置、合并验收、全量测试、渲染审图与发布上线。

## 并行分工（write scope 互斥）
| Agent | 独占文件范围 | 产出 |
|---|---|---|
| `pixel-art-assets` | `src/ui/components/PixelAvatars.tsx`、`Icons.tsx`、`Brand.tsx`、`Brand.module.css`、`E:\deepseek\output\2号桌的夜宵-像素双人.*` | 32×32/36×36 像素矩阵头像（多表情差分）+ 像素夜宵场景 SVG + crispEdges 像素图标 + 2048px PNG |
| `pixel-global-ui` | `src/styles/global.css`、`src/App.tsx`、`src/App.module.css`、`src/ui/gates/Gates.tsx`、`Gates.module.css` | 红白机按键 `.btn`、像素顶底栏、FC 卡带风入席页、SELECT PLAYER 像素选角页（保留 title 开关灯断言与首屏入座可见） |
| `pixel-sections` | `src/ui/sections/` 下 Hero/Bill/Ledger/Rules 的 `.tsx` 与 `.module.css` 共 8 个文件 | 存档卡首屏（含像素头像与 hero-view-screenshots-mobile 等 testid）、VS 对战血条对账单、存档槽夜卡、像素说明书规则折叠 |
| `pixel-sheets` | `src/ui/sheets/` 下 `Sheets.module.css`、Evidence/NightDetail/Settings/ConfirmProvider/EvidenceImage 的 `.tsx` | 像素游戏对话框抽屉、红白机按键式快捷时间胶囊、固定浅像素底输入框（font-size 16px）、像素双人详情卡 |
| lead（主） | `tokens.css`、`fonts.css`、`PRODUCT.md`、`DESIGN.md`、`index.html`、`useTheme.ts`、`licenses/`、`README.md`、`Plan/`、`tests/pixel-style-audit.mjs` 及统一测试/构建/发布 | 合并、跑 `check:css`、单测/API/双设备 E2E/手机 E2E/对比度扫描/像素圆角阴影审计、真机截图审图、GitHub Pages 发布 |

## 三池门禁（PLAN-GATE）
- A 池：A1 需求→步骤见上表 ☑；A2 出口含 PNG 审图与 CSS 计算样式断言（border-radius=0、blur=0）☑；A3 无新 npm 依赖，字体已下载到项目内 ☑；A4 风险（测试文案变化、深色系撞色）已通过保留 data-testid 与原有文案约束控制 ☑；A5 验证为 Vitest + Node API + Playwright 多套件 ☑；A6 Git 提交可回滚 ☑；A7 分批：4 agent 并发但文件互斥，lead 合并后统一验证 ☑；A8–A13 沿用现有安全输入边界与公开文件 token 泄露扫描 ☑。
- B 池：B1 N/A（不改库结构）；B2 新增字体文件已本地校验许可证为 SIL OFL 1.1 ☑；B8 禁止 `init-cloud --force`（线上已有真实记录）☑；其余沿用既有测试矩阵。
- C 池：并发 agent 各自只写自己 scope；lead 等全部完成后再统一 build 与回归测试，避免半改状态误判。
