import type { CSSProperties } from 'react';
import {
  MOYU_PORT_SRC,
  OWEN_FROWN_SRC,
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
        viewBox="0 0 48 48"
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
        <image href={src} x={0} y={0} width={48} height={48} preserveAspectRatio="none" style={{ imageRendering: 'pixelated' }} />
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



/**
 * 双人合照框（以露出完整头部为准）：
 * 两个并排相框各放一张头肩胸像（MOYU_PORT_SRC / OWEN_PORT_SRC），完整露出鹿角/头发、脸和肩膀领口，
 * 下方配各自名字条；背景为简洁深靛蓝像素夜空 + 灯带与月亮点缀，干净整齐不再出现「截半个身子/切脚」的尴尬。
 */
/**
 * 双人合照框（以露出完整头部与肩膀为准）：
 * - 两个并排相框各放一张头肩胸像（MOYU_PORT_SRC / OWEN_PORT_SRC），完整露出鹿角/头发、脸和肩膀领口；
 * - 下方配各自名字条，中间留一枚 02 像素桌号徽章，干净整齐不再截半个身子或切脚。
 */
/**
 * 双人合照框（严格左右镜像对称 + 以露出完整头部与肩颈为准）：
 * - 左右相框宽高等大、距画布左右边缘与中线间距严格对称；
 * - 中间像素爱心精确位于画布中线 x=160；
 * - Owen 在合照中使用专属「皱眉撇嘴」表情，与摸鱼笑眯眯比耶形成反差萌；
 * - 不在图片角落叠任何标签，避免破坏对称（标题由外层居中文字呈现）。
 */
export function PixelDuoScene({ className, compact = false }: { className?: string; compact?: boolean }) {
  const svgStyle: CSSProperties = {
    display: 'block',
    width: '100%',
    height: 'auto',
    imageRendering: 'pixelated',
    backgroundColor: '#1d1b2e',
    boxSizing: 'border-box',
  };

  // 精确镜像几何：画布宽 320，中线 x=160
  // 左右相框外边各距画布边 22px：左边相框 x=22..136（宽 114），右边相框 x=184..298（宽 114），两侧与中线间距均为 24px
  const frameW = 114;
  const frameH = 122;
  const frameY = 10;
  const leftFrameX = 22;
  const rightFrameX = 320 - leftFrameX - frameW; // = 184，严格镜像
  const innerPad = 3;
  const portW = frameW - innerPad * 2;   // 108
  const portH = frameH - innerPad * 2;   // 116
  const totalH = frameY * 2 + frameH;    // 142，上下边距也对称（顶 10 底 10）

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={compact ? '12 0 296 142' : '0 0 320 142'}
      preserveAspectRatio="xMidYMid meet"
      width="100%"
      shapeRendering="crispEdges"
      className={className}
      style={svgStyle}
      role="img"
      aria-label="摸鱼和 Owen 的合照"
      data-compact={compact ? 'true' : undefined}
    >
      {/* 背景：纯色夜空 + 严格左右对称的顶部灯带与小星点 */}
      <rect x={0} y={0} width={320} height={totalH} fill="#1d1b2e" />
      <rect x={0} y={0} width={320} height={2} fill="#ffd964" />

      {/* 对称星点：左 x=10 ↔ 右 x=307；左 x=6 ↔ 右 x=312 */}
      <rect x={10} y={18} width={3} height={3} fill="#ffd964" opacity={0.75} />
      <rect x={307} y={18} width={3} height={3} fill="#ffd964" opacity={0.75} />
      <rect x={6} y={96} width={3} height={3} fill="#ffd964" opacity={0.5} />
      <rect x={311} y={96} width={3} height={3} fill="#ffd964" opacity={0.5} />

      {/* 左相框：摸鱼（浅薄荷米底） */}
      <rect x={leftFrameX} y={frameY} width={frameW} height={frameH} fill="#120f1f" />
      <rect x={leftFrameX + innerPad} y={frameY + innerPad} width={portW} height={portH} fill="#e6f3e4" />
      <image href={MOYU_PORT_SRC} x={leftFrameX + innerPad} y={frameY + innerPad} width={portW} height={portH} preserveAspectRatio="xMidYMax meet" style={{ imageRendering: 'pixelated' }} />

      {/* 右相框：Owen（皱眉撇嘴表情，浅暖米底） */}
      <rect x={rightFrameX} y={frameY} width={frameW} height={frameH} fill="#120f1f" />
      <rect x={rightFrameX + innerPad} y={frameY + innerPad} width={portW} height={portH} fill="#ffeed6" />
      <image href={OWEN_FROWN_SRC} x={rightFrameX + innerPad} y={frameY + innerPad} width={portW} height={portH} preserveAspectRatio="xMidYMax meet" style={{ imageRendering: 'pixelated' }} />

      {/* 中线爱心：以 x=160 为中心严格左右对称（左瓣 x150..155，右瓣 x165..170 对称） */}
      <g>
        {/* 左半瓣 */}
        <rect x={151} y={62} width={7} height={6} fill="#d9412b" />
        <rect x={148} y={67} width={12} height={6} fill="#d9412b" />
        <rect x={150} y={73} width={10} height={5} fill="#d9412b" />
        {/* 右半瓣（相对中线 x=160 镜像：x' = 320 - x - w） */}
        <rect x={162} y={62} width={7} height={6} fill="#d9412b" />
        <rect x={160} y={67} width={12} height={6} fill="#d9412b" />
        <rect x={160} y={73} width={10} height={5} fill="#d9412b" />
        <rect x={156} y={78} width={8} height={4} fill="#d9412b" />
        <rect x={158} y={82} width={4} height={3} fill="#d9412b" />
      </g>
    </svg>
  );
}
