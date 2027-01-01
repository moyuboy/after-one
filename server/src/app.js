'use strict';

const crypto = require('crypto');
const { CONFIG } = require('./config');
const {
  corsHeaders, json, httpError, sha256, sha256Buffer, tokenMatches, getHeader, isPlausibleToken,
  getBearerToken, isPlainObject, parseJsonBody, getQueryString, randomId,
} = require('./http');
const {
  PLAYERS, isValidDateString, isValidClockString, nightOfLocalDateTime, resolveSleptAt,
  formatLedgerDateTime, currentNightDate, ensureWeeklyRounds,
} = require('./ledger');
const { checkNightWritable, getWeekInfo, isNightInCompetingWeek, weekStartNightAt } = require('./week');
const {
  DISH_IDS, GOAL_IDS, STICKER_IDS, validateRestaurantName, validateDinedAt, validateRoundPlay,
} = require('./play');
const { createStore, MAX_PENDING_DELETES } = require('./store');
const { detectImage } = require('./images');

const EVIDENCE_ID_RE = /^ev_[a-f0-9]{16}$/;
const IMAGE_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * HTTP 路由层：只处理 HTTP 语义、鉴权边界和参数白名单；数据写入全部收口在 store。
 * 状态码约定：400 参数、401 邀请函无效、404 不存在、409 版本冲突、413 截图过大、503 未初始化。
 */
function createHandler({ cloud, config = CONFIG, now = () => new Date() }) {
  const store = createStore({ db: cloud.database(), cloud, config });

  /** 带账本快照的响应统一附上服务端时间，客户端只用来校准周状态显示；计分与写入仍以服务端校验为准。 */
  function publicStateWithTime(doc) {
    return { ...store.publicState(doc), serverNow: now().toISOString() };
  }

  function requireAuth(event, doc) {
    const token = getBearerToken(event);
    if (!isPlausibleToken(token) || !tokenMatches(token, doc.tokenHash)) {
      throw httpError(401, 'UNAUTHORIZED', '邀请函无效或已更换，请向对方要一张新的链接。');
    }
  }

  function parseBaseRev(value) {
    if (!Number.isInteger(value) || value < 1) throw httpError(400, 'VALIDATION', '账本版本号无效');
    return value;
  }

  /**
   * 周末封账期统一提示：可以补交遗漏，但已有记录只读。
   * 周末只读的 /api/update-time、/api/delete 也返回这条消息，避免用户误以为周末完全不能写。
   */
  const WEEKEND_CLOSED_MESSAGE = '周末可补交遗漏，但已有记录不能修改、重交或撤回；周五晚和周六晚不纳入比拼。下周日 18:00 自动开启新一周。';

  /** 只改时间 / 撤回的窗口校验：周末仍一律只读拒绝，仅统一提示文案。 */
  function nightWritableError(nightDate, round, currentNow) {
    const error = checkNightWritable(nightDate, round, currentNow);
    if (error && error.code === 'WEEKEND_CLOSED') {
      return { code: 'WEEKEND_CLOSED', message: WEEKEND_CLOSED_MESSAGE };
    }
    return error;
  }

  /**
   * 交凭证（新增或重交）的窗口校验。
   * 开放期维持原有规则（可比拼夜可新增/重交）；周末封账期只允许对“本人尚未入账的比拼夜”新增一条补交记录：
   * 已有记录不能改/重交，周五周六夜、非本周夜、未来夜和未开账/已归档周仍按原规则拒绝。
   * 预检与 store.mutate 的 CAS transform 都调用本函数，并发补交同夜时后到者在这里被拒并清理已上传文件。
   */
  function evidenceNightWritableError(nightDate, round, currentNow, existing) {
    const startNight = round.startNight || weekStartNightAt(currentNow);
    const info = getWeekInfo(startNight, currentNow);
    if (info.status !== 'weekend_closed') return nightWritableError(nightDate, round, currentNow);
    if (existing || !isNightInCompetingWeek(nightDate, startNight)) {
      return { code: 'WEEKEND_CLOSED', message: WEEKEND_CLOSED_MESSAGE };
    }
    return null;
  }

  function requestBodyBytes(event) {
    const raw = event && event.body;
    if (raw === undefined || raw === null) return Buffer.alloc(0);
    if (Buffer.isBuffer(raw)) return raw;
    if (typeof raw !== 'string') return Buffer.alloc(0);
    // CloudBase 网关会把二进制请求体整体 base64 后交给函数；直接调用时可能是原始二进制字符串。
    return event.isBase64Encoded ? Buffer.from(raw, 'base64') : Buffer.from(raw, 'binary');
  }

  function parseSize(value) {
    if (typeof value !== 'string' || !/^\d{1,5}$/.test(value)) return null;
    const number = Number(value);
    return Number.isInteger(number) && number >= config.minEvidenceEdge && number <= config.maxEvidenceEdge ? number : null;
  }

  /**
   * 凭证截图以 image/jpeg 等二进制请求体上传，元数据放 query。
   * 原因：CloudBase 网关限制文本请求体 100KB、非文本请求体 6MB；base64 JSON 会让正常截图被网关拦下。
   */
  function validateImageRequest(event, query) {
    const contentType = String(getHeader(event.headers, 'content-type') || '').split(';')[0].trim().toLowerCase();
    if (!IMAGE_CONTENT_TYPES.includes(contentType)) {
      throw httpError(400, 'VALIDATION', '凭证图片必须是 JPG / PNG / WebP 二进制文件，不接受文本或 JSON 包装');
    }
    const bytes = requestBodyBytes(event);
    if (bytes.length === 0) {
      throw httpError(400, 'VALIDATION', '还没有选择屏幕使用时间截图');
    }
    if (bytes.length < 24) {
      throw httpError(400, 'VALIDATION', '这个文件不是完整的 JPG / PNG / WebP 图片，请重新选择');
    }
    if (bytes.length > config.maxImageBytes) {
      throw httpError(413, 'TOO_LARGE', '截图太大了，请换一张小一点的截图');
    }
    const kind = detectImage(bytes);
    if (!kind) {
      throw httpError(400, 'VALIDATION', '这个文件不是完整的 JPG / PNG / WebP 图片，请重新选择');
    }
    if (kind.mime !== contentType) {
      throw httpError(400, 'VALIDATION', '图片声明的格式与文件内容不一致，请重新选择图片');
    }
    const width = parseSize(getQueryString(query.width));
    const height = parseSize(getQueryString(query.height));
    if (width === null || height === null) {
      throw httpError(400, 'VALIDATION', '截图尺寸信息无效，请重新选择图片');
    }
    return { bytes, kind, width, height };
  }

  function validateSlot(body) {
    const playerId = body.playerId;
    if (!PLAYERS.includes(playerId)) throw httpError(400, 'VALIDATION', '还没认领座位（摸鱼或 Owen）');
    const nightDate = body.nightDate;
    if (!isValidDateString(nightDate)) throw httpError(400, 'VALIDATION', '这一夜的日期无效');
    if (nightDate < config.minBackfillNight) {
      throw httpError(400, 'VALIDATION', `只能补记 ${config.minBackfillNight} 及之后的夜晚`);
    }
    return { playerId, nightDate };
  }

  /** 仅当 ensureWeeklyRounds 判定跨周时才写库；CAS 冲突或异常时回读最新文档，绝不把 GET /api/state 打成 5xx。 */
  async function settleWeeklyRoundsIfNeeded(doc) {
    if (!ensureWeeklyRounds(doc.data, now(), () => randomId('round')).changed) return doc;
    try {
      return await store.mutate({
        baseRev: doc.rev,
        transform: (latest) => {
          const result = ensureWeeklyRounds(latest.data, now(), () => randomId('round'));
          return {
            data: result.data,
            evidenceFiles: latest.evidenceFiles || {},
            pendingDeletes: latest.pendingDeletes || [],
          };
        },
      });
    } catch (err) {
      console.warn('AFTERONE_WEEK_SETTLE_SKIPPED', err && err.message);
      try {
        return (await store.loadDoc()) || doc;
      } catch (_) {
        return doc;
      }
    }
  }

  async function route(event, origin, head) {
    const method = String(event.httpMethod || event.method || 'GET').toUpperCase();
    const rawPath = String(event.path || event.rawPath || '/').split('?')[0];
    const res = (status, payload, headers) =>
      json(status, payload, { origin, config, head, headers });

    if (method === 'OPTIONS') {
      return { statusCode: 204, headers: corsHeaders(origin, config), body: '' };
    }

    if (method === 'GET' && (rawPath === '/health' || rawPath === `${config.apiPrefix}/health`)) {
      return res(200, { ok: true, service: 'after-one', time: now().toISOString() });
    }

    let path = rawPath;
    if (path.startsWith(config.apiPrefix)) path = path.slice(config.apiPrefix.length) || '/';
    if (path === '' || path === '/') path = '/health';
    if (path === '/health' || path === '/api/health') {
      return method === 'GET'
        ? res(200, { ok: true, service: 'after-one' })
        : res(405, { ok: false, error: '方法不支持' }, { Allow: 'GET, OPTIONS' });
    }
    if (!path.startsWith('/api/')) path = path.startsWith('/') ? `/api${path}` : `/api/${path}`;

    const token = getBearerToken(event);
    if (!isPlausibleToken(token)) {
      return res(401, { ok: false, code: 'UNAUTHORIZED', error: '需要有效的 2 号桌邀请函' });
    }
    let doc = await store.loadDoc();
    if (!doc) {
      return res(503, { ok: false, code: 'SERVER', error: '账本还没初始化，请先运行初始化脚本' });
    }
    requireAuth(event, doc);
    const authTokenHash = doc.tokenHash;
    if (Array.isArray(doc.pendingDeletes) && doc.pendingDeletes.length) {
      try {
        doc = await store.flushPendingDeletes(doc);
      } catch (err) {
        console.warn('AFTERONE_FLUSH_DELETES_FAILED', err && err.message);
      }
    }

    if (method === 'GET' && path === '/api/state') {
      doc = await settleWeeklyRoundsIfNeeded(doc);
      return res(200, { ok: true, ...publicStateWithTime(doc) });
    }

    if (method === 'GET' && path === '/api/evidence-url') {
      const query = event.queryStringParameters || {};
      const evidenceId = getQueryString(query.evidenceId);
      if (!evidenceId || !EVIDENCE_ID_RE.test(evidenceId)) {
        return res(400, { ok: false, code: 'VALIDATION', error: '凭证编号格式无效' });
      }
      const record = doc.data.records.find((item) => item.evidence && item.evidence.id === evidenceId);
      if (!record) return res(404, { ok: false, code: 'NOT_FOUND', error: '这张凭证不存在，可能已经被重交或撤回' });
      const fileId = (doc.evidenceFiles || {})[evidenceId];
      if (!fileId) return res(404, { ok: false, code: 'NOT_FOUND', error: '凭证图片暂时找不到，请稍后再试' });
      // SDK 只认 fileList 元素上的 maxAge；放顶层不会生效。
      let signed;
      try {
        signed = await cloud.getTempFileURL({ fileList: [{ fileID: fileId, maxAge: 600 }] });
      } catch (_) {
        signed = null;
      }
      const item = signed && signed.fileList && signed.fileList[0];
      if (!item || !item.tempFileURL || (item.code && item.code !== 'SUCCESS')) {
        return res(502, { ok: false, code: 'SERVER', error: '凭证图片地址暂时生成失败，请稍后再试' });
      }
      return res(200, { ok: true, url: item.tempFileURL, expiresIn: 600 });
    }

    if (method !== 'POST') {
      return res(405, { ok: false, error: '方法不支持' }, { Allow: 'GET, POST, OPTIONS' });
    }

    const knownRoutes = new Set(['/api/evidence', '/api/update-time', '/api/delete', '/api/round/new', '/api/rotate', '/api/play']);
    if (!knownRoutes.has(path)) return res(404, { ok: false, error: '接口不存在' });

    // 交凭证：有截图走二进制请求体（不受 100KB 文本限制）；没截图时走同一路径的 JSON 正文，只记入睡时间。
    if (path === '/api/evidence') {
      const contentType = String(getHeader(event.headers, 'content-type') || '').split(';')[0].trim().toLowerCase();
      if (contentType === 'application/json') {
        let body;
        try {
          body = parseJsonBody(event, config.maxJsonChars);
        } catch (err) {
          return res(err.status || 400, { ok: false, code: err.code || 'VALIDATION', error: err.message });
        }
        return handleEvidence(body, res, authTokenHash, null);
      }
      const query = event.queryStringParameters || {};
      const payload = {
        playerId: getQueryString(query.playerId),
        nightDate: getQueryString(query.nightDate),
        clock: getQueryString(query.clock),
        roundId: getQueryString(query.roundId),
      };
      return handleEvidence(payload, res, authTokenHash, { event, query });
    }

    let body;
    try {
      body = parseJsonBody(event, config.maxJsonChars);
    } catch (err) {
      return res(err.status || 400, { ok: false, code: err.code || 'VALIDATION', error: err.message });
    }

    if (path === '/api/delete') return handleDelete(body, res, doc);
    if (path === '/api/update-time') return handleUpdateTime(body, res);
    if (path === '/api/play') return handlePlay(body, res);
    if (path === '/api/round/new') return handleNewRound();
    if (path === '/api/rotate') return handleRotate(body, res);
    return res(404, { ok: false, error: '接口不存在' });

    async function handleEvidence(payload, respond, tokenHashAtAuth, imageRequest) {
      if (!isPlainObject(payload)) throw httpError(400, 'VALIDATION', '请求体必须是 JSON 对象');
      const { playerId, nightDate } = validateSlot(payload);
      const clock = payload.clock;
      if (!isValidClockString(clock)) throw httpError(400, 'VALIDATION', '还没填对入睡时间，请选一个有效时间');
      const roundId = typeof payload.roundId === 'string' ? payload.roundId : '';
      if (!roundId.trim() || roundId.length > 80) throw httpError(400, 'ROUND', '缺少要记账的那一局，请刷新后再试');

      const nowDate = now();
      const sleptAt = resolveSleptAt(nightDate, clock);
      if (nightOfLocalDateTime(sleptAt) !== nightDate) {
        throw httpError(400, 'VALIDATION', '入睡时间不属于这一夜，请检查日期');
      }
      // 上传前先做一次快速校验，明显不在可写窗口的请求不浪费云存储上传；权威校验仍在 CAS transform 内重跑。
      const preData = ensureWeeklyRounds(doc.data, nowDate).data;
      const preRound = preData.rounds.find((item) => item.id === preData.activeRoundId);
      if (roundId !== preRound.id && !isNightInCompetingWeek(nightDate, preRound.startNight || weekStartNightAt(nowDate))) {
        throw httpError(409, 'ROUND', '已进入新的一周，请刷新后交到当前这一周');
      }
      // 先按玩家/夜查出已有记录：周末封账期只放行“本人尚未入账的比拼夜”的补交，已有记录仍拒绝。
      const preExisting = preData.records.find(
        (item) => item.roundId === preRound.id && item.playerId === playerId && item.nightDate === nightDate,
      );
      const preNightError = evidenceNightWritableError(nightDate, preRound, nowDate, preExisting);
      if (preNightError) throw httpError(400, preNightError.code, preNightError.message);
      if (nightDate > currentNightDate(nowDate)) {
        throw httpError(400, 'VALIDATION', '这一夜还没到，不能提前开单。');
      }
      if (sleptAt > formatLedgerDateTime(nowDate)) {
        throw httpError(400, 'FUTURE', '这个入睡时间还没到，不能提前替未来的自己签字。');
      }
      // 待删队列已满时，重交会再排入一个旧文件：在上传前先拦截，避免新上传的文件立刻变成孤儿（权威校验在 transform 内重做）。
      const preOldFileId = preExisting && preExisting.evidence
        ? (doc.evidenceFiles || {})[preExisting.evidence.id]
        : null;
      if (imageRequest && preOldFileId && (doc.pendingDeletes || []).length >= MAX_PENDING_DELETES) {
        throw httpError(503, 'SERVER', '旧截图清理还在排队，请稍后再换图或撤回。');
      }

      // 夜与时段规则确认允许写入后，有截图才解析校验二进制并上传。没截图不访问云存储。
      let image = null;
      let evidenceId = null;
      let fileId = null;
      if (imageRequest) {
        image = validateImageRequest(imageRequest.event, imageRequest.query);
        evidenceId = randomId('ev');
        const cloudPath = `afterone/evidence/${evidenceId}.${image.kind.ext}`;
        let uploaded;
        try {
          uploaded = await cloud.uploadFile({ cloudPath, fileContent: image.bytes });
        } catch (err) {
          console.error('AFTERONE_UPLOAD_ERROR', err && err.message);
          throw httpError(502, 'SERVER', '截图上传失败，请检查网络后再试一次。');
        }
        if (!uploaded || !uploaded.fileID) {
          throw httpError(502, 'SERVER', '截图上传失败，请检查网络后再试一次。');
        }
        fileId = uploaded.fileID;
      }
      const newRecordId = randomId('rec');
      const submittedAt = nowDate.toISOString();
      const sha = image ? sha256Buffer(image.bytes) : null;

      let updated;
      try {
        updated = await store.mutate({
          maxAttempts: 4,
          transform: (current) => {
            // 鉴权后到写入前若邀请函已被轮换，旧链接发起的在途上传必须失败，不能“续命”写进账本。
            if (current.tokenHash !== tokenHashAtAuth) {
              throw httpError(401, 'UNAUTHORIZED', '邀请函刚刚更换，这次上传没有入账；请用新链接重新入座。');
            }
            const currentNow = now();
            const data = ensureWeeklyRounds(current.data, currentNow, () => randomId('round')).data;
            const round = data.rounds.find((item) => item.id === data.activeRoundId);
            if (!round) throw httpError(500, 'SERVER', '当前周不存在');
            if (roundId !== round.id && !isNightInCompetingWeek(nightDate, round.startNight || weekStartNightAt(currentNow))) {
              throw httpError(409, 'ROUND', '已进入新的一周，请刷新后交到当前这一周');
            }
            const existing = data.records.find(
              (item) => item.roundId === round.id && item.playerId === playerId && item.nightDate === nightDate,
            );
            // 权威窗口校验：并发补交同夜时，后到者的 CAS 重试会在这里看到已入账记录并被拒（WEEKEND_CLOSED）。
            const nightError = evidenceNightWritableError(nightDate, round, currentNow, existing);
            if (nightError) throw httpError(400, nightError.code, nightError.message);
            if (nightDate > currentNightDate(currentNow)) {
              throw httpError(400, 'VALIDATION', '这一夜还没到，不能提前开单。');
            }
            if (sleptAt > formatLedgerDateTime(currentNow)) {
              throw httpError(400, 'FUTURE', '这个入睡时间还没到，不能提前替未来的自己签字。');
            }
            if (!existing && data.records.length >= config.maxRecords) {
              throw httpError(400, 'VALIDATION', '账本的记录数已达上限，请联系管理员处理');
            }
            const evidence = image
              ? {
                  id: evidenceId,
                  sha256: sha,
                  mime: image.kind.mime,
                  bytes: image.bytes.length,
                  width: image.width,
                  height: image.height,
                  submittedAt,
                }
              : (existing?.evidence ?? null);
            const record = existing
              ? { ...existing, sleptAt, updatedAt: submittedAt, evidence }
              : {
                  id: newRecordId, roundId: round.id, playerId, nightDate, sleptAt,
                  createdAt: submittedAt, updatedAt: submittedAt, evidence,
                };
            const records = data.records.filter(
              (item) => !(item.roundId === round.id && item.playerId === playerId && item.nightDate === nightDate),
            );
            records.push(record);
            const evidenceFiles = { ...(current.evidenceFiles || {}) };
            const pendingDeletes = [...(current.pendingDeletes || [])];
            if (image) evidenceFiles[evidenceId] = fileId;
            if (image && existing?.evidence) {
              delete evidenceFiles[existing.evidence.id];
              const oldFileId = (current.evidenceFiles || {})[existing.evidence.id];
              if (oldFileId) {
                if (pendingDeletes.length >= MAX_PENDING_DELETES) {
                  throw httpError(503, 'SERVER', '旧截图清理还在排队，请稍后再换图或撤回。');
                }
                pendingDeletes.push({ evidenceId: existing.evidence.id, fileId: oldFileId, queuedAt: submittedAt });
              }
            }
            return {
              data: { ...data, records },
              evidenceFiles,
              pendingDeletes,
            };
          },
        });
      } catch (err) {
        if (fileId) {
          const removed = await store.safeDeleteCloudFile(fileId);
          if (!removed) console.error('AFTERONE_ORPHAN_EVIDENCE', evidenceId, fileId);
        }
        throw err;
      }

      let latest = updated;
      try { latest = await store.flushPendingDeletes(updated); } catch (_) { latest = updated; }
      return respond(200, { ok: true, ...publicStateWithTime(latest) });
    }

    async function handleDelete(payload, respond, currentDoc) {
      const { playerId, nightDate } = validateSlot(payload);
      if (nightDate > currentNightDate(now())) {
        throw httpError(400, 'VALIDATION', '这一夜还没到，不能提前开单。');
      }
      const baseRev = parseBaseRev(payload.baseRev);
      if (currentDoc.rev !== baseRev) {
        throw httpError(409, 'CONFLICT', '账本刚被对方更新过，请刷新后再撤回。');
      }
      const updated = await store.mutate({
        baseRev,
        transform: (current) => {
          const currentNow = now();
          // 与交凭证/改时间同口径：先按自然周结算，再检查当前是否仍在可写窗口。
          // 若这里刚触发滚周，旧记录已不属于新的活动周：窗口校验/查找必然失败，事务不会把滚周半成品写进库。
          const data = ensureWeeklyRounds(current.data, currentNow, () => randomId('round')).data;
          const round = data.rounds.find((item) => item.id === data.activeRoundId);
          if (!round) throw httpError(500, 'SERVER', '当前周不存在');
          const nightError = nightWritableError(nightDate, round, currentNow);
          if (nightError) throw httpError(400, nightError.code, nightError.message);
          if (nightDate > currentNightDate(currentNow)) {
            throw httpError(400, 'VALIDATION', '这一夜还没到，不能提前开单。');
          }
          const target = data.records.find(
            (item) => item.roundId === round.id && item.playerId === playerId && item.nightDate === nightDate,
          );
          if (!target) throw httpError(404, 'NOT_FOUND', '这一晚本来就没有这位的凭证，可能已经被撤回');
          const evidenceFiles = { ...(current.evidenceFiles || {}) };
          const evidence = target.evidence ?? null;
          const fileId = evidence ? evidenceFiles[evidence.id] : undefined;
          if (evidence) delete evidenceFiles[evidence.id];
          const pendingDeletes = [...(current.pendingDeletes || [])];
          if (fileId) {
            if (pendingDeletes.length >= MAX_PENDING_DELETES) {
              throw httpError(503, 'SERVER', '旧截图清理还在排队，请稍后再撤回。');
            }
            pendingDeletes.push({ evidenceId: evidence.id, fileId, queuedAt: currentNow.toISOString() });
          }
          return {
            data: {
              ...data,
              records: data.records.filter((item) => item.id !== target.id),
            },
            evidenceFiles,
            pendingDeletes,
          };
        },
      });
      let latest = updated;
      try { latest = await store.flushPendingDeletes(updated); } catch (_) { latest = updated; }
      return respond(200, { ok: true, ...publicStateWithTime(latest) });
    }

    async function handleUpdateTime(payload, respond) {
      if (!isPlainObject(payload)) throw httpError(400, 'VALIDATION', '请求体必须是 JSON 对象');
      const { playerId, nightDate } = validateSlot(payload);
      const clock = payload.clock;
      if (!isValidClockString(clock)) throw httpError(400, 'VALIDATION', '还没填对入睡时间，请选一个有效时间');
      const baseRev = parseBaseRev(payload.baseRev);
      const nowDate = now();
      const sleptAt = resolveSleptAt(nightDate, clock);
      if (nightOfLocalDateTime(sleptAt) !== nightDate) {
        throw httpError(400, 'VALIDATION', '入睡时间不属于这一夜，请检查日期');
      }
      const updated = await store.mutate({
        baseRev,
        transform: (current) => {
          if (current.tokenHash !== authTokenHash) {
            throw httpError(401, 'UNAUTHORIZED', '邀请函刚刚更换，请重新入座后再试。');
          }
          const currentNow = now();
          const data = ensureWeeklyRounds(current.data, currentNow, () => randomId('round')).data;
          const round = data.rounds.find((item) => item.id === data.activeRoundId);
          if (!round) throw httpError(500, 'SERVER', '当前周不存在');
          const nightError = nightWritableError(nightDate, round, currentNow);
          if (nightError) throw httpError(400, nightError.code, nightError.message);
          if (nightDate > currentNightDate(currentNow)) {
            throw httpError(400, 'VALIDATION', '这一夜还没到，不能修改。');
          }
          if (sleptAt > formatLedgerDateTime(currentNow)) {
            throw httpError(400, 'FUTURE', '这个入睡时间还没到，不能提前替未来的自己签字。');
          }
          const target = data.records.find(
            (item) => item.roundId === round.id && item.playerId === playerId && item.nightDate === nightDate,
          );
          if (!target) {
            throw httpError(404, 'NOT_FOUND', '这一夜还没有你的时间记录。只改时间只能用于已经入账的夜晚；请先记下入睡时间或凭证。');
          }
          return {
            data: {
              ...data,
              records: data.records.map((item) =>
                item.id === target.id
                  ? { ...item, sleptAt, updatedAt: currentNow.toISOString() }
                  : item,
              ),
            },
            evidenceFiles: current.evidenceFiles || {},
            pendingDeletes: current.pendingDeletes || [],
          };
        },
      });
      return respond(200, { ok: true, ...publicStateWithTime(updated) });
    }

    async function handleNewRound() {
      throw httpError(400, 'AUTO_WEEKLY', '账本已改为每周日 18:00 自动封账更新新的一周，无需手动开新局；周五晚和周六晚周末休息。');
    }

    /** 某一周里是否至少有一条比拼夜的凭证（决定有没有饭票可盖 / 菜单可摇）。 */
    function roundHasCompetingRecords(data, round) {
      return data.records.some(
        (record) =>
          record.roundId === round.id &&
          (round.startNight === null || isNightInCompetingWeek(record.nightDate, round.startNight)),
      );
    }

    /**
     * 支线互动统一入口：预言 / 贴纸 / 早睡契约 / 吃什么 / 饭票兑现 / 请客记录（餐厅 + 时间）。
     * 用 baseRev 严格 CAS；这些字段不参与过点统计与买单结算，旧账本缺省 play 时视为未参与。
     */
    async function handlePlay(payload, respond) {
      if (!isPlainObject(payload)) throw httpError(400, 'VALIDATION', '请求体必须是 JSON 对象');
      const action = payload.action;
      if (!['predict', 'sticker', 'goal', 'menu', 'redeem', 'dine'].includes(action)) {
        throw httpError(400, 'VALIDATION', '不认识的互动类型');
      }
      if (!PLAYERS.includes(payload.playerId)) {
        throw httpError(400, 'VALIDATION', '还没认领座位（摸鱼或 Owen）');
      }
      const playerId = payload.playerId;
      const roundId = typeof payload.roundId === 'string' ? payload.roundId.trim() : '';
      if (!roundId || roundId.length > 80) throw httpError(400, 'VALIDATION', '缺少要操作的周次，请刷新后再试');
      const baseRev = parseBaseRev(payload.baseRev);

      // 请客记录写前白名单校验：只接受合法餐厅名与北京时间墙上时间，且只把这两个字段写进已兑现的 meal。
      let dineDetails = null;
      if (action === 'dine') {
        const restaurantError = validateRestaurantName(payload.restaurant);
        if (restaurantError) throw httpError(400, 'VALIDATION', restaurantError);
        const dinedAtError = validateDinedAt(payload.dinedAt);
        if (dinedAtError) throw httpError(400, 'VALIDATION', dinedAtError);
        dineDetails = { restaurant: payload.restaurant.trim(), dinedAt: payload.dinedAt };
      }

      const updated = await store.mutate({
        baseRev,
        transform: (current) => {
          if (current.tokenHash !== authTokenHash) {
            throw httpError(401, 'UNAUTHORIZED', '邀请函刚刚更换，这次互动没有写进账本；请用新链接重新入座。');
          }
          const currentNow = now();
          const data = ensureWeeklyRounds(current.data, currentNow, () => randomId('round')).data;
          const active = data.rounds.find((item) => item.id === data.activeRoundId);
          const targetRound = data.rounds.find((item) => item.id === roundId);
          if (!active || !targetRound) throw httpError(404, 'NOT_FOUND', '找不到这一周，可能已经换周了，请刷新后再试。');
          const startNight = active.startNight || weekStartNightAt(currentNow);
          const weekStatus = targetRound.id === active.id ? getWeekInfo(startNight, currentNow).status : 'archived';
          const basePlay = targetRound.play && isPlainObject(targetRound.play) ? targetRound.play : {};
          let nextPlay;

          if (action === 'dine') {
            // 必须先兑现出饭票才能补记/修改餐厅与时间；当前周（任何状态）与已归档周都可写，空账未兑现拒绝。
            const meal = basePlay.meal;
            if (!meal || !isPlainObject(meal)) {
              throw httpError(400, 'VALIDATION', '这一周还没有兑现饭票，请先兑现饭票，再记录请客的餐厅和就餐时间。');
            }
            // 只覆盖 restaurant / dinedAt；redeemedAt / redeemedBy 与其它 play 字段原样保留，重复同值也正常成功并推进 rev。
            nextPlay = { ...basePlay, meal: { ...meal, ...dineDetails } };
          } else if (action === 'redeem') {
            const ended = targetRound.id === active.id ? weekStatus === 'weekend_closed' : targetRound.closedAt !== null;
            if (!ended) {
              throw httpError(
                400,
                'VALIDATION',
                targetRound.id === active.id && weekStatus === 'not_started'
                  ? '本周还没开账，还没有饭票可兑现。'
                  : '要等本周封账、账单定格后才能兑现饭票。',
              );
            }
            if (!roundHasCompetingRecords(data, targetRound)) {
              throw httpError(400, 'VALIDATION', '这一周没有开张，没有饭票可兑现。');
            }
            if (targetRound.play && targetRound.play.meal) {
              return { data, evidenceFiles: current.evidenceFiles || {}, pendingDeletes: current.pendingDeletes || [] };
            }
            nextPlay = { ...basePlay, meal: { redeemedAt: currentNow.toISOString(), redeemedBy: playerId } };
          } else {
            if (targetRound.id !== active.id) {
              throw httpError(400, 'VALIDATION', '这一周已经封账归档，只能兑现饭票，不能再修改其他互动。');
            }
            if (action === 'menu') {
              if (weekStatus !== 'weekend_closed') {
                throw httpError(400, 'VALIDATION', '要等本周封账、账单定格后才能开摇这顿吃什么。');
              }
              if (!DISH_IDS.includes(payload.dish)) throw httpError(400, 'VALIDATION', '菜单里没有这道菜，换一道吧。');
              if (!roundHasCompetingRecords(data, active)) {
                throw httpError(400, 'VALIDATION', '这一周没有开张，没有可点的菜。');
              }
              nextPlay = {
                ...basePlay,
                menu: { dish: payload.dish, pickedBy: playerId, pickedAt: currentNow.toISOString() },
              };
            } else {
              if (weekStatus !== 'open') {
                throw httpError(
                  400,
                  'VALIDATION',
                  weekStatus === 'not_started'
                    ? '本周还没开账，等周日 18:00 开账后再来玩。'
                    : '本周已封账，等下周开账后再来玩。',
                );
              }
              if (action === 'predict') {
                if (!PLAYERS.includes(payload.pick)) throw httpError(400, 'VALIDATION', '预言只能押「摸鱼请」或「Owen 请」');
                const predictions = { ...(basePlay.predictions || {}) };
                if (predictions[playerId] !== undefined && predictions[playerId] !== payload.pick) {
                  throw httpError(409, 'CONFLICT', '本周预言已经封票，不能再改了；周末封账后揭晓。');
                }
                predictions[playerId] = payload.pick;
                nextPlay = { ...basePlay, predictions };
              } else if (action === 'sticker') {
                if (!STICKER_IDS.includes(payload.sticker)) throw httpError(400, 'VALIDATION', '贴纸编号不在预设里，换一张吧。');
                nextPlay = {
                  ...basePlay,
                  stickers: { ...(basePlay.stickers || {}), [playerId]: payload.sticker },
                };
              } else if (action === 'goal') {
                const goal = payload.goal;
                if (goal !== null && !GOAL_IDS.includes(goal)) throw httpError(400, 'VALIDATION', '早睡契约目标不在预设里。');
                const goals = { ...(basePlay.goals || {}) };
                if (goal === null) delete goals[playerId];
                else goals[playerId] = goal;
                nextPlay = { ...basePlay, goals };
              }
            }
          }

          const playError = validateRoundPlay(nextPlay);
          if (playError) throw httpError(500, 'INTERNAL', `互动数据写入前校验失败：${playError}`);
          return {
            data: {
              ...data,
              rounds: data.rounds.map((round) => (round.id === targetRound.id ? { ...round, play: nextPlay } : round)),
            },
            evidenceFiles: current.evidenceFiles || {},
            pendingDeletes: current.pendingDeletes || [],
          };
        },
      });
      return respond(200, { ok: true, ...publicStateWithTime(updated) });
    }

    async function handleRotate(payload, respond) {
      const baseRev = parseBaseRev(payload.baseRev);
      // 客户端可先生成并保存 nextToken 再发起轮换，解决“服务端已切换但响应丢失”的锁死窗口。
      let newToken;
      if (payload.newToken !== undefined) {
        if (typeof payload.newToken !== 'string' || !/^[A-Za-z0-9_-]{20,200}$/.test(payload.newToken)) {
          throw httpError(400, 'VALIDATION', '新邀请函格式无效');
        }
        newToken = payload.newToken;
      } else {
        newToken = crypto.randomBytes(32).toString('base64url');
      }
      const newHash = sha256(newToken);
      const updated = await store.mutate({
        baseRev,
        allowTokenChange: true,
        transform: (current) => ({
          data: current.data,
          evidenceFiles: current.evidenceFiles || {},
          pendingDeletes: current.pendingDeletes || [],
          tokenHash: newHash,
        }),
      });
      return respond(200, { ok: true, token: newToken, ...publicStateWithTime(updated) });
    }
  }

  return async function handler(event) {
    const rawOrigin = getHeader(event && event.headers, 'origin');
    const head = String(event && event.httpMethod).toUpperCase() === 'HEAD';
    try {
      return await route(event || {}, rawOrigin, head);
    } catch (err) {
      const status = Number.isInteger(err && err.status) && err.status >= 400 && err.status <= 599 ? err.status : 500;
      if (status >= 500) console.error('AFTERONE_API_ERROR', err && err.stack ? err.stack : err);
      const code = (err && err.code) || (status === 500 ? 'SERVER' : 'VALIDATION');
      const message = status >= 500 && code === 'SERVER'
        ? '账本服务暂时开小差，请稍后再试。'
        : (err && err.message) || '请求失败';
      return json(status, { ok: false, code, error: message }, { origin: rawOrigin, config, head });
    }
  };
}

module.exports = { createHandler };
