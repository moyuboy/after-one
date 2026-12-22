import { describe, expect, it } from 'vitest';
import {
  buildInviteUrl,
  extractInviteToken,
  extractTokenFromHash,
  isPlausibleInviteToken,
} from './invite';

const TOKEN = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v';

describe('邀请函解析', () => {
  it('支持整条邀请链接、带文字的链接、query 与邀请码本身', () => {
    expect(extractInviteToken(TOKEN)).toBe(TOKEN);
    expect(extractInviteToken(`https://moyuboy.github.io/after-one/#k=${TOKEN}`)).toBe(TOKEN);
    expect(extractInviteToken(`快入座 https://moyuboy.github.io/after-one/#k=${TOKEN} 就等你`)).toBe(TOKEN);
    expect(extractInviteToken(`https://example.com/?k=${TOKEN}`)).toBe(TOKEN);
    expect(extractInviteToken(`  https://moyuboy.github.io/after-one/#token=${TOKEN}\n`)).toBe(TOKEN);
  });

  it('拒绝空串、短串、奇怪协议与无法解析的内容', () => {
    expect(extractInviteToken('')).toBeNull();
    expect(extractInviteToken('short')).toBeNull();
    expect(extractInviteToken('javascript:alert(1)')).toBeNull();
    expect(extractInviteToken(`https://example.com/#k=abc`)).toBeNull();
    expect(extractInviteToken('https://example.com/after-one/')).toBeNull();
    expect(isPlausibleInviteToken('a'.repeat(19))).toBe(false);
    expect(isPlausibleInviteToken('a'.repeat(20))).toBe(true);
  });

  it('从 location.hash 中提取，且只接受合法 token', () => {
    expect(extractTokenFromHash(`#k=${TOKEN}`)).toBe(TOKEN);
    expect(extractTokenFromHash('')).toBeNull();
    expect(extractTokenFromHash('#nothing')).toBeNull();
    expect(extractTokenFromHash('#k=bad token with spaces')).toBeNull();
  });

  it('生成邀请链接会去掉旧 fragment 与 query，不把其他参数带出去', () => {
    expect(buildInviteUrl(`https://moyuboy.github.io/after-one/?debug=1#old`, TOKEN)).toBe(
      `https://moyuboy.github.io/after-one/#k=${TOKEN}`,
    );
    expect(buildInviteUrl(`http://127.0.0.1:8788/#k=old`, TOKEN)).toBe(
      `http://127.0.0.1:8788/#k=${TOKEN}`,
    );
  });
});
