'use strict';

/**
 * CloudBase Event 函数入口（只做运行时装配）。
 * 前端是公开静态壳，账本与截图只在这里鉴权后读写。
 */
const cloudbase = require('@cloudbase/node-sdk');
const { CONFIG } = require('./src/config');
const { createHandler } = require('./src/app');

const fixedSecretId = process.env.AFTERONE_SECRET_ID;
const fixedSecretKey = process.env.AFTERONE_SECRET_KEY;
const initOpts = { env: CONFIG.envId, timeout: 20000 };
if (fixedSecretId && fixedSecretKey) {
  initOpts.secretId = fixedSecretId;
  initOpts.secretKey = fixedSecretKey;
} else {
  initOpts.secretId = process.env.TENCENTCLOUD_SECRETID;
  initOpts.secretKey = process.env.TENCENTCLOUD_SECRETKEY;
  initOpts.sessionToken = process.env.TENCENTCLOUD_SESSIONTOKEN;
}
const app = cloudbase.init(initOpts);

exports.main = createHandler({ cloud: app });
