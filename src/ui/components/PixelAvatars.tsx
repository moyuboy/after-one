import type { CSSProperties } from 'react';
import {
  DUO_FULL_SRC,
  MOYU_BUST_SRC,
  MOYU_FULL_SRC,
  OWEN_BUST_SRC,
  OWEN_FULL_SRC,
} from './pixelSpriteAssets';

/**
 * 立绘素材组件：统一使用用户提供的像素立绘（透明底 PNG data URL，内联以支持单文件离线）。
 * 角色归属（不可对调）：
 * - 摸鱼（moyu）= 白毛银灰短发、细银框眼镜、眯眼比耶、深蓝黑棒球外套
 * - Owen（owen）= 黑短发、红棕鹿角发箍、黑方框眼镜、黑大衣配红格围巾
 */
export type AvatarMood = 'normal' | 'happy' | 'tired' | 'eating';

export type PixelGrid = readonly string[];
export type PixelPalette = Readonly<Record<string, string>>;

export function gridToRects(
  rows: PixelGrid,
  palette: PixelPalette,
  scale = 1,
  ox = 0,
  oy = 0,
) {
  const rects: { key: string; x: number; y: number; w: number; h: number; fill: string }[] = [];
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y];
    let x = 0;
    while (x < row.length) {
      const ch = row[x];
      let end = x + 1;
      while (end < row.length && row[end] === ch) end++;
      const fill = palette[ch];
      if (ch !== '.' && ch !== ' ' && fill) {
        rects.push({ key: `${x}-${y}-${end - x}`, x: ox + x * scale, y: oy + y * scale, w: (end - x) * scale, h: scale, fill });
      }
      x = end;
    }
  }
  return rects;
}

function moodMotion(mood: AvatarMood | undefined): CSSProperties {
  // 只做不超出容器范围的轻微状态变化，禁止 translate 导致贴边裁切或比例变形
  if (mood === 'happy') return { transform: 'scale(1.03)' };
  return {};
}

function BustAvatar({
  src,
  size,
  className,
  mood = 'normal',
  fitParent = false,
}: {
  src: string;
  size: number;
  className?: string;
  mood?: AvatarMood;
  fitParent?: boolean;
}) {
  // 关键：外层固定尺寸、内层 SVG 严格跟随外层百分比尺寸（不受父容器 flex/grid 拉伸影响），
  // 当 fitParent=true（放在带固定宽高与 overflow:hidden 的相框里）时，外层 100% 填满父相框内容区，
  // 保证 SVG 永远与可见框等大，绝不再出现 64px 画塞进 52px 框被切掉一半的情况。
  const wrapStyle: CSSProperties = fitParent
    ? {
        position: 'relative',
        display: 'block',
        width: '100%',
        height: '100%',
        aspectRatio: '1 / 1',
        imageRendering: 'pixelated',
        overflow: 'hidden',
      }
    : {
        position: 'relative',
        display: 'inline-block',
        width: size,
        height: size,
        flex: '0 0 auto',
        aspectRatio: '1 / 1',
        verticalAlign: 'middle',
        imageRendering: 'pixelated',
        overflow: 'hidden',
      };
  return (
    <span className={className} style={wrapStyle}>
      <svg
        viewBox="0 0 40 40"
        width={size}
        height={size}
        aria-hidden="true"
        focusable="false"
        preserveAspectRatio="xMidYMid meet"
        style={{
          width: '100%',
          height: '100%',
          display: 'block',
          imageRendering: 'pixelated',
          ...moodMotion(mood),
        }}
      >
        <image href={src} x={0} y={0} width={40} height={40} preserveAspectRatio="none" style={{ imageRendering: 'pixelated' }} />
      </svg>
    </span>
  );
}

export function PixelMoyu({
  size = 96,
  className,
  mood = 'normal',
  fitParent = false,
}: {
  size?: number;
  className?: string;
  mood?: AvatarMood;
  fitParent?: boolean;
}) {
  return <BustAvatar src={MOYU_BUST_SRC} size={size} className={className} mood={mood} fitParent={fitParent} />;
}

export function PixelOwen({
  size = 96,
  className,
  mood = 'normal',
  fitParent = false,
}: {
  size?: number;
  className?: string;
  mood?: AvatarMood;
  fitParent?: boolean;
}) {
  return <BustAvatar src={OWEN_BUST_SRC} size={size} className={className} mood={mood} fitParent={fitParent} />;
}

export function PixelFullBody({
  player,
  size = 160,
  className,
}: {
  player: 'moyu' | 'owen';
  size?: number;
  className?: string;
}) {
  const src = player === 'moyu' ? MOYU_FULL_SRC : OWEN_FULL_SRC;
  const style: CSSProperties = {
    display: 'inline-flex',
    alignItems: 'flex-end',
    justifyContent: 'center',
    flex: '0 0 auto',
    height: size,
    maxHeight: '100%',
    maxWidth: '100%',
    lineHeight: 0,
    verticalAlign: 'bottom',
    imageRendering: 'pixelated',
  };
  return (
    <span className={className} style={style}>
      <img
        src={src}
        alt=""
        aria-hidden="true"
        draggable={false}
        style={{
          display: 'block',
          height: '100%',
          width: 'auto',
          maxWidth: '100%',
          objectFit: 'contain',
          imageRendering: 'pixelated',
        }}
      />
    </span>
  );
}

/** 像素拉面碗（利落的整数 <rect> 像素块） */
function RamenBowl({ x, y, accent }: { x: number; y: number; accent: string }) {
  return (
    <g>
      {/* 热气 */}
      <rect x={x + 12} y={y - 14} width={4} height={4} fill="#fff4d4" opacity={0.55} />
      <rect x={x + 10} y={y - 18} width={4} height={4} fill="#fff4d4" opacity={0.45} />
      <rect x={x + 22} y={y - 12} width={4} height={4} fill="#fff4d4" opacity={0.5} />
      <rect x={x + 24} y={y - 16} width={4} height={4} fill="#fff4d4" opacity={0.4} />
      {/* 碗底描边与碗身 */}
      <rect x={x + 8} y={y + 26} width={28} height={4} fill="#261c18" />
      <rect x={x + 6} y={y + 22} width={32} height={4} fill="#261c18" />
      <rect x={x + 4} y={y + 16} width={36} height={6} fill="#261c18" />
      <rect x={x} y={y + 4} width={44} height={12} fill="#261c18" />
      <rect x={x + 2} y={y + 6} width={40} height={8} fill={accent} />
      <rect x={x + 6} y={y + 14} width={32} height={6} fill={accent} />
      <rect x={x + 8} y={y + 20} width={28} height={4} fill={accent} />
      <rect x={x + 11} y={y + 24} width={22} height={2} fill={accent} />
      {/* 碗沿高光与面条 */}
      <rect x={x + 4} y={y + 6} width={36} height={2} fill="#fff9eb" />
      <rect x={x + 8} y={y + 8} width={12} height={3} fill="#ffd964" />
      <rect x={x + 22} y={y + 8} width={10} height={3} fill="#ffe599" />
      <rect x={x + 12} y={y + 11} width={14} height={2} fill="#f5b942" />
      {/* 碗身小横纹 */}
      <rect x={x + 10} y={y + 15} width={24} height={2} fill="#fff4d4" opacity={0.85} />
    </g>
  );
}

export function PixelDuoScene({ className, compact = false }: { className?: string; compact?: boolean }) {
  const svgStyle: CSSProperties = {
    display: 'block',
    width: '100%',
    height: 'auto',
    imageRendering: 'pixelated',
    backgroundColor: '#1d1b2e',
    boxSizing: 'border-box',
  };

  // viewBox 统一 320×200：DUO 立绘 88×88 按 1.8 倍整数像素缩放为 158.4×158.4，
  // 占画面高度约 79%（78%~85% 区间），鹿角顶 y=20、脚底 y≈178，完整不裁切，保留左白毛摸鱼、右鹿角 Owen。
  const duoScale = 1.8;
  const duoSize = 88 * duoScale;
  const duoX = (320 - duoSize) / 2;
  const duoY = 20;

  const stars = [
    { x: 18, y: 22, s: 4 },
    { x: 44, y: 44, s: 3 },
    { x: 64, y: 18, s: 4 },
    { x: 82, y: 58, s: 3 },
    { x: 236, y: 24, s: 4 },
    { x: 258, y: 52, s: 3 },
    { x: 286, y: 30, s: 4 },
    { x: 298, y: 66, s: 3 },
  ];

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 320 200"
      width="100%"
      shapeRendering="crispEdges"
      className={className}
      style={svgStyle}
      role="img"
      aria-label="摸鱼和 Owen 围坐在 2 号桌"
      data-compact={compact ? 'true' : undefined}
    >
      {/* 夜空渐变底 */}
      <defs>
        <linearGradient id="after-one-duo-night" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#17162a" />
          <stop offset="100%" stopColor="#252344" />
        </linearGradient>
      </defs>
      <rect x={0} y={0} width={320} height={200} fill="url(#after-one-duo-night)" />
      <rect x={2} y={2} width={316} height={156} fill="#1d1b2e" />

      {/* 像素窗框与窗内夜色（左右两扇，中间留给灯带与人物） */}
      <g>
        {/* 左窗 */}
        <rect x={12} y={22} width={74} height={110} fill="#0f0e1e" />
        <rect x={16} y={26} width={66} height={102} fill="#191830" />
        <rect x={47} y={26} width={4} height={102} fill="#3d3352" />
        <rect x={16} y={70} width={66} height={4} fill="#3d3352" />
        <rect x={12} y={128} width={74} height={4} fill="#5a3d2e" />
        {/* 左窗远景楼影 */}
        <rect x={18} y={102} width={14} height={26} fill="#242242" />
        <rect x={34} y={94} width={12} height={34} fill="#2b284f" />
        <rect x={52} y={106} width={12} height={22} fill="#242242" />
        <rect x={66} y={98} width={14} height={30} fill="#2b284f" />
        <rect x={36} y={98} width={3} height={3} fill="#ffd964" opacity={0.7} />
        <rect x={69} y={103} width={3} height={3} fill="#ffd964" opacity={0.65} />

        {/* 右窗 */}
        <rect x={234} y={22} width={74} height={110} fill="#0f0e1e" />
        <rect x={238} y={26} width={66} height={102} fill="#191830" />
        <rect x={269} y={26} width={4} height={102} fill="#3d3352" />
        <rect x={238} y={70} width={66} height={4} fill="#3d3352" />
        <rect x={234} y={128} width={74} height={4} fill="#5a3d2e" />
        {/* 右窗像素弯月与远楼 */}
        <rect x={280} y={36} width={8} height={4} fill="#ffe599" />
        <rect x={276} y={40} width={10} height={12} fill="#ffe599" />
        <rect x={280} y={52} width={8} height={4} fill="#ffe599" />
        <rect x={280} y={38} width={8} height={12} fill="#191830" />
        <rect x={240} y={100} width={16} height={28} fill="#242242" />
        <rect x={260} y={108} width={14} height={20} fill="#2b284f" />
        <rect x={278} y={96} width={22} height={32} fill="#242242" />
        <rect x={244} y={105} width={3} height={3} fill="#ffd964" opacity={0.65} />
        <rect x={284} y={102} width={3} height={3} fill="#ffd964" opacity={0.7} />
      </g>

      {/* 简单像素星星点 */}
      {stars.map((s, i) => (
        <rect key={`star-${i}`} x={s.x} y={s.y} width={s.s} height={s.s} fill={i % 2 === 0 ? '#ffe599' : '#fff4d4'} opacity={0.85} />
      ))}

      {/* 顶部暖黄灯带与吊灯 */}
      <rect x={88} y={0} width={4} height={12} fill="#4a3b32" />
      <rect x={228} y={0} width={4} height={12} fill="#4a3b32" />
      <rect x={84} y={10} width={152} height={6} fill="#261c18" />
      <rect x={88} y={11} width={144} height={3} fill="#ffd964" />
      <rect x={92} y={16} width={136} height={2} fill="#ffe599" opacity={0.35} />
      {/* 灯带柔光柱（硬边像素块，不模糊） */}
      <rect x={92} y={18} width={136} height={120} fill="#ffd964" opacity={0.04} />

      {/* 人物身后的矮护墙板/卡座靠背，强化围坐感 */}
      <rect x={2} y={132} width={316} height={26} fill="#2b2233" />
      <rect x={2} y={132} width={316} height={3} fill="#4a3440" />

      {/* 主角：用户双人立绘（左白毛摸鱼、右鹿角 Owen，1.8 倍等比放大） */}
      <image
        href={DUO_FULL_SRC}
        x={duoX}
        y={duoY}
        width={duoSize}
        height={duoSize}
        style={{ imageRendering: 'pixelated' }}
      />

      {/* 木质桌面（压在人物脚前，两碗面刚好摆上桌面） */}
      <rect x={0} y={156} width={320} height={44} fill="#7a4a2b" />
      <rect x={0} y={156} width={320} height={4} fill="#3b2318" />
      <rect x={0} y={160} width={320} height={6} fill="#b87e50" />
      <rect x={0} y={166} width={320} height={2} fill="#9c663d" />
      <rect x={0} y={178} width={320} height={2} fill="#94582e" />
      <rect x={0} y={192} width={320} height={8} fill="#5e3620" />
      <rect x={0} y={190} width={320} height={2} fill="#3b2318" />

      {/* 两碗像素拉面（放在左右人物身前桌面上） */}
      <RamenBowl x={76} y={146} accent="#d9412b" />
      <RamenBowl x={200} y={146} accent="#2f80ed" />

      {/* 两杯热饮 */}
      <g>
        <rect x={40} y={160} width={14} height={18} fill="#261c18" />
        <rect x={42} y={162} width={10} height={14} fill="#f4eadc" />
        <rect x={42} y={166} width={10} height={3} fill="#7a4a2b" />
        <rect x={266} y={160} width={14} height={18} fill="#261c18" />
        <rect x={268} y={162} width={10} height={14} fill="#f4eadc" />
        <rect x={268} y={166} width={10} height={3} fill="#7a4a2b" />
      </g>

      {/* 中间「02」小桌牌（置于两人中间偏下空隙前的桌面中央，不遮挡鹿角与脸） */}
      <g>
        <rect x={147} y={152} width={26} height={28} fill="#261c18" />
        <rect x={149} y={154} width={22} height={24} fill="#fff4d4" />
        <rect x={149} y={154} width={22} height={3} fill="#d9412b" />
        <rect x={152} y={180} width={16} height={3} fill="#261c18" />
        {/* 数字 0（空心像素环） */}
        <rect x={152} y={160} width={6} height={14} fill="#261c18" />
        <rect x={154} y={162} width={2} height={10} fill="#fff4d4" />
        {/* 数字 2 */}
        <rect x={160} y={160} width={7} height={2} fill="#261c18" />
        <rect x={165} y={162} width={2} height={3} fill="#261c18" />
        <rect x={160} y={165} width={7} height={2} fill="#261c18" />
        <rect x={160} y={167} width={2} height={3} fill="#261c18" />
        <rect x={160} y={170} width={7} height={2} fill="#261c18" />
      </g>
    </svg>
  );
}
