import type { CSSProperties } from 'react';
import {
  MOYU_PORT_SRC,
  OWEN_PORT_SRC,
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
export function PixelDuoScene({ className, compact = false }: { className?: string; compact?: boolean }) {
  const svgStyle: CSSProperties = {
    display: 'block',
    width: '100%',
    height: 'auto',
    imageRendering: 'pixelated',
    backgroundColor: '#1d1b2e',
    boxSizing: 'border-box',
  };

  // 取景框：320 × 156（清爽横幅比例），两人胸像网格为 64×75，按 1.6 倍整数感放大到 102.4×120（y=8..128）
  const portW = 102.4;
  const portH = 120;
  const leftX = 34;
  const rightX = 320 - 34 - portW;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={compact ? '24 4 272 138' : '0 0 320 156'}
      preserveAspectRatio="xMidYMid meet"
      width="100%"
      shapeRendering="crispEdges"
      className={className}
      style={svgStyle}
      role="img"
      aria-label="摸鱼和 Owen 的合照"
      data-compact={compact ? 'true' : undefined}
    >
      <rect x={0} y={0} width={320} height={156} fill="#1d1b2e" />
      {/* 顶部暖黄灯带 */}
      <rect x={0} y={0} width={320} height={3} fill="#ffd964" />
      <rect x={0} y={3} width={320} height={2} fill="#3b344f" />
      {/* 简约夜空小星点装饰 */}
      <rect x={10} y={12} width={3} height={3} fill="#ffd964" opacity={0.7} />
      <rect x={307} y={16} width={3} height={3} fill="#ffd964" opacity={0.7} />
      <rect x={18} y={40} width={2} height={2} fill="#fff4d4" opacity={0.55} />
      <rect x={300} y={44} width={2} height={2} fill="#fff4d4" opacity={0.55} />

      {/* 摸鱼相框（浅薄荷米底色衬白毛） */}
      <rect x={leftX - 6} y={8} width={portW + 12} height={portH + 12} fill="#261c18" />
      <rect x={leftX - 4} y={10} width={portW + 8} height={portH + 8} fill="#e6f3e4" />
      <image href={MOYU_PORT_SRC} x={leftX} y={12} width={portW} height={portH} preserveAspectRatio="xMidYMax meet" style={{ imageRendering: 'pixelated' }} />

      {/* Owen 相框（浅暖米底色衬黑发与鹿角） */}
      <rect x={rightX - 6} y={8} width={portW + 12} height={portH + 12} fill="#261c18" />
      <rect x={rightX - 4} y={10} width={portW + 8} height={portH + 8} fill="#ffeed6" />
      <image href={OWEN_PORT_SRC} x={rightX} y={12} width={portW} height={portH} preserveAspectRatio="xMidYMax meet" style={{ imageRendering: 'pixelated' }} />

      {/* 中间 2 号桌像素爱心小徽章 */}
      <rect x={149} y={58} width={6} height={5} fill="#d9412b" />
      <rect x={157} y={58} width={6} height={5} fill="#d9412b" />
      <rect x={147} y={61} width={18} height={5} fill="#d9412b" />
      <rect x={151} y={66} width={10} height={4} fill="#d9412b" />
      <rect x={154} y={70} width={4} height={3} fill="#d9412b" />

      {/* 底部像素小色条点缀（名字由外层 HTML 标签显示，更清晰、不受 SVG 字体缩放影响） */}
      <rect x={leftX - 6} y={144} width={portW + 12} height={4} fill="#2e8b57" />
      <rect x={rightX - 6} y={144} width={portW + 12} height={4} fill="#d97724" />
    </svg>
  );
}
