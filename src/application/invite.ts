const TOKEN_RE = /^[A-Za-z0-9_-]{20,200}$/;

export function isPlausibleInviteToken(value: unknown): value is string {
  return typeof value === 'string' && TOKEN_RE.test(value);
}

function tokenFromUrl(url: URL): string | null {
  const hash = url.hash.startsWith('#') ? url.hash.slice(1) : url.hash;
  const hashParams = new URLSearchParams(hash);
  const fromHash = hashParams.get('k') || hashParams.get('token');
  const fromQuery = url.searchParams.get('k') || url.searchParams.get('token');
  const candidate = fromHash || fromQuery || '';
  return TOKEN_RE.test(candidate) ? candidate : null;
}

/**
 * 邀请凭证可以是一整条链接（#k=token）、带 query 的链接，或 token 本身。
 * 解析失败一律返回 null，不把用户的原始输入发到网络上。
 */
export function extractInviteToken(input: string): string | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (TOKEN_RE.test(trimmed)) return trimmed;
  try {
    const direct = tokenFromUrl(new URL(trimmed));
    if (direct) return direct;
  } catch {
    // 不是完整 URL，继续尝试从聊天文字里捞链接。
  }
  // 聊天软件常把链接包在文字里：取第一个 http(s) 片段再试一次。
  const match = /https?:\/\/[^\s<>"']+/i.exec(trimmed);
  if (!match) return null;
  try {
    return tokenFromUrl(new URL(match[0]));
  } catch {
    return null;
  }
}

export function extractTokenFromHash(hash: string): string | null {
  if (!hash) return null;
  const params = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  const token = params.get('k') || params.get('token') || '';
  return TOKEN_RE.test(token) ? token : null;
}

export function buildInviteUrl(currentHref: string, token: string): string {
  const base = currentHref.split('#')[0].split('?')[0];
  return `${base}#k=${token}`;
}

/** 256-bit 新邀请 token，由浏览器生成后才能安全地处理“轮换响应丢失”。 */
export function generateInviteToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
