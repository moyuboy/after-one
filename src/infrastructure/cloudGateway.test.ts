import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { createCloudGateway } from './cloudGateway';
import { makeLedger } from '../test/fixtures';

const TOKEN = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v';

function snapshotBody(rev = 4): Record<string, unknown> {
  return {
    ok: true,
    rev,
    updatedAt: '2026-12-25T00:00:00.000Z',
    data: makeLedger(),
  };
}

async function withDeadline<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      promise.catch(() => undefined);
      reject(new Error(`${label} 未在 ${ms}ms 内返回`));
    }, ms);
  });
  try {
    return await Promise.race([promise, deadline]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

describe('cloudGateway 请求超时覆盖整个响应体', () => {
  let server: Server;
  let baseUrl = '';
  const openSockets = new Set<Socket>();

  beforeAll(async () => {
    server = createServer((req, res) => {
      const url = req.url ?? '';
      if (url.startsWith('/ok/')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(snapshotBody()));
        return;
      }
      if (url.startsWith('/stall-headers/')) {
        // 不写状态行，也不结束响应。
        return;
      }
      if (url.startsWith('/stall-body/')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.write('{"ok":true,"rev":4');
        // 响应体停在一半，不结束响应。
        return;
      }
      if (url.startsWith('/round409/')) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: 'ROUND', error: '已进入新的一周，请刷新后交到当前这一周' }));
        return;
      }
      if (url.startsWith('/bad-url/')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, url: '   ', expiresIn: 600 }));
        return;
      }
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, code: 'NOT_FOUND', error: '未知测试路径' }));
    });
    server.on('connection', (socket) => {
      openSockets.add(socket);
      socket.on('close', () => openSockets.delete(socket));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    for (const socket of openSockets) socket.destroy();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('响应头一直不来：按时返回 NETWORK 超时', async () => {
    const gateway = createCloudGateway(`${baseUrl}/stall-headers`, { timeouts: { getState: 90 } });
    const started = Date.now();
    const result = await withDeadline(gateway.getState(TOKEN), 2500, 'stall-headers');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('NETWORK');
      expect(result.error.message).toContain('超时');
    }
    expect(Date.now() - started).toBeLessThan(1500);
  });

  it('响应头已到但响应体停滞：同样按超时返回 NETWORK，不永久挂起', async () => {
    const gateway = createCloudGateway(`${baseUrl}/stall-body`, { timeouts: { getState: 90 } });
    const started = Date.now();
    const result = await withDeadline(gateway.getState(TOKEN), 2500, 'stall-body');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('NETWORK');
      expect(result.error.message).toContain('超时');
    }
    expect(Date.now() - started).toBeLessThan(1500);
  });

  it('正常请求成功后在 finally 清除超时定时器，不产生迟到的 abort', async () => {
    const abortSpy = vi.spyOn(AbortController.prototype, 'abort');
    try {
      const gateway = createCloudGateway(`${baseUrl}/ok`, { timeouts: { getState: 90 } });
      const result = await withDeadline(gateway.getState(TOKEN), 2500, 'normal-ok');
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.rev).toBe(4);
        expect(result.value.data.rounds).toHaveLength(1);
      }
      await new Promise((resolve) => setTimeout(resolve, 180));
      expect(abortSpy).not.toHaveBeenCalled();
    } finally {
      abortSpy.mockRestore();
    }
  });

  it('HTTP 409 保留服务端 ROUND 细分，不一律改写成 CONFLICT', async () => {
    const gateway = createCloudGateway(`${baseUrl}/round409`, { timeouts: { getState: 500 } });
    const result = await withDeadline(gateway.getState(TOKEN), 2500, 'round409');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('ROUND');
      expect(result.error.message).toBe('已进入新的一周，请刷新后交到当前这一周');
    }
  });

  it('凭证原图链接为空字符串时按服务端错误处理，不返回坏地址', async () => {
    const gateway = createCloudGateway(`${baseUrl}/bad-url`, { timeouts: { getEvidenceUrl: 500 } });
    const result = await withDeadline(gateway.getEvidenceUrl(TOKEN, 'ev-1'), 2500, 'bad-url');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('SERVER');
  });
});
