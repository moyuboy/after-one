'use strict';

/** 固定业务常量集中在配置边界；改集合/路由只需动这里与前端 API 配置。 */
const CONFIG = Object.freeze({
  envId: process.env.AFTERONE_ENV_ID || 'cloud1-d1g9c82fbbbbd6406',
  collection: 'after_one_ledgers',
  docId: 'main',
  apiPrefix: '/after-one-api',
  allowedOrigins: Object.freeze(['https://moyuboy.github.io']),
  localOriginPattern: /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/,
  gatewayOriginPattern: /^https:\/\/cloud1-d1g9c82fbbbbd6406-1504393417\.ap-shanghai\.app\.tcloudbase\.com$/,
  utcOffsetMinutes: 8 * 60,
  maxImageBytes: 2_800_000,
  maxJsonChars: 160_000,
  maxRecords: 20_000,
  maxRounds: 500,
  minBackfillNight: '2025-01-01',
  minEvidenceEdge: 1,
  maxEvidenceEdge: 6000,
  maxRoundsInOneCall: 20,
});

module.exports = { CONFIG };
