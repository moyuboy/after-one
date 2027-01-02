> 历史归档约定（像素风首轮改造时的临时分工说明，已完成；现行规范以 README.md、DESIGN.md 与 docs/EXTENDING.md 为准）。

# 像素风改造公共约定（所有 agent 必读，严格遵守）

## 背景
用户明确不喜欢上一版圆滑手绘风插画，要求**全站像素风（Pixel Art / 8-bit 16-bit 复古游戏机风格）**，且两人几乎都在 iPhone 上使用（手机端优先），已有「关灯（深色）/ 开灯（浅色）」双主题。
账本逻辑、规则、API、默认夜、只改时间、SheetHistory 等**业务逻辑一律不改**，本次只改视觉表现、像素图形组件与相关样式，以及因此需要同步的测试文案/选择器断言（测试语义不许缩水）。

## 像素铁律
1. **真像素**：所有人物、物品、图标用**整数网格 `<rect>` 像素块**绘制，`shapeRendering="crispEdges"`，禁止 `rx` 圆角、禁止贝塞尔曲线圆形头像、禁止手绘 doodle。
2. **硬边描边**：卡片/面板/按钮统一用 `border: 2px solid var(--ink)`（或 `3px solid var(--ink)`），**严禁 border-radius 圆角（一律 0，特殊胶囊也改成方角像素框）**，**严禁斜锯齿 clip-path**（旧的 `clip-path: var(--zigzag)` 全部删掉或设为 `clip-path: none`）。
3. **硬偏移阴影**：只用 `box-shadow: 4px 4px 0 var(--ink)`（或 `var(--pixel-shadow)`），**严禁带模糊半径的阴影**（`box-shadow` 第 3 参数必须是 0）；禁止 `filter: drop-shadow(...)`、`filter: blur(...)`、`backdrop-filter`。
4. **无平滑过渡**：交互反馈用 `transition: none` 或 `steps(2, end)`，按钮 `:active` 用 `transform: translate(2px, 2px)`（像按下红白机手柄按键，硬阴影缩成 `2px 2px 0`）。禁止 bounce/spring 曲线、禁止弹跳动效。`prefers-reduced-motion: reduce` 下所有动画关闭。
5. **像素字体**：`--font-display`、`--font-body`、`--font-mono` 均已指向 `'Fusion Pixel'`（已在 `src/styles/fonts.css` 注册）。**像素字体建议字号用 12px 的整数倍或接近值**（正文 12px~14px、标签 12px、标题 24px/28px/32px、小注释最小不小于 12px，保证凌晨可读；数字时钟可以用 32px~48px）。
6. **字体平滑关闭**：像素字必须加 `-webkit-font-smoothing: none`（或 `antialiased` 之外注意：像素字体推荐 `font-smooth: never; -webkit-font-smoothing: antialiased;` 实际上在 Safari/Chrome 下 `Fusion Pixel` 自带点阵轮廓，不加模糊阴影即可清晰）。图片像素画一律 `image-rendering: pixelated;`。
7. **色彩对比度**：必须同时适配 `:root`（浅色）与 `:root[data-theme='dark']`（深色）。所有色值优先用 `tokens.css` 的 CSS 变量（`--paper`, `--paper-2`, `--paper-3`, `--ink`, `--ink-soft`, `--red`, `--red-text`, `--yolk`, `--green`, `--brown`, `--dark-bg`, `--dark-ink`, `--surface-solid`, `--surface-tint`）。文字对比度浅底 ≥4.5:1、深底 ≥4.5:1；小票内部若固定浅纸底，则内部文字必须显式固定深墨色（如 `#261c18`）或局部覆盖变量，禁止深底上浅字或浅底上浅字。
8. **iOS 细节保持**：`input[type="date"]`、`input[type="time"]`、`.inviteInput`、`.copyInput` 在移动端 `font-size` 必须 ≥ 16px（16px 最接近像素字号，不会触发 iOS 自动放大），最小高度 ≥ 44px（按钮 ≥ 46px），抽屉 `position: sticky` 头/脚结构与 `data-testid` 不许删改。

## 跨组件共享资产（已建好，直接 import，不要修改这些文件）
- 像素图标：`import { IconSettings, IconClose, IconCamera, IconRefresh, IconCopy, IconCheck, IconTrash, IconArrowRight, IconArrowDown, IconExternal, IconClock, IconSeat, IconImage, IconHeart, IconStar, IconMoon, IconSun, IconCoin } from '../components/Icons'`（路径按目录深度调整；`IconHeart` 等新增图标由公共 agent 提供，签名均为 `{ size?: number }` + SVGProps，内部用 `shapeRendering="crispEdges"`）。
- 品牌像素 Logo：`Brand` 组件（同原路径 `../components/Brand`）已改为像素「01」卡带标。
- **像素小人组件 `src/ui/components/PixelAvatars.tsx`（由「像素素材」agent 新建，其它 agent 直接引用它的导出）**：
  - `export function PixelMoyu({ size = 96, className, mood }: { size?: number; className?: string; mood?: 'normal' | 'happy' | 'tired' | 'eating' })`：摸鱼像素胸像（用户提供立绘：**白毛银灰短发、细银框眼镜、眯眼比耶、深色棒球外套配灰卫衣**）。
  - `export function PixelOwen({ size = 96, className, mood }: { size?: number; className?: string; mood?: 'normal' | 'happy' | 'tired' | 'eating' })`：Owen 像素胸像（用户提供立绘：**黑短发、红棕鹿角发箍、黑方框眼镜、黑大衣配红格围巾与斜挎包**）。
  - `export function PixelDuoScene({ className, compact }: { className?: string; compact?: boolean })`：两个小人并肩围坐在小方木桌边吃夜宵的**完整像素场景插画**（默认宽 viewBox `320 200`，`width="100%"` 自适应，`shapeRendering="crispEdges"`，含 02 桌号牌、两碗冒热气的拉面、两杯热饮、台灯暖光、窗外夜景与东方明珠像素剪影、墙上指向 01:00 的像素挂钟）。
  - 如果你要用而文件还没出现，先把 `<PixelMoyu size={...}/>` 按上述签名写好，合并前公共素材 agent 会交付该文件，最后由我（lead）统一构建验证。

## 文件写入边界（严禁越界改别的 agent 的文件！）
每个 agent 只能改自己名下的文件，跨文件的公共类（如 `.btn`）在各自模块里覆盖或引用全局样式，不要擅自改 `tokens.css` / `global.css`（`global.css` 由全局样式 agent 独占）。
