import { useMemo } from 'react';
import type { CSSProperties } from 'react';

/**
 * 像素人物与双人夜宵场景：全部由「字符像素矩阵 PixelGrid + 调色板 + gridToRects 水平连续合并」生成。
 * 每一个像素都是整数坐标正方形，外层 <svg shapeRendering="crispEdges">，放大任意倍零抗锯齿毛边。
 * 字符 '.' 统一代表透明像素。
 */
export type PixelGrid = readonly string[];
export type PixelPalette = Readonly<Record<string, string>>;
export type AvatarMood = 'normal' | 'happy' | 'tired' | 'eating';

interface RectSpec {
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fill: string;
}

/** 纯函数：遍历 PixelGrid，将水平方向连续相同颜色字符合并为一个 width=len、height=scale 的矩形 */
export function gridToRects(
  rows: PixelGrid,
  palette: PixelPalette,
  scale = 1,
  ox = 0,
  oy = 0,
): RectSpec[] {
  const rects: RectSpec[] = [];
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y];
    let x = 0;
    while (x < row.length) {
      const ch = row[x];
      let end = x + 1;
      while (end < row.length && row[end] === ch) end++;
      const fill = palette[ch];
      if (ch !== '.' && ch !== ' ' && fill) {
        rects.push({
          key: `${x}-${y}-${end - x}`,
          x: ox + x * scale,
          y: oy + y * scale,
          w: (end - x) * scale,
          h: scale,
          fill,
        });
      }
      x = end;
    }
  }
  return rects;
}

// ===================== 摸鱼 PixelMoyu（36×36 字符矩阵） =====================

const MOYU_PALETTE: PixelPalette = {
  k: '#261c18',
  w: '#ffffff',
  s: '#ffe3cd',
  S: '#f0c3a5',
  n: '#e0a184',
  p: '#ffaab4',
  t: '#ff8fa3',
  m: '#9c2b36',
  D: '#6b3f2e',
  "~": '#cdeaf5',
  h: '#5a3825',
  H: '#7e5135',
  d: '#3b2317',
  b: '#b5906a',
  r: '#8b2635',
  R: '#ab3a4d',
  q: '#641824',
  f: '#f4eadc',
  F: '#d8c6ad',
  c: '#2d2a30',
  C: '#47434f',
  L: '#1d1b21',
};

// h 深棕主发、H 头发高光、d 发丝暗部；s/S 肤色；k 黑半框眉线上框、b #b5906a 浅金棕细下框；~ 镜片浅蓝反光；
// r/R/q 酒红围巾、f/F 米白围巾；c/C 黑色大衣翻领；p 腮红。
const MOYU_GRIDS: Readonly<Record<AvatarMood, PixelGrid>> = {
    normal: [
    "....................kkk.............",
    "..............kkkkkkhhhk............",
    "...........kkkhhhhhhhhhhkkk.........",
    ".........kkhhhhhhhhhhhhhhhhkk.......",
    ".......kkhhhHHHHhhhhhhhhhhhhhk......",
    "......khhhhHHHHHhhhhhhhdhhhhhhk.....",
    ".....khhhhHHHhhhhhhhhhdhdhhhhhhk....",
    "....khhhhhhhhhhhhhhhhhdhdhhhhhhk....",
    "....khhhhHHHhhhhhhhhhdhdhhhhhhhhk...",
    "....khhhHHhhdhhhhhhhdhdhhhhhhhhhk...",
    "....khhhhhhhhhdhhhhdhdhhhhhhhhhhk...",
    "....khhhhhhhhhhhhhhhhhhhhhhhhhhk....",
    "....hhhhhhhhhhhhhhhhhhhhhhhhhhhh....",
    "....hhhhddhhhddhhhhhddhhhhddhhhh....",
    "....hhsssssDDDDssssssDDDDssssshh....",
    ".....hhkkkkkkkkBBBBBBkkkkkkkkhh.....",
    "....khhkkkkkkkkkkkkkkkkkkkkkkhhk....",
    "....khhhkkkkkkksssssskkkkkkkhhhk....",
    "....khhhkkswkksbbssbbswkkskkhhhk....",
    "....kkkkkkskkksbssssbskkkskkkkkk....",
    "......sskkskkDsbssssbskkDskkss......",
    "......kkkbbbbbbbssssbbbbbbbkkk......",
    "........kspppssssnssssspppsk........",
    "........kssssssskssksssssssk........",
    "........ksssssssskkssssssssk........",
    ".........kSSSSSSSSSSSSSSSSk.........",
    "........kkkkkkkkkkkkkkkkkkkk........",
    "..kkkkkkkqqqqqqqqqqqqqqqqqqkkkkkkk..",
    "..kckCCkkRRRRRRRRRRRRRRRRRRkCkccck..",
    "..kckCCCkffffffffffffffFFFFkCCkcck..",
    "..kcckCCkffffffffffffffFFFFkCkccck..",
    "..kccckkkqkkkkkkkqqqqqqqqqqkkcccck..",
    "..kccccccckFffffkcccccccccccccccck..",
    "..kccccccckFffffkcccccccccccccccck..",
    "..kccccccckrrrrrkcccccccccccccccck..",
    "..kccccccckFffffkcccccccccccccccck..",
  ],   happy: [
    "....................kkk.............",
    "..............kkkkkkhhhk............",
    "...........kkkhhhhhhhhhhkkk.........",
    ".........kkhhhhhhhhhhhhhhhhkk.......",
    ".......kkhhhHHHHhhhhhhhhhhhhhk......",
    "......khhhhHHHHHhhhhhhhdhhhhhhk.....",
    ".....khhhhHHHhhhhhhhhhdhdhhhhhhk....",
    "....khhhhhhhhhhhhhhhhhdhdhhhhhhk....",
    "....khhhhHHHhhhhhhhhhdhdhhhhhhhhk...",
    "....khhhHHhhdhhhhhhhdhdhhhhhhhhhk...",
    "....khhhhhhhhhdhhhhdhdhhhhhhhhhhk...",
    "....khhhhhhhhhhhhhhhhhhhhhhhhhhk....",
    "....hhhhhhhhhhhhhhhhhhhhhhhhhhhh....",
    "....hhhhddhhhddhhhhhddhhhhddhhhh....",
    "....hhsssssDDDDssssssDDDDssssshh....",
    ".....hhkkkkkkkkBBBBBBkkkkkkkkhh.....",
    "....khhkkkkkkkkkkkkkkkkkkkkkkhhk....",
    "....khhhkkkkkkksssssskkkkkkkhhhk....",
    "....khhhkksskssbbssbbssksskkhhhk....",
    "....kkkkkksksksbssssbskskskkkkkk....",
    "......sskksksksbssssbskskskkss......",
    "......kkkbbbbbbbssssbbbbbbbkkk......",
    "........kspppssssnssssspppsk........",
    "........ksspsssksssksssspssk........",
    "........kssssssskkkssssssssk........",
    ".........kSSSSSSSSSSSSSSSSk.........",
    "........kkkkkkkkkkkkkkkkkkkk........",
    "..kkkkkkkqqqqqqqqqqqqqqqqqqkkkkkkk..",
    "..kckCCkkRRRRRRRRRRRRRRRRRRkCkccck..",
    "..kckCCCkffffffffffffffFFFFkCCkcck..",
    "..kcckCCkffffffffffffffFFFFkCkccck..",
    "..kccckkkqkkkkkkkqqqqqqqqqqkkcccck..",
    "..kccccccckFffffkcccccccccccccccck..",
    "..kccccccckFffffkcccccccccccccccck..",
    "..kccccccckrrrrrkcccccccccccccccck..",
    "..kccccccckFffffkcccccccccccccccck..",
  ],   tired: [
    "....................kkk.............",
    "..............kkkkkkhhhk............",
    "...........kkkhhhhhhhhhhkkk.........",
    ".........kkhhhhhhhhhhhhhhhhkk.......",
    ".......kkhhhHHHHhhhhhhhhhhhhhk......",
    "......khhhhHHHHHhhhhhhhdhhhhhhk.....",
    ".....khhhhHHHhhhhhhhhhdhdhhhhhhk....",
    "....khhhhhhhhhhhhhhhhhdhdhhhhhhk....",
    "....khhhhHHHhhhhhhhhhdhdhhhhhhhhk...",
    "....khhhHHhhdhhhhhhhdhdhhhhhhhhhk...",
    "....khhhhhhhhhdhhhhdhdhhhhhhhhhhk...",
    "....khhhhhhhhhhhhhhhhhhhhhhhhhhk....",
    "....hhhhhhhhhhhhhhhhhhhhhhhhhhhh....",
    "....hhhhddhhhddhhhhhddhhhhddhhhh....",
    "....hhsssssDDDDssssssDDDDssssshh....",
    ".....hhkkkkkkkkBBBBBBkkkkkkkkhh.....",
    "....khhkkkkkkkkkkkkkkkkkkkkkkhhk....",
    "....khhhkkkkkkksssssskkkkkkkhhhk....",
    "....khhhkksssssbbssbbssssskkhhhk....",
    "....kkkkkkskkksbssssbskkkskkkkkk....",
    "......sskksssssbssssbssssskkss......",
    "......kkkbbbbbbbssssbbbbbbbkkk......",
    "........kspppssssnssssspppsk........",
    "........kssssssskkkksssssssk........",
    "........kssssssssssssssssssk........",
    ".........kSSSSSSSSSSSSSSSSk.........",
    "........kkkkkkkkkkkkkkkkkkkk........",
    "..kkkkkkkqqqqqqqqqqqqqqqqqqkkkkkkk..",
    "..kckCCkkRRRRRRRRRRRRRRRRRRkCkccck..",
    "..kckCCCkffffffffffffffFFFFkCCkcck..",
    "..kcckCCkffffffffffffffFFFFkCkccck..",
    "..kccckkkqkkkkkkkqqqqqqqqqqkkcccck..",
    "..kccccccckFffffkcccccccccccccccck..",
    "..kccccccckFffffkcccccccccccccccck..",
    "..kccccccckrrrrrkcccccccccccccccck..",
    "..kccccccckFffffkcccccccccccccccck..",
  ],   eating: [
    "....................kkk.............",
    "..............kkkkkkhhhk............",
    "...........kkkhhhhhhhhhhkkk.........",
    ".........kkhhhhhhhhhhhhhhhhkk.......",
    ".......kkhhhHHHHhhhhhhhhhhhhhk......",
    "......khhhhHHHHHhhhhhhhdhhhhhhk.....",
    ".....khhhhHHHhhhhhhhhhdhdhhhhhhk....",
    "....khhhhhhhhhhhhhhhhhdhdhhhhhhk....",
    "....khhhhHHHhhhhhhhhhdhdhhhhhhhhk...",
    "....khhhHHhhdhhhhhhhdhdhhhhhhhhhk...",
    "....khhhhhhhhhdhhhhdhdhhhhhhhhhhk...",
    "....khhhhhhhhhhhhhhhhhhhhhhhhhhk....",
    "....hhhhhhhhhhhhhhhhhhhhhhhhhhhh....",
    "....hhhhddhhhddhhhhhddhhhhddhhhh....",
    "....hhsssssDDDDssssssDDDDssssshh....",
    ".....hhkkkkkkkkBBBBBBkkkkkkkkhh.....",
    "....khhkkkkkkkkkkkkkkkkkkkkkkhhk....",
    "....khhhkkkkkkksssssskkkkkkkhhhk....",
    "....khhhkkswkksbbssbbswkkskkhhhk....",
    "....kkkkkkskkksbssssbskkkskkkkkk....",
    "......sskkskkDsbssssbskkDskkss......",
    "......kkkbbbbbbbssssbbbbbbbkkk......",
    "........kspppssssnssssspppsk........",
    "........ksspsssskkkksssspssk........",
    "........kssssssskmmksssssssk........",
    ".........kSSSSSSSffSSSSSSSk.........",
    "........kkkkkkkkkkkkkkkkkkkk........",
    "..kkkkkkkqqqqqqqqqqqqqqqqqqkkkkkkk..",
    "..kckCCkkRRRRRRRRRRRRRRRRRRkCkccck..",
    "..kckCCCkffffffffffffffFFFFkCCkcck..",
    "..kcckCCkffffffffffffffFFFFkCkccck..",
    "..kccckkkqkkkkkkkqqqqqqqqqqkkcccck..",
    "..kccccccckFffffkcccccccccccccccck..",
    "..kccccccckFffffkcccccccccccccccck..",
    "..kccccccckrrrrrkcccccccccccccccck..",
    "..kccccccckFffffkcccccccccccccccck..",
  ], };

// ===================== Owen PixelOwen（36×36 字符矩阵） =====================

const OWEN_PALETTE: PixelPalette = {
  k: '#261c18',
  w: '#ffffff',
  s: '#ffe3cd',
  S: '#f0c3a5',
  n: '#e0a184',
  p: '#ffaab4',
  t: '#ff8fa3',
  m: '#9c2b36',
  D: '#6b4f4a',
  "~": '#cdeaf5',
  h: '#d5d9e3',
  H: '#f2f3f8',
  d: '#a8afbd',
  g: '#d4a348',
  G: '#f7d77e',
  v: '#22212a',
  V: '#3c3a49',
  j: '#3f5872',
  J: '#5d7c9b',
  q: '#2a3b4e',
  c: '#2b2422',
  C: '#4c3f38',
};

// h/H/d 银灰三色碎发（y 圆润头顶 + 偏右一撮小呆毛 + V 字碎刘海）；g/G 金框眼镜与金高光；
// v/V 黑色高领毛衣、j/J/q 深蓝灰牛仔外套、Z? 此处 c/C 为斜挎包带。
const OWEN_GRIDS: Readonly<Record<AvatarMood, PixelGrid>> = {
    normal: [
    "....................kHhk............",
    "..............kkkkkkHhhk............",
    "...........kkkhhhhhhhhhkkk..........",
    ".........kkhhhhhhhhhhhhhhhkk........",
    ".......kkhhhhHHHHHhhhhhhhhhhk.......",
    "......khhhhHHHHHhhdhhhhhhhhhhk......",
    ".....khhhHHHHHhhhhhdhhhhdhhhhhk.....",
    "....khhhhHHHhhhhhhhdhhhhdhhhhhhk....",
    "....khhhhhhhhhhhhhdhhhhdhhhhhhhk....",
    "....khhhhhhhhhhhhdhhhhdhhhdhhhhk....",
    "....khhhhhhhhhhhdhhhhdhhhdhhhhhk....",
    "...khhhhhhhhhddhhdhhdhhhhhhhhhhhk...",
    "...kdhhhkhHhhhHHhhhhhhhhhhhkhhhdk...",
    "...kdhhhkhhshhshhdshhsdhshhkhhhdk...",
    "...kdhhhkssshsssshssssshssskhhhdk...",
    "...kdhhhkssbbbbssssssbbbbsskhhhdk...",
    "...kdhhhksgGggssssssssgGggskhhhdk...",
    "...kdhhgggGwkkggggggggwkksggghhdk...",
    "...khhhhkgskkkgssssssgkkksgkhhhhk...",
    "...k..sSkgskkDgssssssgkkDsgkSs..k...",
    "......sskgssssgssssssgssssgkss......",
    "......kkksggggssssssssggggskkk......",
    "........kspppssssnssssspppsk........",
    "........kssssssskssksssssssk........",
    "........ksssssssskkssssssssk........",
    ".........kSSSSSSSSSSSSSSSSk.........",
    "..........kkkkkkkkkkkkkkkk..........",
    "..kkkkkkkkkkkvVvVvVvVvCckkkkkkkkkk..",
    "..kjkJJJjkjjvvvvvvvvvCcvjjkjJJJkjk..",
    "..kjkJJJJjkjkkkkkkkkCckkjkjJJJJkjk..",
    "..kjkJJJJJjkjjjjjjjCcjjkkjJJJJJkjk..",
    "..kqqkkkkkkkjjjjjjCcjkjqkkkkkkkqqk..",
    "..kqqqqqjjjjjjjjjCckkkkkjjjjjjjqqk..",
    "..kqqqJqjjJjjjjjCcjqkGGkjjjqqqjqqk..",
    "..kqqjjjjjjjjjjCcqqkkkkkjjjjjjjqqk..",
    "..kqqqqqqqqqqqCcqqkqqqqqqqqqqqqqqk..",
  ],   happy: [
    "....................kHhk............",
    "..............kkkkkkHhhk............",
    "...........kkkhhhhhhhhhkkk..........",
    ".........kkhhhhhhhhhhhhhhhkk........",
    ".......kkhhhhHHHHHhhhhhhhhhhk.......",
    "......khhhhHHHHHhhdhhhhhhhhhhk......",
    ".....khhhHHHHHhhhhhdhhhhdhhhhhk.....",
    "....khhhhHHHhhhhhhhdhhhhdhhhhhhk....",
    "....khhhhhhhhhhhhhdhhhhdhhhhhhhk....",
    "....khhhhhhhhhhhhdhhhhdhhhdhhhhk....",
    "....khhhhhhhhhhhdhhhhdhhhdhhhhhk....",
    "...khhhhhhhhhddhhdhhdhhhhhhhhhhhk...",
    "...kdhhhkhHhhhHHhhhhhhhhhhhkhhhdk...",
    "...kdhhhkhhshhshhdshhsdhshhkhhhdk...",
    "...kdhhhkssshsssshssssshssskhhhdk...",
    "...kdhhhkssbbbbssssssbbbbsskhhhdk...",
    "...kdhhhksgGggssssssssgGggskhhhdk...",
    "...kdhhgggGsksggggggggskssggghhdk...",
    "...khhhhkgskskgssssssgksksgkhhhhk...",
    "...k..sSkgskskgssssssgksksgkSs..k...",
    "......sskgssssgssssssgssssgkss......",
    "......kkksggggssssssssggggskkk......",
    "........kspppssssnssssspppsk........",
    "........ksspsssksssksssspssk........",
    "........kssssssskkkssssssssk........",
    ".........kSSSSSSSSSSSSSSSSk.........",
    "..........kkkkkkkkkkkkkkkk..........",
    "..kkkkkkkkkkkvVvVvVvVvCckkkkkkkkkk..",
    "..kjkJJJjkjjvvvvvvvvvCcvjjkjJJJkjk..",
    "..kjkJJJJjkjkkkkkkkkCckkjkjJJJJkjk..",
    "..kjkJJJJJjkjjjjjjjCcjjkkjJJJJJkjk..",
    "..kqqkkkkkkkjjjjjjCcjkjqkkkkkkkqqk..",
    "..kqqqqqjjjjjjjjjCckkkkkjjjjjjjqqk..",
    "..kqqqJqjjJjjjjjCcjqkGGkjjjqqqjqqk..",
    "..kqqjjjjjjjjjjCcqqkkkkkjjjjjjjqqk..",
    "..kqqqqqqqqqqqCcqqkqqqqqqqqqqqqqqk..",
  ],   tired: [
    "....................kHhk............",
    "..............kkkkkkHhhk............",
    "...........kkkhhhhhhhhhkkk..........",
    ".........kkhhhhhhhhhhhhhhhkk........",
    ".......kkhhhhHHHHHhhhhhhhhhhk.......",
    "......khhhhHHHHHhhdhhhhhhhhhhk......",
    ".....khhhHHHHHhhhhhdhhhhdhhhhhk.....",
    "....khhhhHHHhhhhhhhdhhhhdhhhhhhk....",
    "....khhhhhhhhhhhhhdhhhhdhhhhhhhk....",
    "....khhhhhhhhhhhhdhhhhdhhhdhhhhk....",
    "....khhhhhhhhhhhdhhhhdhhhdhhhhhk....",
    "...khhhhhhhhhddhhdhhdhhhhhhhhhhhk...",
    "...kdhhhkhHhhhHHhhhhhhhhhhhkhhhdk...",
    "...kdhhhkhhshhshhdshhsdhshhkhhhdk...",
    "...kdhhhkssshsssshssssshssskhhhdk...",
    "...kdhhhksssssssssssssssssskhhhdk...",
    "...kdhhhksgGggssssssssgGggskhhhdk...",
    "...kdhhgggGsssggggggggssssggghhdk...",
    "...khhhhkgskkkgssssssgkkksgkhhhhk...",
    "...k..sSkgssssgssssssgssssgkSs..k...",
    "......sskgssssgssssssgssssgkss......",
    "......kkksggggssssssssggggskkk......",
    "........kspppssssnssssspppsk........",
    "........kssssssskkkksssssssk........",
    "........kssssssssssssssssssk........",
    ".........kSSSSSSSSSSSSSSSSk.........",
    "..........kkkkkkkkkkkkkkkk..........",
    "..kkkkkkkkkkkvVvVvVvVvCckkkkkkkkkk..",
    "..kjkJJJjkjjvvvvvvvvvCcvjjkjJJJkjk..",
    "..kjkJJJJjkjkkkkkkkkCckkjkjJJJJkjk..",
    "..kjkJJJJJjkjjjjjjjCcjjkkjJJJJJkjk..",
    "..kqqkkkkkkkjjjjjjCcjkjqkkkkkkkqqk..",
    "..kqqqqqjjjjjjjjjCckkkkkjjjjjjjqqk..",
    "..kqqqJqjjJjjjjjCcjqkGGkjjjqqqjqqk..",
    "..kqqjjjjjjjjjjCcqqkkkkkjjjjjjjqqk..",
    "..kqqqqqqqqqqqCcqqkqqqqqqqqqqqqqqk..",
  ],   eating: [
    "....................kHhk............",
    "..............kkkkkkHhhk............",
    "...........kkkhhhhhhhhhkkk..........",
    ".........kkhhhhhhhhhhhhhhhkk........",
    ".......kkhhhhHHHHHhhhhhhhhhhk.......",
    "......khhhhHHHHHhhdhhhhhhhhhhk......",
    ".....khhhHHHHHhhhhhdhhhhdhhhhhk.....",
    "....khhhhHHHhhhhhhhdhhhhdhhhhhhk....",
    "....khhhhhhhhhhhhhdhhhhdhhhhhhhk....",
    "....khhhhhhhhhhhhdhhhhdhhhdhhhhk....",
    "....khhhhhhhhhhhdhhhhdhhhdhhhhhk....",
    "...khhhhhhhhhddhhdhhdhhhhhhhhhhhk...",
    "...kdhhhkhHhhhHHhhhhhhhhhhhkhhhdk...",
    "...kdhhhkhhshhshhdshhsdhshhkhhhdk...",
    "...kdhhhkssshsssshssssshssskhhhdk...",
    "...kdhhhkssbbbbssssssbbbbsskhhhdk...",
    "...kdhhhksgGggssssssssgGggskhhhdk...",
    "...kdhhgggGwkkggggggggwkksggghhdk...",
    "...khhhhkgskkkgssssssgkkksgkhhhhk...",
    "...k..sSkgskkDgssssssgkkDsgkSs..k...",
    "......sskgssssgssssssgssssgkss......",
    "......kkksggggssssssssggggskkk......",
    "........kspppssssnssssspppsk........",
    "........ksspsssskkkksssspssk........",
    "........kssssssskmmksssssssk........",
    ".........kSSSSSSSSSSSSSSSSk.........",
    "..........kkkkkkkkkkkkkkkk..........",
    "..kkkkkkkkkkkvVvVvVvVvCckkkkkkkkkk..",
    "..kjkJJJjkjjvvvvvvvvvCcvjjkjJJJkjk..",
    "..kjkJJJJjkjkkkkkkkkCckkjkjJJJJkjk..",
    "..kjkJJJJJjkjjjjjjjCcjjkkjJJJJJkjk..",
    "..kqqkkkkkkkjjjjjjCcjkjqkkkkkkkqqk..",
    "..kqqqqqjjjjjjjjjCckkkkkjjjjjjjqqk..",
    "..kqqqJqjjJjjjjjCcjqkGGkjjjqqqjqqk..",
    "..kqqjjjjjjjjjjCcqqkkkkkjjjjjjjqqk..",
    "..kqqqqqqqqqqqCcqqkqqqqqqqqqqqqqqk..",
  ], };

function AvatarSvg({ rows, palette, size, className }: { rows: PixelGrid; palette: PixelPalette; size: number; className?: string }) {
  const rects = useMemo(() => gridToRects(rows, palette), [rows, palette]);
  const style: CSSProperties = { imageRendering: 'pixelated', display: 'block' };
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 36 36"
      shapeRendering="crispEdges"
      className={className}
      style={style}
      aria-hidden="true"
      focusable={false}
    >
      {rects.map((r) => (
        <rect key={r.key} x={r.x} y={r.y} width={r.w} height={r.h} fill={r.fill} />
      ))}
    </svg>
  );
}

export function PixelMoyu({
  size = 96,
  className,
  mood = 'normal',
}: {
  size?: number;
  className?: string;
  mood?: AvatarMood;
}) {
  return <AvatarSvg rows={MOYU_GRIDS[mood] ?? MOYU_GRIDS.normal} palette={MOYU_PALETTE} size={size} className={className} />;
}

export function PixelOwen({
  size = 96,
  className,
  mood = 'normal',
}: {
  size?: number;
  className?: string;
  mood?: AvatarMood;
}) {
  return <AvatarSvg rows={OWEN_GRIDS[mood] ?? OWEN_GRIDS.normal} palette={OWEN_PALETTE} size={size} className={className} />;
}

// ===================== 双人夜宵场景 PixelDuoScene =====================
// 原生 160×100 字符像素矩阵（组件 viewBox 320×200，每像素 2×2），含 02 桌号牌、红蓝边拉面、两杯热饮、
// 暖黄吊灯、深夜窗景、月亮星星雪花、上海天际线与东方明珠像素剪影、像素挂钟指向 1 点（01:00）。

const SCENE_PALETTE: PixelPalette = {
  "1": "#b47640",
  "2": "#e2aa70",
  "3": "#94582e",
  "4": "#6d3f20",
  "5": "#c8508b",
  "6": "#f28ec2",
  "7": "#8e3368",
  "8": "#ffe599",
  "9": "#fff6cf",
  k: "#261c18",
  w: "#ffffff",
  s: "#ffe3cd",
  S: "#f0c3a5",
  n: "#e0a184",
  p: "#ffaab4",
  t: "#ff8fa3",
  m: "#9c2b36",
  D: "#6b3f2e",
  "~": "#d8ecff",
  h: "#5a3825",
  H: "#7e5135",
  d: "#3b2317",
  b: "#b5906a",
  r: "#8b2635",
  R: "#ab3a4d",
  q: "#641824",
  f: "#f4eadc",
  F: "#d8c6ad",
  c: "#2d2a30",
  C: "#47434f",
  L: "#1d1b21",
  z: "#6b4f4a",
  y: "#d5d9e3",
  Y: "#f2f3f8",
  u: "#a8afbd",
  g: "#d4a348",
  G: "#f7d77e",
  v: "#22212a",
  V: "#3c3a49",
  j: "#3f5872",
  J: "#5d7c9b",
  i: "#2a3b4e",
  Z: "#2b2422",
  e: "#4c3f38",
  W: "#52363e",
  I: "#432b32",
  X: "#2b1b1f",
  o: "#8a5634",
  O: "#b87e50",
  T: "#c98a52",
  a: "#1b1a33",
  A: "#2a2852",
  B: "#353364",
  N: "#232244",
  "*": "#ffd964",
  "!": "#fff7e8",
  "@": "#d9412b",
  "%": "#2f80ed",
  "^": "#f0b74d",
  "&": "#ffdf80",
  "(": "#ffb52e",
  ")": "#e89a86",
  "+": "#c46e5c",
  "=": "#4fa35a",
  ";": "#7fd17c",
  "?": "#263d2b",
  "/": "#b5653b",
  M: "#6aa86b",
  "[": "#d9703c",
  "]": "#4fa35a",
  "{": "#7ed17a",
  "}": "#2f7040",
  $: "#fff9e6",
  "#": "#ff9c2e",
};

const SCENE_GRID: PixelGrid = [

"kkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkk",
  "kWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWkkWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWk",
  "kWWWWWWWkWWWWWWWWWWWWWWWWWWWkWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWkkWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWk",
  "kWWWWWWWkWWWWWWWWWWWWWWWWWWWkWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWkkooooookkWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWk",
  "kWkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWkkOOooooooooooookkWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWk",
  "kWkoooookoooooooooooooooooookooookkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkOOOoooooooooooookkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkWWWWWWWWWWWWWWWWWWWk",
  "kIko!!!!!!!!!!!!!!!!!!!!!!!!!!!!okOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOkkOOOOOoooooooooooooookkOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOkkIIIIIIkkkkkkkIIIIIIk",
  "kWko!!!!@@@@@!!!!!@@@@@!!!!!!!!!okaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaakkOOOOOOooooooooooooooookkaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaokkWWWWkkkkkkkkkkkWWWWk",
  "kWko!!!@@!!!@@!!!@@!!!@@!!!!!!!!okaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaakkOOOOOOOoooooooooooooooookkaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaokkWWWkkk!!!k!!!kkkWWWk",
  "kWko!!!@@!!!@@!!!!!!!!@@!!!!!!!!okaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaakkOOOOOOOOooooooooooooooooookkaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaokkWWkk!!!!!k!!!!!kkWWk",
  "kWko!!!@@!!!@@!!!!!!!@@!!!!!!!!!okaaaaaaaaaaaaaaaaaaaaaaaaaaaaakkOOOOOOOOOOooooooooooooooooooookkaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaokkWkk!!!!!!k!!!!!!kkWk",
  "kWko!!!@@!!!@@!!!!!!@@!!!!!!!!!!okaaaaaaaaaaaaaa*aaaaaaaaaaaaakkOOOOOOOOOOOoooooooooooooooooooookkaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaokkWkk!!!!!!k!!k!!!kkWk",
  "kIko!!!@@!!!@@!!!!!@@!!!!!!!!!!!okaaaaaaaaaaaaaaaaaaaaaaaaaaakkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaokkkk!!!!!!!k!!k!!!!kkk",
  "kWko!!!@@!!!@@!!!!@@!!!!!!!!!!!!okaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa8888888888$$$$$$$$$$8888888888aaaaaaaaaaaaaaaaaaaaaaaaaaaaa8888aaaaaaaaaokkkk!!!!!!!k!k!!!!!kkk",
  "kWko!!!@@!!!@@!!!@@!!!!!!!!!!!!!okaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaOokaa$$******$$aaaaaaaaaaaaaaaaaaaaaaaaa*aaaaaaaaaaaa988888aaaaaaaaokkkk!!!!!!!kk!!!!!!kkk",
  "kWko!!!!@@@@@!!!!@@@@@@@!!!!!!!!okaaaaaaaaaaaaaaaaaa*aaaaaaaaaaaaaaaaaOokaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa*9*aaaaaaaaaa98888aaaaaaaaaaokkkkk!!!!!!@!!!!!!kkkk",
  "kWko!!!!!!!!!!!!!!!!!!!!!!!!!!!!okaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa*aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa8aaaaaaaaaaaokkkk!!!!!!!!!!!!!!!kkk",
  "kWko!!!!!!!!!!!!!!!!!!!!!!!!!!!!okaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaokkkk!!!!!!!!!!!!!!!kkk",
  "kIkoFFFFFFFFFFFFFFFFFFFFFFFFFFFFokaaaaaaaaaaaaaa*aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa*aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaokkkk!!!!!!!!!!!!!!!kkk",
  "kWkooooooooooooooooooooooooooooookaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaokkWkk!!!!!!!!!!!!!kkWk",
  "kWkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkk~aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa*aaaaaaaaaaaa8aaaaaaaaaaaokkWkk!!!!!!!!!!!!!kkWk",
  "kWWWWWWWWWWWWWWWWWWWkoaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa88aaaaaaaaaaokkWWkk!!!!!!!!!!!kkWWk",
  "kWWWWWWWWWWWWWWWWWWWkoaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa8888aaaaaaaaokkWWWkkk!!!k!!!kkkWWWk",
  "kWWWWWWWWWWWWWWWWWWWkoaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa888aaaaaaaaaokkWWWWkkkkkkkkkkkWWWWk",
  "kIIIIIIIIIIIIIIIIIIIkoaaaaaaaaaaaaaa*aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaokkIIIIIIkkkkkkkIIIIIIk",
  "kWWWWWWWWWWWWWWWWWWWkoaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaokkWWWWWWWWWWWWWWWWWWWk",
  "kWWWWWWWWWWWWWWWWWWWkoOOOOOOOOOOOOOOOOOOaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaOOOOOOOOOOOOOkkWWWWWWWWWWWWWWWWWWWk",
  "kWWWWWWWWWWWWWWWWWWWkoooooooooooooooooooaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaoooooooooooookkWWWWWWWWWWWWWWWWWWWk",
  "kWWWWWWWWWWWWWWWWWWWkoaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaokkWWWWWWWWWWWWWWWWWWWk",
  "kWWWWWWWWWWWWWWWWWWWkoaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaokkWWWWWWWWWWWWWWWWWWWk",
  "kIIIIIIIIIIIIIIIIIIIkoaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaokkIIIIIIIIIIIIIIIIIIIk",
  "kWWWWWWWWWWWWWWWWWWWkoaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa~~~aokkWWWWWWWWWWWWWWWWWWWk",
  "kWWWWWWWWWWWWWWWWWWWkoaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaokkWWWWWWWWWWWWWWWWWWWk",
  "kWWWWWWWWWWWWWWWWWWWkoaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaokkWWWWWWWWWWWWWWWWWWWk",
  "kWWWWWWWWWWWWWWWWWWWkoaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaNNNaaaaaaokkWWWWWWWWWWWWWWWWWWWk",
  "kWWWWWWWWWWWWWWWWWWWkoaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaNNNaaaaaaokkWWWWWWWWWWWWWWWWWWWk",
  "kIIIIIIIIIIIIIIIIIIIkoaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaNNNNNNNaaaaokkIIIIIIIIIIIIIIIIIIIk",
  "kWWWWWWWWWWWWWWWWWWWkoaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaNNNNNNNaaaaokkWWWWWWWWWWWWWWWWWWWk",
  "kWWWWWWWWWWWWWWWWWWWkoAAAAA~~~AAAAAAAAAAaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaANNNNNNNAAAAokkWWWWWWWWWWWWWWWWWWWk",
  "kWWWWWWWWWWWWWWWWWWWkoAAAAAAAAAAAAAAAAAAaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaANNNNNNNAAAAokkWWWWWWWWWWWWWWWWWWWk",
  "kWWWWWWWWWWWWWWWWWWWkoAAAAAAAAAAAAAAAAAAaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaANN8NNNNAAAAokkWWWWWWWWWWWWWWWWWWWk",
  "kWWWWWWWWWWWWWWWWWWWkoAAAAAAAAAAAAAAAAAAaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaANN8NNNNAAAAokkWWWWWWWWWWWWWWWWWWWk",
  "kIIIIIIIIIIIIIIIIIIIkoAAAAAAAAAAAAAAAAAAaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaANNNNNNNAAAAokkIIIIIIIIIIIIIIIIIIIk",
  "kWWWWWWWWWWWWWWWWWWWkoAAAAAAAAAAAAAA$ABBaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaANNNkkkkAAAAokkWWWWWWWWWWWWWWWWWWWk",
  "kWWWWWWWWWWWWWWWWWWWkoAAAAAAAA}{AAAA$ABBaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaANNk8888kAAAokkWWWWWWWWWWWWWWWWWWWk",
  "kWWWWWWWWWWWWWWWWWWWkoAAAAAA}{{}AAAAAABBaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaANk889988kAAokkWWWWWWWWWWWWWWWWWWWk",
  "kWWWWWWWWWWWWWWWWWWWkoBBBBB}{{}BB}$BAABBaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaANk899998kAAokkWWWWWWWWWWWWWWWWWWWk",
  "kWWWWWWWWWWWWWWWWWWWkoBBBBBB}BBB{{$BAABBaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaANk889988kAAokkWWWWWWWWWWWWWWWWWWWk",
  "kIIIIIIIIIIIIIIIIIIIkoBBB8BBB}{{}BB$AABBaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaANNk8888kAAAokkIIIIIIIIIIIIIIIIIIIk",
  "kWWWWWWWWWWWWWWWWWWWkoBBB8BkkkkkkkkkkkkkaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaANNNNkkNAAAAokkWWWWWWWWWWWWWWWWWWWk",
  "kWWWWWWWWWWWWWWWWWWWko$BBBBBOOOOOOk?$??kaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaANNNNkkNAA$AokkWWWWWWWWWWWWWWWWWWWk",
  "kWWWWWWWWWWWWWWWWWWWkoB$BBBB[[[[[[k?$??kaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaANNNNkkNA$AAokkWWWWWWWWWWWWWWWWWWWk",
  "kWWWWWWWWkkkkkkkkkkkkkkkkkkkkkkkkkk$???k!kk++$++kkkk!(!!k&kkkOoooksssskkkkkkkkkkkkkkkkkkkssssokkkOo????k!kk+++++kkkk!$!!kkkk$kkkkkkkkkkkkkkkkkkkkkkkkkkWWWWWWWWk",
  "kWWWWWWWWkT2222222222222$222222222k????k!22+)))+2222!!(!2&2&ooo222ssssk22kkkkkkkkkkkkkk2kssss2o2o2kOo?Ok!22+)))+2222!!(!222222222222222$2222222222222TkWWWWWWWWk",
  "kIIIIIIIIkTTTTTTTTTTTTTT$TTTTTTTTTk????kkkk+++++=kkkkkkk=&o&oTTTTTkkkkkTTk!!!!!!!!!!!!kTkkkkkTTTToo????oOkk+++++=kkkkkkk=kkkkTTTTTTTTTTT$TTTTTTTTTTTTTkIIIIIIIIk",
  "kWWWWWWWWkTTTTTTTTTTTTT$TTTTTTTTTk^^&^^&^^&^^&=^&^;&^^&^^O^o^^kTTTTTTTTTTk!@@@!!@@@!!!kTTTTTTTTTTk^oo^o&^oO^^&=^&^;&^^&^^&^^^^kTTTTTTTTT$TTTTTTT@@@TTTkWWWWWWWWk",
  "kWWWWWWWWkTTTTTTTTTTTTTTTTTTTTTTT!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!TTTTTTTTTTk!@!@!!!!@!!!kTTTTTTTTTT!!!!!!oo!!!!!!!!!!!!!!!!!!!!!!TTTTTTTTTTTTTTTTT@@@TTTkWWWWWWWWk",
  "kWWWWWWWWkTkkkkkkTTkkFF!FFkkTTTTTk@@@@@@@@@@@@@@@@@@@@@@@@@@@@kTTTTTTTTTTk!@!@!!@@@!!!kTTTTTTTTTTk%%%%%%%oo%%%%%%%%%%%%%%%%%%%kTTTTkkff!ffkkTTTkkkkkTTkWWWWWWWWk",
  "kWWWWWWWWkTk8888kTTkkkkkkkkkTTTTTT@@@@@@@@@@@@@@@@@@@@@@@@@@@@TTTTTTTTTTTk!@!@!!@!!!!!kTTTTTTTTTTT%%%%%%%%%%%%%%%%%%%%%%%%%%%%TTTTTkkkkkkkkkTTTk444kTTkWWWWWWWWk",
  "kWWWWWWWWkTk8#88kTTk/O/////kTTTTTT@@@@@@@@@@@@@@@@@@@@@@@@@@@@TTTTTTTTTTTk!@@@!!@@@!!!kTTTTTTTTTTT%%%%%%%%%%%%%%%%%%%%%%%%%%%%TTTTTkMOMMMMMkTTTk444kTTkWWWWWWWWk",
  "kIIIIIIIIkTk8988kTTk/O/////kkkkTTTTk@@@@@@@@@@@@@@@@@@@@@@@@kTTTTTTTTTTTTk!!!!!!!!!!!!kTTTTTTTTTTTTk%%%%%%%%%%%%%%%%%%%%%%%%kTTTkkkkMOMMMMMkTTTkfffkTTkIIIIIIIIk",
  "kWWWWWWWWkTk8888kTTk/O/////kkTkTTTTk@@@@@@@@@@@@@@@@@@@@@@@@kTTTTTTTTTTTTkkkkkkkkkkkkkkTTTTTTTTTTTTk%%%%%%%%%%%%%%%%%%%%%%%%kTTTkTkkMOMMMMMkTTTkfffkTTkWWWWWWWWk",
  "kWWWWWWWWkTk8888kTTk/O/////kkTkTTTTTkff!!!fffffffffffffffffkTTTTTTTTTTTkooooooooooooooookTTTTTTTTTTTkff!!!fffffffffffffffffkTTTTkTkkMOMMMMMkTTTk444kTTkWWWWWWWWk",
  "kWWWWWWWWkTk8888kTTk/O/////kkTkTTTTTkff!!!fffffffffffffffffkTTTTTTTTTTTkkkkkkkkkkkkkkkkkkTTTTTTTTTTTkff!!!fffffffffffffffffkTTTTkTkkMOMMMMMkTTTk444kTTkWWWWWWWWk",
  "kWWWWWWWWk1kkkkkk11k/O/////kkkk111111kf!!!ffffffffffffffffk111111111111111111111111111111111111111111kf!!!ffffffffffffffffk11111kkkkMOMMMMMk111kkkkk11kWWWWWWWWk",
  "kWWWWWWWWk111111111k///////k111111111kffffffffffffffffffffk111111111111111111111111111111111111111111kffffffffffffffffffffk11111111kMMMMMMMk1111111111kWWWWWWWWk",
  "kIIIIIIIIkkTTTTTTTTk///////kTTTTTTTTT3kffffffffffffffffffk3TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT3kffffffffffffffffffk3TTTTTTTTkMMMMMMMkTTTTTTTTTkkIIIIIIIIk",
  "kWWWWWWWWkk33333333kkkkkkkkk3333333333kffffffffffffffffffk33333333333343333333333333334333333333333333kffffffffffffffffffk333333333kkkkkkkkk333333333kkWWWWWWWWk",
  "kWWWWWWWWkk333333333334333333333333333433333333333333343333333333333334333333333333333433333333333333343333333333333334333333333333333433333333333333kkWWWWWWWWk",
  "kWWWWWWWWWW333333333334333333333333333433333333333333343333333333333334333333333333333433333333333333343333333333333334333333333333333433333333333333WWWWWWWWWWk",
  "kWWWWWWWWWW333333333334333333333333333433333333333333343333333333333334333333333333333433333333333333343333333333333334333333333333333433333333333333WWWWWWWWWWk",
  "kWWWWWWWWWW444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444WWWWWWWWWWk",
  "kIIIIIIIIIIIIIIIIIk4444kIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIk4444kIIIIIIIIIIIIIIIIIk",
  "kWWWWWWWWWWWWWWWWWk4444kWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWk4444kWWWWWWWWWWWWWWWWWk",
  "kOOOOOOOOOOOOOOOOOk4444kOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOk4444kOOOOOOOOOOOOOOOOOk",
  "koooooooooooooooook4444kooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooook4444koooooooooooooooook",
  "koooooooooooooooook4444kooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooook4444koooooooooooooooook",
  "k44444444444444444k4444k4444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444k4444k44444444444444444k",
  "k44444444444444444k4444k4444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444k4444k44444444444444444k",
  "k44444444444444444k4444k4444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444k4444k44444444444444444k",
  "k44444444444444444k4444k4444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444k4444k44444444444444444k",
  "k33333333333333333k4444k3333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333k4444k33333333333333333k",
  "k44444444444444444k4444k4444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444k4444k44444444444444444k",
  "k44444444444444444k4444k4444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444k4444k44444444444444444k",
  "k44444444444444444k4444k4444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444k4444k44444444444444444k",
  "k44444444444444444k4444k4444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444k4444k44444444444444444k",
  "k33333333333333333k4444k3333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333k4444k33333333333333333k",
  "k44444444444444444k4444k4444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444k4444k44444444444444444k",
  "k44444444444444444k4444k4444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444k4444k44444444444444444k",
  "k44444444444444444k444kkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkk444k44444444444444444k",
  "k44444444444444444k444k333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333333k444k44444444444444444k",
  "k33333333333333333k444kkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkk444k33333333333333333k",
  "k44444444444444444k4444k4444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444k4444k44444444444444444k",
  "k44444444444444444k4444k4444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444k4444k44444444444444444k",
  "k44444444444444444k4444k4444444444444444444444444444444ccck44ccck44444444444444444444444444444444fffk44fffk44444444444444444444444444444k4444k44444444444444444k",
  "k44444444444444444k4444k4444444444444444444444444444444ccck44ccck44444444444444444444444444444444fffk44fffk44444444444444444444444444444k4444k44444444444444444k",
  "k33333333333333333k4444k3333333333333333333333333333333kkkk33kkkk33333333333333333333333333333333kkkk33kkkk33333333333333333333333333333k4444k33333333333333333k",
  "k44444444444444444k4444k4444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444k4444k44444444444444444k",
  "k44444444444444444kkkkkk4444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444kkkkkk44444444444444444k",
  "kkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkk",
];

// 对齐像素网格的半透明暖光阶梯光束（画在人物与桌面上方形成温暖柔光，整数坐标零斜边）
interface LightBand { y: number; x: number; w: number; h: number; opacity: number }
const LIGHT_BANDS: readonly LightBand[] = Array.from({ length: 19 }, (_, i) => {
  const y = 14 + i * 2;
  const half = Math.round(13 + ((y - 14) / 37) * 28);
  return {
    y: y * 2,
    x: (80 - half) * 2,
    w: half * 4,
    h: 4,
    opacity: i % 2 === 0 ? 0.055 : 0.035,
  };
});

export function PixelDuoScene({ className, compact = false }: { className?: string; compact?: boolean }) {
  const rects = useMemo(() => gridToRects(SCENE_GRID, SCENE_PALETTE, 2, 0, 0), []);
  const style: CSSProperties = { imageRendering: 'pixelated', display: 'block', height: 'auto' };
  const viewBox = compact ? '16 10 288 180' : '0 0 320 200';
  // 头像原生 36×36 网格，按 scale(1.5) 映射到场景 SVG（每像素 3 SVG 单位，整数无半格）
  // 头像组件内部 SVG 自带 viewBox，外层用 <g transform> 平移后用像素矩阵 <rect> 渲染以保证零嵌套 viewBox 缩放误差
  const moyuRects = useMemo(() => gridToRects(MOYU_GRIDS.normal, MOYU_PALETTE, 1.5, 0, 0), []);
  const owenRects = useMemo(() => gridToRects(OWEN_GRIDS.normal, OWEN_PALETTE, 1.5, 0, 0), []);
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={viewBox}
      width="100%"
      shapeRendering="crispEdges"
      className={className}
      style={style}
      role="img"
      aria-label="摸鱼和 Owen 并肩坐在 2 号桌吃夜宵的像素场景"
    >
      {rects.map((r) => (
        <rect key={r.key} x={r.x} y={r.y} width={r.w} height={r.h} fill={r.fill} />
      ))}
      {/* 背景补层：夜窗里的月亮、像素星星、上海天际线与东方明珠（画在两人身后，不被人物遮挡层次混乱） */}
      <g shapeRendering="crispEdges">
        {/* 窗户横框补回（横穿两人身后上方） */}
        <rect x={44} y={38} width={232} height={4} fill="#6d3f20" />
        {/* 像素弯月（用整数矩形拼出 C 形缺口，悬在夜空中央不压窗框） */}
        <rect x={262} y={44} width={10} height={4} fill="#ffe599" />
        <rect x={258} y={48} width={12} height={4} fill="#ffe599" />
        <rect x={254} y={52} width={12} height={10} fill="#ffe599" />
        <rect x={258} y={62} width={12} height={4} fill="#ffe599" />
        <rect x={262} y={66} width={10} height={4} fill="#ffe599" />
        {/* 远景楼群 */}
        <rect x={52} y={88} width={20} height={22} fill="#1b1a33" />
        <rect x={76} y={80} width={16} height={30} fill="#232244" />
        <rect x={188} y={84} width={18} height={26} fill="#1b1a33" />
        <rect x={210} y={76} width={16} height={34} fill="#232244" />
        <rect x={232} y={90} width={24} height={20} fill="#1b1a33" />
        {/* 东方明珠电视塔（阶梯像素球体 + 尖顶） */}
        <rect x={222} y={62} width={2} height={50} fill="#6d3f20" />
        <rect x={221} y={70} width={4} height={12} fill="#8e3368" />
        <rect x={219} y={73} width={8} height={7} fill="#c8508b" />
        <rect x={220} y={74} width={5} height={4} fill="#f28ec2" />
        <rect x={217} y={90} width={12} height={12} fill="#8e3368" />
        <rect x={219} y={92} width={7} height={6} fill="#f28ec2" />
        {/* 楼窗微光 */}
        <rect x={56} y={92} width={3} height={3} fill="#ffe599" />
        <rect x={64} y={98} width={3} height={3} fill="#ffe599" />
        <rect x={192} y={88} width={3} height={3} fill="#ffe599" />
        <rect x={238} y={94} width={3} height={3} fill="#ffe599" />
      </g>
      {/* 吊灯吊杆（在灯罩上方 y=0..20 区域，不穿过灯罩） */}
      <rect x={158} y={0} width={5} height={20} fill="#6d3f20" />
      {/* 摸鱼：中心 x=104，顶部 y=46（宽 54 高 54，底边 y=100，刚好在碗口 y≈106 上方） */}
      <g transform="translate(77, 46)">
        {moyuRects.map((r) => (
          <rect key={'m-' + r.key} x={r.x} y={r.y} width={r.w} height={r.h} fill={r.fill} />
        ))}
      </g>
      {/* Owen：中心 x=166，与摸鱼肩膀轻挨 */}
      <g transform="translate(141, 46)">
        {owenRects.map((r) => (
          <rect key={'o-' + r.key} x={r.x} y={r.y} width={r.w} height={r.h} fill={r.fill} />
        ))}
      </g>
      {LIGHT_BANDS.map((b, i) => (
        <rect key={'l-' + i} x={b.x} y={b.y} width={b.w} height={b.h} fill="#ffd86b" opacity={b.opacity} />
      ))}
    </svg>
  );
}
