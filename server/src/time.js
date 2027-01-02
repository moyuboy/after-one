'use strict';

/** 时间原语叶子模块：week.js / ledger.js / play.js 共用，消除三处复制的日期/时钟函数。 */
const { NIGHT_OPEN_HOUR, UTC_OFFSET_MS } = require('./constants');

const pad2 = (v) => String(v).padStart(2, '0');
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const CLOCK_RE = /^(\d{2}):(\d{2})$/;
const DATE_TIME_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/;

function isValidDateString(value) {
  if (typeof value !== 'string') return false;
  const match = DATE_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1970 || year > 2999 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function isValidClockString(value) {
  if (typeof value !== 'string') return false;
  const match = CLOCK_RE.exec(value);
  if (!match) return false;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59;
}

function isValidLocalDateTime(value) {
  if (typeof value !== 'string') return false;
  const match = DATE_TIME_RE.exec(value);
  return Boolean(match && isValidDateString(match[1]) && isValidClockString(match[2]));
}

function addDays(dateString, delta) {
  const [year, month, day] = dateString.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + delta));
  return `${String(date.getUTCFullYear()).padStart(4, '0')}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

function nightOfLocalDateTime(sleptAt) {
  const [datePart, clock] = sleptAt.split('T');
  return Number(clock.slice(0, 2)) >= NIGHT_OPEN_HOUR ? datePart : addDays(datePart, -1);
}

function resolveSleptAt(nightDate, clock) {
  return clock >= '18:00' ? `${nightDate}T${clock}` : `${addDays(nightDate, 1)}T${clock}`;
}

function clockOf(sleptAt) {
  return sleptAt.slice(11, 16);
}

function formatLedgerDateTime(now) {
  const shifted = new Date(now.getTime() + UTC_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}T${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}`;
}

function currentNightDate(now) {
  return nightOfLocalDateTime(formatLedgerDateTime(now));
}

function ledgerWallTimeToInstant(wallTime) {
  const [datePart, clockPart] = wallTime.split('T');
  const [year, month, day] = datePart.split('-').map(Number);
  const [hour, minute] = clockPart.split(':').map(Number);
  return new Date(Date.UTC(year, month - 1, day, hour, minute) - UTC_OFFSET_MS);
}

function isTimestamp(value) {
  return typeof value === 'string' && value.length <= 40 && !Number.isNaN(Date.parse(value));
}

module.exports = {
  isValidDateString,
  isValidClockString,
  isValidLocalDateTime,
  addDays,
  nightOfLocalDateTime,
  resolveSleptAt,
  clockOf,
  formatLedgerDateTime,
  currentNightDate,
  ledgerWallTimeToInstant,
  isTimestamp,
};
