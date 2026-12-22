'use strict';

const crypto = require('crypto');

const BASE_HEADERS = Object.freeze({
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Max-Age': '600',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
});

function originAllowed(origin, config) {
  if (!origin || typeof origin !== 'string') return false;
  if (config.allowedOrigins.includes(origin)) return true;
  if (config.localOriginPattern.test(origin)) return true;
  return config.gatewayOriginPattern.test(origin);
}

function corsHeaders(origin, config) {
  const headers = { ...BASE_HEADERS, Vary: 'Origin' };
  if (originAllowed(origin, config)) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

function json(statusCode, payload, { origin = '', config, head = false, headers = {} } = {}) {
  return {
    statusCode,
    headers: {
      ...corsHeaders(origin, config),
      'Content-Type': 'application/json; charset=utf-8',
      ...headers,
    },
    body: head ? '' : JSON.stringify(payload),
  };
}

function httpError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

function sha256(value) {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function tokenMatches(token, storedHash) {
  if (typeof token !== 'string' || !token || typeof storedHash !== 'string' || !storedHash) return false;
  let wanted;
  try {
    wanted = Buffer.from(storedHash, 'hex');
  } catch (_) {
    return false;
  }
  if (!wanted.length) return false;
  const got = Buffer.from(sha256(token), 'hex');
  return got.length === wanted.length && crypto.timingSafeEqual(got, wanted);
}

function getHeader(headers, name) {
  if (!headers || typeof headers !== 'object') return '';
  const lower = String(name).toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) {
      const value = headers[key];
      return typeof value === 'string' ? value : '';
    }
  }
  return '';
}

function isPlausibleToken(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{20,200}$/.test(value);
}

function getBearerToken(event) {
  const header = getHeader(event?.headers, 'authorization');
  return /^Bearer\s+/i.test(header) ? header.replace(/^Bearer\s+/i, '').trim() : '';
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Buffer.isBuffer(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function parseJsonBody(event, maxChars = 160_000) {
  let raw = event && event.body;
  if (Buffer.isBuffer(raw)) raw = raw.toString('utf8');
  if (raw === undefined || raw === null || raw === '') return {};
  if (typeof raw !== 'string' && !isPlainObject(raw)) {
    throw httpError(400, 'VALIDATION', '请求体必须是 JSON 对象');
  }
  if (typeof raw === 'string' && event.isBase64Encoded) {
    if (raw.length > maxChars * 1.5) throw httpError(413, 'TOO_LARGE', '提交内容过大');
    raw = Buffer.from(raw, 'base64').toString('utf8');
  }
  if (typeof raw !== 'string') {
    if (!isPlainObject(raw)) throw httpError(400, 'VALIDATION', '请求体必须是 JSON 对象');
    return raw;
  }
  if (raw.length > maxChars) throw httpError(413, 'TOO_LARGE', '截图或请求内容过大，请换一张更小的截图');
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (_) {
    throw httpError(400, 'VALIDATION', '请求格式无效');
  }
  if (!isPlainObject(parsed)) throw httpError(400, 'VALIDATION', '请求体必须是 JSON 对象');
  return parsed;
}

function asText(value, max, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const clean = value.replace(/\u0000/g, '').trim();
  return Array.from(clean).slice(0, max).join('');
}

function getQueryString(value) {
  return typeof value === 'string' ? value : null;
}

function randomId(prefix) {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

function safeEqualString(a, b) {
  return typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

module.exports = {
  BASE_HEADERS, originAllowed, corsHeaders, json, httpError, sha256, sha256Buffer, tokenMatches,
  getHeader, isPlausibleToken, getBearerToken, isPlainObject, parseJsonBody, asText, getQueryString,
  randomId, safeEqualString,
};
