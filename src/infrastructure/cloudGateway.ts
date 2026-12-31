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

const TIMEOUT_MESSAGE = '连接账本超时了，请检查网络后再试一次。';

function isAppErrorCode(value: unknown): value is AppErrorCode {
  return typeof value === 'string' && (ERROR_CODES as readonly string[]).includes(value);
}

function networkMessage(error: unknown): string {
  if (error instanceof DOMException && error.name === 'AbortError') {
    return TIMEOUT_MESSAGE;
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
  try {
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
      if (controller.signal.aborted) return fail('NETWORK', TIMEOUT_MESSAGE);
      return fail('NETWORK', networkMessage(error));
    }

    let payload: Record<string, unknown> | null = null;
    let bodyError: unknown = null;
    let bodyFailed = false;
    try {
      const parsed = await response.json();
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        payload = parsed as Record<string, unknown>;
      }
    } catch (error) {
      bodyFailed = true;
      bodyError = error;
    }

    if (bodyFailed) {
      // 超时必须覆盖完整响应体：头到了但 body 读不动，也按超时/网络错误返回。
      if (controller.signal.aborted) return fail('NETWORK', TIMEOUT_MESSAGE);
      if (!(bodyError instanceof SyntaxError)) return fail('NETWORK', networkMessage(bodyError));
    }

    if (!response.ok || payload?.ok === false) {
      const serverCode = payload?.code;
      const serverMessage = typeof payload?.error === 'string' ? payload.error : null;
      if (response.status === 401) {
        return fail('UNAUTHORIZED', '这张邀请函失效了。找对方要一张新的邀请链接，再回到 2 号桌。');
      }
      // 服务端细分错误码优先于 HTTP 状态：409 可能是 ROUND（已换周）而不是普通 CONFLICT，
      // 客户端要据此选择刷新与提示，不能一律改写成 CONFLICT。
      if (isAppErrorCode(serverCode)) {
        const fallback =
          serverCode === 'TOO_LARGE'
            ? '截图太大了，请换一张小一点的截图。'
            : serverCode === 'NOT_FOUND'
              ? '没有找到这条记录，可能已经被撤回了。'
              : serverCode === 'CONFLICT'
                ? '账本刚被对方更新了，已经刷新，请再试一次。'
                : '这次提交没有通过，请检查后再试。';
        return fail(serverCode, serverMessage ?? fallback);
      }
      if (response.status === 409) {
        return fail('CONFLICT', serverMessage ?? '账本刚被对方更新了，已经刷新，请再试一次。');
      }
      if (response.status === 413) {
        return fail('TOO_LARGE', serverMessage ?? '截图太大了，请换一张小一点的截图。');
      }
      if (response.status === 404) {
        return fail('NOT_FOUND', serverMessage ?? '没有找到这条记录，可能已经被撤回了。');
      }
      if (response.status === 400 && serverMessage) {
        return fail('VALIDATION', serverMessage);
      }
      return fail('SERVER', '账本服务暂时开小差，请稍后再试。');
    }

    if (!payload) {
      return fail('SERVER', '账本返回了看不懂的内容，请稍后再试。');
    }
    return ok(payload as T);
  } finally {
    clearTimeout(timer);
  }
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

export interface CloudGatewayTimeouts {
  getState?: number;
  submitEvidence?: number;
  deleteEvidence?: number;
  updateEvidenceTime?: number;
  startNewRound?: number;
  play?: number;
  rotateInvite?: number;
  getEvidenceUrl?: number;
}

export interface CloudGatewayOptions {
  /** 测试可注入更短的超时预算；生产使用默认值。 */
  readonly timeouts?: CloudGatewayTimeouts;
}

const DEFAULT_TIMEOUTS: Required<CloudGatewayTimeouts> = {
  getState: 15_000,
  submitEvidence: 45_000,
  deleteEvidence: 25_000,
  updateEvidenceTime: 20_000,
  startNewRound: 25_000,
  play: 20_000,
  rotateInvite: 25_000,
  getEvidenceUrl: 20_000,
};

export function createCloudGateway(apiBase = API_BASE, options: CloudGatewayOptions = {}): LedgerGateway {
  const base = apiBase.replace(/\/+$/, '');
  const timeoutMs = (method: keyof CloudGatewayTimeouts): number =>
    options.timeouts?.[method] ?? DEFAULT_TIMEOUTS[method];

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
      return stateRequest(token, '/api/state', { timeoutMs: timeoutMs('getState') });
    },

    submitEvidence(token: string, input: EvidenceUpload): Promise<Result<RemoteSnapshot>> {
      // 截图可选：忘记截图时走 JSON 文本请求，只提交入睡时间；有图仍走二进制以避开 100KB 文本上限。
      if (!input.image) {
        return stateRequest(token, '/api/evidence', {
          method: 'POST',
          timeoutMs: timeoutMs('submitEvidence'),
          body: {
            roundId: input.roundId,
            playerId: input.playerId,
            nightDate: input.nightDate,
            clock: input.clock,
          },
        });
      }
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
        timeoutMs: timeoutMs('submitEvidence'),
        rawBody: new Blob([input.image.bytes], { type: 'image/jpeg' }),
        rawContentType: 'image/jpeg',
      });
    },

    deleteEvidence(
      token: string,
      input: { playerId: PlayerId; nightDate: string; baseRev: number },
    ): Promise<Result<RemoteSnapshot>> {
      return stateRequest(token, '/api/delete', { method: 'POST', timeoutMs: timeoutMs('deleteEvidence'), body: input });
    },

    updateEvidenceTime(
      token: string,
      input: { playerId: PlayerId; nightDate: string; clock: string; baseRev: number },
    ): Promise<Result<RemoteSnapshot>> {
      return stateRequest(token, '/api/update-time', { method: 'POST', timeoutMs: timeoutMs('updateEvidenceTime'), body: input });
    },

    startNewRound(token: string, baseRev: number): Promise<Result<RemoteSnapshot>> {
      return stateRequest(token, '/api/round/new', { method: 'POST', timeoutMs: timeoutMs('startNewRound'), body: { baseRev } });
    },

    play(token: string, input: PlayInput): Promise<Result<RemoteSnapshot>> {
      return stateRequest(token, '/api/play', { method: 'POST', timeoutMs: timeoutMs('play'), body: input });
    },

    async rotateInvite(
      token: string,
      baseRev: number,
      nextToken: string,
    ): Promise<Result<{ token: string; snapshot: RemoteSnapshot }>> {
      const response = await requestJson<Record<string, unknown>>(token, base, '/api/rotate', {
        method: 'POST',
        timeoutMs: timeoutMs('rotateInvite'),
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
        { timeoutMs: timeoutMs('getEvidenceUrl') },
      );
      if (!response.ok) return response;
      const { url, expiresIn } = response.value;
      if (
        typeof url !== 'string' ||
        url.trim().length === 0 ||
        typeof expiresIn !== 'number' ||
        !Number.isFinite(expiresIn) ||
        expiresIn <= 0
      ) {
        return fail('SERVER', '凭证图片地址暂时拿不到，请稍后再试。');
      }
      return ok({ url, expiresIn });
    },
  };
}
