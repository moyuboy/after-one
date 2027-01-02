import type { PlayerId } from '../../domain/model';
import { PixelMoyu, PixelOwen, type AvatarMood } from './PixelAvatars';

export interface PlayerAvatarProps {
  playerId: PlayerId;
  size?: number;
  mood?: AvatarMood;
  fitParent?: boolean;
  className?: string;
}

/** 按座位渲染摸鱼 / Owen 头像，消除各区块重复的 `playerId === 'moyu' ? PixelMoyu : PixelOwen` 分支。 */
export function PlayerAvatar({ playerId, size = 32, mood = 'normal', fitParent = false, className }: PlayerAvatarProps) {
  const props = { size, mood, fitParent, ...(className !== undefined ? { className } : {}) };
  return playerId === 'moyu' ? <PixelMoyu {...props} /> : <PixelOwen {...props} />;
}
