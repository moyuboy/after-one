import {
  fail,
  ok,
  type AppError,
  type AppErrorCode,
  type EvidenceUpload,
  type EvidenceUrl,
  type LedgerGateway,
  type PlayInput,
  type RemoteSnapshot,
  type Result,
} from '../application/ports';
import type { PlayerId } from '../domain/model';
import { parseLedgerDocument } from './schema';

export const DEFAULT_API_BASE =
  'https://cloud1-d1g9c82fbbbbd6406-1504393417.ap-shanghai.app.tcloudbase.com/after-one-api';

const ERROR_CODES: readonly AppErrorCode[] = [
  'VALIDATION',
  'VERSION',
  'UNAUTHORIZED',
  'CONFLICT',
  'NOT_FOUND',
  'FUTURE',
  'ROUND',
  'TOO_LARGE',
  'NETWORK',
  'SERVER',
  'INTERNAL',
];

interface RequestOptions {
  method?: 'GET' | 'POST';
  /** JSON 请求体。与 rawBody 互斥。 */
  body?: unknown;
  /** 二进制请求体（例如凭证截图 JPEG）。 */
  rawBody?: Blob;
  rawContentType?: string;
  timeoutMs?: number;
}

function resolveApiBase(): string {
  const fromEnv = (import.meta.env.VITE_API_BASE as string | undefined)?.trim();
  return (fromEnv || DEFAULT_API_BASE).replace(/\/+$/, '');
}

export const API_BASE = resolveApiBase();

function isAppErrorCode(value: unknown): value is AppErrorCode {
  return typeof value === 'string' && (ERROR_CODES as readonly string[]).includes(value);
}

function networkMessage(error: unknown): string {
  if (error instanceof DOMException && error.name === 'AbortError') {
    return '连接账本超时了，请检查网络后再试一次。';
  }
  return '现在连不上账本。请检查网络（或是否开了飞行模式），再试一次。';
}

async function requestJson<T>(
  token: string,
  apiBase: string,
  path: string,
  { method = 'GET', body, rawBody, rawContentType, timeoutMs = 20_000 }: RequestOptions = {},
): Promise<Result<T, AppError>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const contentType = rawBody
    ? rawContentType || 'application/octet-stream'
    : body === undefined
      ? null
      : 'application/json';
  let response: Response;
  try {
    response = await fetch(`${apiBase}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(contentType ? { 'Content-Type': contentType } : {}),
      },
      body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)),
      cache: 'no-store',
      signal: controller.signal,
    });
  } catch (error) {
    clearTimeout(timer);
    return fail('NETWORK', networkMessage(error));
  }
  clearTimeout(timer);

  let payload: Record<string, unknown> | null = null;
  try {
    const parsed = await response.json();
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      payload = parsed as Record<string, unknown>;
    }
  } catch {
    payload = null;
  }

  if (!response.ok || payload?.ok === false) {
    const serverCode = payload?.code;
    if (response.status === 401) {
      return fail('UNAUTHORIZED', '这张邀请函失效了。找对方要一张新的邀请链接，再回到 2 号桌。');
    }
    if (response.status === 409) {
      return fail('CONFLICT', typeof payload?.error === 'string' ? payload.error : '账本刚被对方更新了，已经刷新，请再试一次。');
    }
    if (response.status === 413 || serverCode === 'TOO_LARGE') {
      return fail('TOO_LARGE', typeof payload?.error === 'string' ? payload.error : '截图太大了，请换一张小一点的截图。');
    }
    if (response.status === 404 || serverCode === 'NOT_FOUND') {
      return fail('NOT_FOUND', typeof payload?.error === 'string' ? payload.error : '没有找到这条记录，可能已经被撤回了。');
    }
    if (isAppErrorCode(serverCode)) {
      return fail(serverCode, typeof payload?.error === 'string' ? payload.error : '这次提交没有通过，请检查后再试。');
    }
    if (response.status === 400 && typeof payload?.error === 'string') {
      return fail('VALIDATION', payload.error);
    }
    return fail('SERVER', '账本服务暂时开小差，请稍后再试。');
  }

  if (!payload) {
    return fail('SERVER', '账本返回了看不懂的内容，请稍后再试。');
  }
  return ok(payload as T);
}

function parseSnapshot(body: Record<string, unknown>): Result<RemoteSnapshot, AppError> {
  if (typeof body.rev !== 'number' || !Number.isInteger(body.rev) || body.rev < 1) {
    return fail('SERVER', '账本版本号异常，请稍后再试。');
  }
  if (typeof body.updatedAt !== 'string') {
    return fail('SERVER', '账本返回的时间异常，请稍后再试。');
  }
  if (body.serverNow !== undefined) {
    if (
      typeof body.serverNow !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(body.serverNow) ||
      Number.isNaN(Date.parse(body.serverNow)) ||
      new Date(body.serverNow).toISOString() !== body.serverNow
    ) {
      return fail('SERVER', '账本返回的时间异常，请稍后再试。');
    }
  }
  const parsed = parseLedgerDocument(body.data);
  if (!parsed.ok) {
    return fail('SERVER', `账本内容没有通过校验：${parsed.error.message}`);
  }
  return ok({
    rev: body.rev,
    updatedAt: body.updatedAt,
    ...(typeof body.serverNow === 'string' ? { serverNow: body.serverNow } : {}),
    data: parsed.value,
  });
}

export function createCloudGateway(apiBase = API_BASE): LedgerGateway {
  const base = apiBase.replace(/\/+$/, '');

  async function stateRequest(
    token: string,
    path: string,
    options: RequestOptions,
  ): Promise<Result<RemoteSnapshot, AppError>> {
    const response = await requestJson<Record<string, unknown>>(token, base, path, options);
    if (!response.ok) return response;
    return parseSnapshot(response.value);
  }

  return {
    getState(token: string): Promise<Result<RemoteSnapshot>> {
      return stateRequest(token, '/api/state', { timeoutMs: 15_000 });
    },

    submitEvidence(token: string, input: EvidenceUpload): Promise<Result<RemoteSnapshot>> {
      // 元数据放 query，图片走 image/jpeg 二进制体：CloudBase 网关对文本请求体限制 100KB，
      // 对非文本请求体放宽到 6MB，这样截图不用为了过网关而压成看不清的小图。
      const params = new URLSearchParams({
        roundId: input.roundId,
        playerId: input.playerId,
        nightDate: input.nightDate,
        clock: input.clock,
        width: String(input.image.width),
        height: String(input.image.height),
      });
      return stateRequest(token, `/api/evidence?${params.toString()}`, {
        method: 'POST',
        timeoutMs: 45_000,
        rawBody: new Blob([input.image.bytes], { type: 'image/jpeg' }),
        rawContentType: 'image/jpeg',
      });
    },

    deleteEvidence(
      token: string,
      input: { playerId: PlayerId; nightDate: string; baseRev: number },
    ): Promise<Result<RemoteSnapshot>> {
      return stateRequest(token, '/api/delete', { method: 'POST', timeoutMs: 25_000, body: input });
    },

    updateEvidenceTime(
      token: string,
      input: { playerId: PlayerId; nightDate: string; clock: string; baseRev: number },
    ): Promise<Result<RemoteSnapshot>> {
      return stateRequest(token, '/api/update-time', { method: 'POST', timeoutMs: 20_000, body: input });
    },

    startNewRound(token: string, baseRev: number): Promise<Result<RemoteSnapshot>> {
      return stateRequest(token, '/api/round/new', { method: 'POST', timeoutMs: 25_000, body: { baseRev } });
    },

    play(token: string, input: PlayInput): Promise<Result<RemoteSnapshot>> {
      return stateRequest(token, '/api/play', { method: 'POST', timeoutMs: 20_000, body: input });
    },

    async rotateInvite(
      token: string,
      baseRev: number,
      nextToken: string,
    ): Promise<Result<{ token: string; snapshot: RemoteSnapshot }>> {
      const response = await requestJson<Record<string, unknown>>(token, base, '/api/rotate', {
        method: 'POST',
        timeoutMs: 25_000,
        body: { baseRev, newToken: nextToken },
      });
      if (!response.ok) return response;
      const snapshot = parseSnapshot(response.value);
      if (!snapshot.ok) return snapshot;
      if (response.value.token !== nextToken) {
        return fail('SERVER', '新邀请链接生成异常，请稍后再试。');
      }
      return ok({ token: response.value.token, snapshot: snapshot.value });
    },

    async getEvidenceUrl(token: string, evidenceId: string): Promise<Result<EvidenceUrl>> {
      const response = await requestJson<Record<string, unknown>>(
        token,
        base,
        `/api/evidence-url?evidenceId=${encodeURIComponent(evidenceId)}`,
        { timeoutMs: 20_000 },
      );
      if (!response.ok) return response;
      if (typeof response.value.url !== 'string' || typeof response.value.expiresIn !== 'number') {
        return fail('SERVER', '凭证图片地址暂时拿不到，请稍后再试。');
      }
      return ok({ url: response.value.url, expiresIn: response.value.expiresIn });
    },
  };
}
