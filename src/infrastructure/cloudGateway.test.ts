import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { createCloudGateway } from './cloudGateway';
import { makeLedger, makeRound } from '../test/fixtures';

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
  const evidenceRequests: Array<{ url: string; contentType: string; body: Buffer }> = [];
  const playRequests: Array<{ url: string; contentType: string; body: Buffer }> = [];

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
      if (url.startsWith('/evidence/')) {
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
          evidenceRequests.push({
            url,
            contentType: String(req.headers['content-type'] || ''),
            body: Buffer.concat(chunks),
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(snapshotBody(5)));
        });
        return;
      }
      if (url.startsWith('/play/')) {
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
          playRequests.push({
            url,
            contentType: String(req.headers['content-type'] || ''),
            body: Buffer.concat(chunks),
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            ok: true,
            rev: 5,
            updatedAt: '2026-12-25T00:00:00.000Z',
            data: makeLedger({
              rounds: [makeRound({
                id: 'r1',
                number: 1,
                startNight: '2026-12-20',
                play: {
                  meal: {
                    redeemedAt: '2026-12-25T10:00:00.000Z',
                    redeemedBy: 'moyu',
                    restaurant: '海底捞',
                    dinedAt: '2026-12-25T19:30',
                  },
                },
              })],
            }),
          }));
        });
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

  it('无截图时 submitEvidence 发 JSON 正文且不带图片字段；有截图时仍走 image/jpeg 二进制体', async () => {
    evidenceRequests.length = 0;
    const gateway = createCloudGateway(`${baseUrl}/evidence`, { timeouts: { submitEvidence: 1000 } });
    const noPhoto = await withDeadline(gateway.submitEvidence(TOKEN, {
      roundId: 'r1', playerId: 'moyu', nightDate: '2026-12-23', clock: '00:40',
    }), 2500, 'evidence-text-only');
    expect(noPhoto.ok).toBe(true);
    expect(evidenceRequests).toHaveLength(1);
    expect(evidenceRequests[0].url).toBe('/evidence/api/evidence');
    expect(evidenceRequests[0].contentType).toBe('application/json');
    expect(JSON.parse(evidenceRequests[0].body.toString('utf8'))).toEqual({
      roundId: 'r1', playerId: 'moyu', nightDate: '2026-12-23', clock: '00:40',
    });

    const bytes = new Uint8Array([0xff, 0xd8, 1, 2, 3, 4, 0xff, 0xd9]);
    const withPhoto = await withDeadline(gateway.submitEvidence(TOKEN, {
      roundId: 'r1', playerId: 'moyu', nightDate: '2026-12-23', clock: '00:40',
      image: { bytes: bytes.buffer, width: 1170, height: 2532 },
    }), 2500, 'evidence-with-photo');
    expect(withPhoto.ok).toBe(true);
    expect(evidenceRequests).toHaveLength(2);
    expect(evidenceRequests[1].url).toContain('/evidence/api/evidence?roundId=r1');
    expect(evidenceRequests[1].url).toContain('width=1170');
    expect(evidenceRequests[1].contentType).toBe('image/jpeg');
    expect([...evidenceRequests[1].body]).toEqual([...bytes]);
  });

  it('请客记录走 /api/play 的 dine 动作：请求体带 restaurant/dinedAt，回包新 meal 通过校验并保留', async () => {
    playRequests.length = 0;
    const gateway = createCloudGateway(`${baseUrl}/play`, { timeouts: { play: 1000 } });
    const input = {
      action: 'dine' as const,
      playerId: 'moyu' as const,
      roundId: 'r1',
      baseRev: 4,
      restaurant: '海底捞',
      dinedAt: '2026-12-25T19:30',
    };
    const result = await withDeadline(gateway.play(TOKEN, input), 2500, 'play-dine');
    expect(result.ok).toBe(true);
    expect(playRequests).toHaveLength(1);
    expect(playRequests[0].url).toBe('/play/api/play');
    expect(playRequests[0].contentType).toBe('application/json');
    expect(JSON.parse(playRequests[0].body.toString('utf8'))).toEqual(input);
    if (result.ok) {
      expect(result.value.rev).toBe(5);
      expect(result.value.data.rounds[0].play?.meal).toMatchObject({
        redeemedAt: '2026-12-25T10:00:00.000Z',
        redeemedBy: 'moyu',
        restaurant: '海底捞',
        dinedAt: '2026-12-25T19:30',
      });
    }
  });
});

describe('网关错误码白名单与服务端细分错误码保留', () => {
  it('服务端返回的 WEEKEND_CLOSED / ROUND_NOT_STARTED / NON_COMPETING_NIGHT / AUTO_WEEKLY 保留原 code 与 message', async () => {
    const codes = ['WEEKEND_CLOSED', 'ROUND_NOT_STARTED', 'NON_COMPETING_NIGHT', 'AUTO_WEEKLY'] as const;
    for (const code of codes) {
      const server = createServer((_req, res) => {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code, error: `服务端细分提示：${code}` }));
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = (server.address() as AddressInfo).port;
      try {
        const gateway = createCloudGateway(`http://127.0.0.1:${port}`);
        const result = await withDeadline(gateway.getState(TOKEN), 2000, code);
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error.code).toBe(code);
          expect(result.error.message).toBe(`服务端细分提示：${code}`);
        }
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    }
  });
});
