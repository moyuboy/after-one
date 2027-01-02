'use strict';

/** 不依赖任何业务模块的叶子常量（避免 week / ledger / play 之间相互 require 形成循环）。 */
const PLAYERS = Object.freeze(['moyu', 'owen']);
const EVIDENCE_MIMES = Object.freeze(['image/jpeg', 'image/png', 'image/webp']);
const PLAYER_ORDER = Object.freeze({ moyu: 0, owen: 1 });
const NIGHT_OPEN_HOUR = 18;
const UTC_OFFSET_MS = 8 * 60 * 60 * 1000;

function isPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

module.exports = { PLAYERS, EVIDENCE_MIMES, PLAYER_ORDER, NIGHT_OPEN_HOUR, UTC_OFFSET_MS, isPlainObject };
