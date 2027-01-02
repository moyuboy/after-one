'use strict';
/**
 * 服务端「自然工作周」规则（与前端 src/domain/week.ts 完全一致）：
 * - 每周日从 18:00 开始新一周；比拼夜为周日、周一、周二、周三、周四 5 个夜；
 * - 周五晚、周六晚不纳入比拼；
 * - 交凭证窗口：本周起始周日 18:00 ～ 下周周五 18:00（含 18:00 整，与周四夜按时截止一致）；
 * - 周五 18:00 ～ 下周日 18:00 为周末封账休息期：已有记录只读（不可改时间/重交/撤回），本人未入账的本周比拼夜仍可补交；
 * - 到周日 18:00 由服务端 ensureCurrentWeek 自动封账上一周并开启新一周（无需手动开新局）。
 */

const WEEK_COMPETING_NIGHTS = 5;
const { addDays, currentNightDate, ledgerWallTimeToInstant, formatLedgerDateTime } = require('./time');

function weekdayOfDate(dayString) {
  const [y, m, d] = dayString.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** 任意时刻所属的本周起始夜（周日日期）。以周日 18:00 为切周点，周五六及周日凌晨/白天仍属上一周周末休息期。 */
function weekStartNightAt(now) {
  const night = currentNightDate(now);
  const w = weekdayOfDate(night);
  return addDays(night, -w);
}

function getWeekInfo(startNight, now) {
  const startInstant = ledgerWallTimeToInstant(`${startNight}T18:00`);
  const closeInstant = ledgerWallTimeToInstant(`${addDays(startNight, WEEK_COMPETING_NIGHTS)}T18:00`); // 周五 18:00
  const nextStartInstant = ledgerWallTimeToInstant(`${addDays(startNight, 7)}T18:00`);
  const nowMs = now.getTime();
  const status = nowMs < startInstant.getTime() ? 'not_started' : nowMs <= closeInstant.getTime() ? 'open' : 'weekend_closed';
  return {
    startNight,
    endNight: addDays(startNight, WEEK_COMPETING_NIGHTS - 1),
    status,
    isOpen: status === 'open',
    startInstant,
    closeInstant,
    nextStartInstant,
  };
}

function isNightInCompetingWeek(nightDate, startNight) {
  return weekdayOfDate(nightDate) <= 4 && nightDate >= startNight && nightDate <= addDays(startNight, WEEK_COMPETING_NIGHTS - 1);
}

/** 周末封账窗口的统一提示（app.js 与 policy 共用同一常量，避免两处文案漂移）。 */
const WEEKEND_CLOSED_MESSAGE = '周末可补交遗漏，但已有记录不能修改、重交或撤回；周五晚和周六晚不纳入比拼。下周日 18:00 自动开启新一周。';

/**
 * 校验某一夜在当前时刻是否允许常规写入（非周末补交）窗口（用于改时间/撤回，以及非周末交凭证）。
 * 返回 null 表示允许；否则返回 { code, message }。
 */
function checkNightWritable(nightDate, activeRound, now) {
  const startNight = activeRound.startNight || weekStartNightAt(now);
  const info = getWeekInfo(startNight, now);
  if (info.status === 'not_started') {
    return {
      code: 'ROUND_NOT_STARTED',
      message: `第 ${activeRound.number} 周将于周日 18:00 正式开账，今晚（周日夜）过后白天再交凭证。现在还不能提前开单。`,
    };
  }
  if (info.status === 'weekend_closed') {
    return {
      code: 'WEEKEND_CLOSED',
      message: WEEKEND_CLOSED_MESSAGE,
    };
  }
  if (!isNightInCompetingWeek(nightDate, startNight)) {
    return {
      code: 'NON_COMPETING_NIGHT',
      message: '只统计周日至周四这 5 个夜。周五晚和周六晚不纳入比拼，不能交这一夜的凭证。',
    };
  }
  return null;
}

module.exports = {
  WEEK_COMPETING_NIGHTS,
  WEEKEND_CLOSED_MESSAGE,
  addDays,
  formatLedgerDateTime,
  currentNightDate,
  ledgerWallTimeToInstant,
  weekdayOfDate,
  weekStartNightAt,
  getWeekInfo,
  isNightInCompetingWeek,
  checkNightWritable,
};
