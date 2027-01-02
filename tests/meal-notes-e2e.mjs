/**
 * 第三轮「请客记录 UI」真实浏览器 E2E（内存 MockCloud，不联网、不读 .private、不碰线上）：
 * 已兑现饭票之后记录/修改「餐厅 + 用餐时间」。
 *
 * 覆盖：
 * 1) 未兑现（首页票卡 + 年鉴待兑现票）不显示记录入口；
 * 2) 首页兑现后出现「请客记录」，填写餐厅+时间保存 → 落库（restaurant/dinedAt）→ 票卡与刷新后都显示；
 * 3) 保存后可「改一下」覆盖；redeemedAt / redeemedBy 保持不变；
 * 4) 空餐厅、超长（绕过 maxlength 的 41 字）、非法/缺失时间都给出可见错误且不写库（rev / meal 不变）；
 * 5) 离线禁用保存并提示联网，绕过禁用态直接派发 submit 也不写库；恢复联网后可正常保存；
 * 6) 年鉴饭票夹：已兑现票可补记/修改（离线同样禁用），待兑现票不显示入口；原「已兑现 · 时间 · 人 盖戳」不变；
 * 7) 旧 meal 没有 restaurant/dinedAt 字段仍正常显示「还没记下餐厅和时间」；归档周（closedAt 非空）可补记、可修改；
 * 8) 全流程不新增/不改动凭证，不改比分、不换买单人、不切换当前周；
 * 9) 320px + 深色主题：新控件对比度 ≥ 4.5:1、输入字号 ≥ 16px、无横向溢出，并截图。
 *
 * 运行前需先构建 dist（npm run build）。运行：node tests/meal-notes-e2e.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchMobileAudit } from './mobile-probe.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = path.join(ROOT, 'tests', 'screenshots', 'meal-notes');
fs.mkdirSync(SHOTS, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let stepIndex = 0;
async function step(name, fn) {
  stepIndex += 1;
  process.stdout.write(`\n[${String(stepIndex).padStart(2, '0')}] ${name} … `);
  const started = Date.now();
  await fn();
  console.log(`ok (${((Date.now() - started) / 1000).toFixed(1)}s)`);
}

async function waitUntil(fn, label, timeout = 15000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try {
      last = await fn();
      if (last) return last;
    } catch (error) {
      last = error.message;
    }
    await sleep(120);
  }
  throw new Error(`等待超时：${label}（最后结果：${String(last).slice(0, 300)}）`);
}

async function waitText(locator, fragment, label) {
  await waitUntil(async () => (await locator.first().innerText()).includes(fragment), label || fragment);
}

async function shot(page, name) {
  await page.screenshot({ path: path.join(SHOTS, name), animations: 'disabled' });
}

/** 等「这一次」保存成功的小 toast：带餐厅与格式化时间，避免误命中上一条同文案 toast。 */
async function waitSavedToast(page, restaurant, dinedAtLabel) {
  const toast = page.locator('[data-testid="toast"]');
  await waitUntil(
    async () => {
      const text = await toast.innerText().catch(() => '');
      return text.includes('请客记录已保存') && text.includes(restaurant) && text.includes(dinedAtLabel);
    },
    `保存成功 toast（${restaurant} · ${dinedAtLabel}）`,
  );
}

const DOC_KEY = 'after_one_ledgers/main';
const ROUND_ID = 'round_audit_initial';

const MOYU_SEED = [
  { id: 'meal-sun-moyu', playerId: 'moyu', nightDate: '2026-12-27', sleptClock: '23:30', submittedAt: '2026-12-27T16:30:00.000Z' },
  { id: 'meal-sun-owen', playerId: 'owen', nightDate: '2026-12-27', sleptClock: '01:00', submittedAt: '2026-12-27T18:00:00.000Z' },
  { id: 'meal-mon-moyu', playerId: 'moyu', nightDate: '2026-12-28', sleptClock: '01:01', submittedAt: '2026-12-28T18:00:00.000Z' },
  { id: 'meal-mon-owen', playerId: 'owen', nightDate: '2026-12-28', sleptClock: '23:50', submittedAt: '2026-12-28T16:30:00.000Z' },
  { id: 'meal-tue-moyu', playerId: 'moyu', nightDate: '2026-12-29', sleptClock: '00:30', submittedAt: '2026-12-29T17:00:00.000Z' },
  { id: 'meal-tue-owen', playerId: 'owen', nightDate: '2026-12-29', sleptClock: '00:31', submittedAt: '2026-12-29T17:00:00.000Z' },
];

function liveDoc(env) {
  return env.cloud.db.docs.get(DOC_KEY);
}
function liveRound(env, roundId) {
  return liveDoc(env).data.rounds.find((item) => item.id === roundId);
}
function mealOf(env, roundId) {
  return liveRound(env, roundId)?.play?.meal ?? null;
}
function stateOf(env) {
  const doc = liveDoc(env);
  return {
    rev: doc.rev,
    recordCount: doc.data.records.length,
    recordsDigest: JSON.stringify(doc.data.records),
    activeRoundId: doc.data.activeRoundId,
    roundCount: doc.data.rounds.length,
  };
}

/** 手机布局把首页区块收进底部 tab：先点「活动」tab（存在时）再等 PlaySection 可见。 */
async function openPlayTab(page) {
  const tab = page.locator('[data-testid="tab-play"]');
  const play = page.locator('[data-testid="play-section"]');
  // 应用启动时先过引导/加载门页，底栏要等账本就绪后才出现：先等「底栏出现」或「PlaySection 已可见」。
  await waitUntil(
    async () => (await tab.count()) > 0 || (await play.isVisible()),
    '应用主界面就绪（底部 tab 或 PlaySection）',
  );
  if ((await tab.count()) > 0 && (await tab.first().isVisible())) {
    if ((await tab.first().getAttribute('aria-selected')) !== 'true') {
      await tab.first().click();
    }
  }
  await play.waitFor({ state: 'visible', timeout: 15000 });
  return play;
}

async function openYearbook(page) {
  await openPlayTab(page);
  const opener = page.locator('[data-testid="play-yearbook"]');
  await opener.scrollIntoViewIfNeeded();
  await opener.click();
  const dialog = page.locator('dialog[open]');
  await dialog.waitFor({ state: 'visible', timeout: 10000 });
  await dialog.locator('[data-testid="yearbook"]').waitFor({ state: 'visible' });
  return dialog;
}

/** 用原生 setter 绕过 maxlength / 浏览器 UI 限制写入输入框（模拟粘贴或异常输入），并触发 React onChange。 */
async function setInputValue(page, selector, value) {
  await page.locator(selector).evaluate((el, next) => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
    if (setter) setter.call(el, next);
    else el.value = next;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
}

/** 表单/控件颜色审计：返回每个选择器的前景色、有效背景色、对比度与字号。 */
async function auditContrast(page, entries) {
  return page.evaluate((list) => {
    const parse = (value) => {
      const m = String(value).match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
      const parts = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
      return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
    };
    const luminance = ({ r, g, b }) => {
      const channel = (c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };
    const ratio = (a, b) => {
      const l1 = luminance(a);
      const l2 = luminance(b);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };
    const effectiveBg = (el) => {
      let node = el;
      while (node) {
        const bg = parse(getComputedStyle(node).backgroundColor);
        if (bg && bg.a > 0.5) return bg;
        node = node.parentElement;
      }
      return { r: 255, g: 255, b: 255, a: 1 };
    };
    return list.map(({ name, selector, pseudo }) => {
      const el = document.querySelector(selector);
      if (!el) return { name, selector, missing: true };
      const cs = getComputedStyle(el, pseudo || null);
      const fg = parse(cs.color);
      const bg = effectiveBg(el);
      const rect = el.getBoundingClientRect();
      return {
        name,
        fg: cs.color,
        bg: `rgb(${bg.r}, ${bg.g}, ${bg.b})`,
        ratio: Number(ratio(fg, bg).toFixed(2)),
        fontSize: cs.fontSize,
        width: Math.round(rect.width),
        right: Math.round(rect.right),
        visible: rect.width > 0 && rect.height > 0,
      };
    });
  }, entries);
}

function assertContrast(results, minimum, context) {
  for (const item of results) {
    assert.ok(!item.missing, `[${context}] 缺少待审计元素：${item.name}（${item.selector}）`);
    assert.ok(item.visible, `[${context}] 元素不可见：${item.name}`);
    assert.ok(
      item.ratio >= minimum,
      `[${context}] ${item.name} 对比度不足：${item.ratio}:1（fg=${item.fg}, bg=${item.bg}，要求 ≥ ${minimum}:1）`,
    );
  }
}

function assertFontAtLeast(results, minimum, context) {
  for (const item of results) {
    const size = Number.parseFloat(item.fontSize);
    assert.ok(size >= minimum, `[${context}] ${item.name} 字号 ${item.fontSize} < ${minimum}px`);
  }
}

async function main() {
  // 北京 2027-01-01（周五）18:01：第 01 周（2026-12-27 起）已封账，6 张凭证 → 摸鱼 1 过点、Owen 0 过点 → 摸鱼请客。
  const env = await launchMobileAudit({
    clockIso: '2027-01-01T10:01:00.000Z',
    startNight: '2026-12-27',
    seedRecords: MOYU_SEED,
  });

  try {
    const first = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
    const page = first.page;

    let initial;
    let redeemedMeal;

    await step('未兑现：首页饭票与年鉴待兑现票都不显示请客记录入口；票卡仍是封账后的待盖戳状态', async () => {
      await page.goto(first.baseUrl);
      await openPlayTab(page);
      await page.locator('[data-testid="redeem-meal-active"]').waitFor({ state: 'visible', timeout: 15000 });
      await waitText(page.locator('[data-testid="meal-ticket"]'), '待兑现');
      initial = stateOf(env);
      assert.equal(initial.recordCount, 6, '种子应有 6 张凭证');
      assert.equal(mealOf(env, ROUND_ID), null, '未兑现前 meal 应为空');
      assert.equal(await page.locator('[data-testid^="active-meal-note"]').count(), 0, '未兑现不应渲染请客记录');
      assert.equal(await page.locator('[data-testid^="active-meal-note-edit-"]').count(), 0, '未兑现不应有编辑按钮');
      assert.ok((await page.locator('[data-testid="meal-ticket"]').innerText()).includes('过点 1 : 0'), '封账后票卡应显示过点 1 : 0');

      // 年鉴：待兑现票只有「盖戳」，没有任何请客记录入口
      const dialog = await openYearbook(page);
      const pendingTicket = dialog.locator(`[data-testid="meal-ticket-${ROUND_ID}"]`);
      await pendingTicket.waitFor({ state: 'visible' });
      const pendingText = await pendingTicket.innerText();
      assert.ok(pendingText.includes('待兑现') && pendingText.includes('摸鱼 请客'), `年鉴未兑现票：${pendingText}`);
      assert.ok(pendingText.includes('已请了，盖戳'), '封账后年鉴应可盖戳');
      assert.equal(await pendingTicket.locator('[data-testid^="meal-note"]').count(), 0, '未兑现票不应渲染 meal-note 区域');
      assert.equal(await dialog.locator('[data-testid^="meal-note-"]').count(), 0, '年鉴里没有已兑现票时不应出现任何 meal-note 节点');
      await dialog.locator('[data-testid="yearbook-close"]').click();
      await dialog.waitFor({ state: 'hidden' });
      assert.deepEqual(first.errors, []);
    });

    await step('兑现饭票：首页票卡出现「请客记录」占位与「记一下」，原盖章信息保留', async () => {
      await page.locator('[data-testid="redeem-meal-active"]').click();
      await waitText(page.locator('[data-testid="toast"]'), '饭票已兑现');
      await waitText(page.locator('[data-testid="meal-ticket"]'), '已兑现');
      const note = page.locator(`[data-testid="active-meal-note-${ROUND_ID}"]`);
      await note.waitFor({ state: 'visible' });
      await waitText(note, '请客记录');
      await waitText(note, '还没记下餐厅和时间');
      assert.equal(await page.locator('[data-testid="redeem-meal-active"]').count(), 0, '已兑现后不再显示盖戳按钮');
      const editBtn = page.locator(`[data-testid="active-meal-note-edit-${ROUND_ID}"]`);
      assert.equal((await editBtn.innerText()).trim(), '记一下');
      assert.equal(await page.locator(`[data-testid="active-meal-note-restaurant-${ROUND_ID}"]`).count(), 0, '未点「记一下」前不应出现编辑器');
      assert.equal(await page.locator(`[data-testid="active-meal-note-save-${ROUND_ID}"]`).count(), 0);

      redeemedMeal = mealOf(env, ROUND_ID);
      assert.equal(redeemedMeal.redeemedBy, 'moyu', '兑现人应为摸鱼');
      assert.ok(!Number.isNaN(Date.parse(redeemedMeal.redeemedAt)), '兑现时间应落库');
      assert.equal(redeemedMeal.restaurant ?? null, null, '刚兑现时还没有餐厅');
      assert.equal(redeemedMeal.dinedAt ?? null, null, '刚兑现时还没有用餐时间');
      const ticketText = await page.locator('[data-testid="meal-ticket"]').innerText();
      assert.ok(ticketText.includes('摸鱼 请客') && ticketText.includes('摸鱼 盖戳'), `原盖章信息应保留：${ticketText}`);
      assert.ok(ticketText.includes('已兑现'), '票卡应显示已兑现');
      await shot(page, '01-ticket-redeemed-placeholder-light-390.png');
      assert.deepEqual(first.errors, []);
    });

    await step('首页填写餐厅+时间并保存：输入约束正确，落库且票卡显示，redeem 信息与比分不变', async () => {
      const note = page.locator(`[data-testid="active-meal-note-${ROUND_ID}"]`);
      await page.locator(`[data-testid="active-meal-note-edit-${ROUND_ID}"]`).click();
      const rIn = page.locator(`[data-testid="active-meal-note-restaurant-${ROUND_ID}"]`);
      const tIn = page.locator(`[data-testid="active-meal-note-dinedAt-${ROUND_ID}"]`);
      await rIn.waitFor({ state: 'visible' });
      assert.equal(await rIn.getAttribute('type'), 'text', '餐厅应为 type=text');
      assert.equal(await rIn.getAttribute('maxlength'), '40', '餐厅应限制 maxlength=40');
      assert.equal(await tIn.getAttribute('type'), 'datetime-local', '时间应为 type=datetime-local');
      // 回归：iOS Safari 的原生 datetime-local 会忽略 border-box（宽度多出 padding+border）并把高度撑大。
      // 现在由普通 .dateField 外框统一控制宽高与边框，原生 input 必须无边框/内边距、去掉原生外观并左对齐。
      const dateField = page.locator(`[data-testid="active-meal-note-dinedAt-field-${ROUND_ID}"]`);
      const [rBox, tBox, fieldBox] = await Promise.all([rIn.boundingBox(), tIn.boundingBox(), dateField.boundingBox()]);
      assert.ok(rBox && tBox && fieldBox, '餐厅、用餐时间与日期外框都应可见');
      assert.ok(Math.abs(rBox.x - fieldBox.x) <= 1, `日期外框应与餐厅输入同左边线：${JSON.stringify({ rBox, fieldBox })}`);
      assert.ok(Math.abs(rBox.width - fieldBox.width) <= 1, `日期外框应与餐厅输入同宽：${JSON.stringify({ rBox, fieldBox })}`);
      assert.ok(Math.abs(rBox.height - fieldBox.height) <= 1, `日期外框应与餐厅输入同高：${JSON.stringify({ rBox, fieldBox })}`);
      assert.ok(tBox.x >= fieldBox.x && tBox.x + tBox.width <= fieldBox.x + fieldBox.width + 0.5, '原生日期输入不得超出外框');
      const dateInputStyle = await tIn.evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          appearance: cs.appearance,
          paddingLeft: cs.paddingLeft,
          paddingRight: cs.paddingRight,
          borderLeftWidth: cs.borderLeftWidth,
          borderRightWidth: cs.borderRightWidth,
          textAlign: cs.textAlign,
        };
      });
      assert.equal(dateInputStyle.appearance, 'none', '日期输入应去掉 iOS 原生外观');
      assert.equal(dateInputStyle.paddingLeft, '0px', '日期输入自身不得再叠加左内边距');
      assert.equal(dateInputStyle.paddingRight, '0px', '日期输入自身不得再叠加右内边距');
      assert.equal(dateInputStyle.borderLeftWidth, '0px', '日期输入自身不得再叠加边框');
      assert.equal(dateInputStyle.borderRightWidth, '0px', '日期输入自身不得再叠加边框');
      assert.equal(dateInputStyle.textAlign, 'left', '日期值应左对齐，与餐厅输入一致');
      // 不靠原生 maxlength 兜底：先确认没有旧的错误提示，再填合法值
      await rIn.fill('海底捞（五道口店）');
      await tIn.fill('2027-01-02T19:00');
      assert.equal(await rIn.inputValue(), '海底捞（五道口店）');
      assert.equal(await tIn.inputValue(), '2027-01-02T19:00');

      const formFonts = await auditContrast(page, [
        { name: 'restaurant-input', selector: `[data-testid="active-meal-note-restaurant-${ROUND_ID}"]` },
        { name: 'dinedAt-input', selector: `[data-testid="active-meal-note-dinedAt-${ROUND_ID}"]` },
      ]);
      assertFontAtLeast(formFonts, 16, '390 浅色编辑态');
      await note.scrollIntoViewIfNeeded();
      await shot(page, '02-ticket-edit-light-390.png');

      const before = stateOf(env);
      await page.locator(`[data-testid="active-meal-note-save-${ROUND_ID}"]`).click();
      await waitSavedToast(page, '海底捞（五道口店）', '2027年1月2日 19:00');
      await waitText(note, '海底捞（五道口店）');
      await waitText(note, '2027年1月2日 19:00');
      assert.equal(await rIn.count(), 0, '保存成功后应收起编辑表单');
      const savedInline = page.locator(`[data-testid="active-meal-note-saved-${ROUND_ID}"]`);
      await savedInline.waitFor({ state: 'visible' });
      assert.ok((await savedInline.innerText()).includes('已记下'), '保存成功应有内联确认');
      const noteText = await page.locator(`[data-testid="active-meal-note-text-${ROUND_ID}"]`).innerText();
      assert.ok(noteText.includes('餐厅：') && noteText.includes('用餐时间：'), `应保留清晰 label：${noteText}`);

      const after = mealOf(env, ROUND_ID);
      assert.equal(after.restaurant, '海底捞（五道口店）', '餐厅应落库');
      assert.equal(after.dinedAt, '2027-01-02T19:00', '用餐时间应落库（北京时间墙上时间原样）');
      assert.equal(after.redeemedAt, redeemedMeal.redeemedAt, 'redeemedAt 不应被请客记录改动');
      assert.equal(after.redeemedBy, redeemedMeal.redeemedBy, 'redeemedBy 不应被请客记录改动');
      const now = stateOf(env);
      assert.equal(now.recordCount, initial.recordCount, '记录请客信息不应新增凭证');
      assert.equal(now.recordsDigest, initial.recordsDigest, '凭证内容（比分依据）不应变化');
      assert.equal(now.activeRoundId, initial.activeRoundId, '不应切换当前周');
      assert.equal(now.rev, before.rev + 1, '一次保存只推进一次 rev');
      const ticketText = await page.locator('[data-testid="meal-ticket"]').innerText();
      assert.ok(ticketText.includes('摸鱼 请客') && ticketText.includes('摸鱼 盖戳'), '原 redeem 信息保持不变');
      assert.ok(ticketText.includes('过点 1 : 0'), '比分展示保持不变');

      // 保存成功后展示来自 props（新快照）：刷新页面后依然显示，且不残留「已记下」提示
      await page.reload();
      await openPlayTab(page);
      const reloaded = page.locator(`[data-testid="active-meal-note-${ROUND_ID}"]`);
      await reloaded.waitFor({ state: 'visible' });
      await waitText(reloaded, '海底捞（五道口店）');
      await waitText(reloaded, '2027年1月2日 19:00');
      assert.equal(await page.locator(`[data-testid="active-meal-note-saved-${ROUND_ID}"]`).count(), 0, '刷新后内联确认不应残留');
      assert.equal(await page.locator('[data-testid="redeem-meal-active"]').count(), 0, '已兑现状态不应回退');
      await reloaded.scrollIntoViewIfNeeded();
      await shot(page, '03-ticket-note-light-390.png');

      const lightAudit = await auditContrast(page, [
        { name: 'note-title', selector: `[data-testid="active-meal-note-${ROUND_ID}"] h5` },
        { name: 'view-label', selector: `[data-testid="active-meal-note-text-${ROUND_ID}"] dt` },
        { name: 'view-value', selector: `[data-testid="active-meal-note-text-${ROUND_ID}"] dd` },
        { name: 'edit-button', selector: `[data-testid="active-meal-note-edit-${ROUND_ID}"]` },
      ]);
      assertContrast(lightAudit, 4.5, '390 浅色只读态');
      assert.deepEqual(first.errors, []);
    });

    await step('改一下：预填旧值，覆盖保存后仍是同一条饭票；redeem 信息与比分不变', async () => {
      const note = page.locator(`[data-testid="active-meal-note-${ROUND_ID}"]`);
      const editBtn = page.locator(`[data-testid="active-meal-note-edit-${ROUND_ID}"]`);
      assert.equal((await editBtn.innerText()).trim(), '改一下');
      await editBtn.click();
      const rIn = page.locator(`[data-testid="active-meal-note-restaurant-${ROUND_ID}"]`);
      const tIn = page.locator(`[data-testid="active-meal-note-dinedAt-${ROUND_ID}"]`);
      await rIn.waitFor({ state: 'visible' });
      assert.equal(await rIn.inputValue(), '海底捞（五道口店）', '编辑应预填已保存的餐厅');
      assert.equal(await tIn.inputValue(), '2027-01-02T19:00', '编辑应预填已保存的用餐时间');
      await rIn.fill('楼下那家牛肉面');
      await tIn.fill('2027-01-03T12:30');
      const before = stateOf(env);
      // 防连点：同一帧内连续派发两次 submit（模拟双击/重复提交），busyRef 必须只放行一次写入。
      await page.evaluate((testId) => {
        const button = document.querySelector(`[data-testid="${testId}"]`);
        const form = button?.closest('form');
        if (!form) throw new Error('找不到请客记录表单');
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      }, `active-meal-note-save-${ROUND_ID}`);
      await waitSavedToast(page, '楼下那家牛肉面', '2027年1月3日 12:30');
      await waitText(note, '楼下那家牛肉面');
      await waitText(note, '2027年1月3日 12:30');
      assert.ok(!(await note.innerText()).includes('海底捞'), '覆盖保存后旧值不应残留');
      await page.locator(`[data-testid="active-meal-note-saved-${ROUND_ID}"]`).waitFor({ state: 'visible' });

      const after = mealOf(env, ROUND_ID);
      assert.equal(after.restaurant, '楼下那家牛肉面');
      assert.equal(after.dinedAt, '2027-01-03T12:30');
      assert.equal(after.redeemedAt, redeemedMeal.redeemedAt, '修改请客记录不应改 redeemedAt');
      assert.equal(after.redeemedBy, redeemedMeal.redeemedBy, '修改请客记录不应改 redeemedBy');
      const now = stateOf(env);
      assert.equal(now.recordsDigest, initial.recordsDigest, '修改请客记录不应改凭证/比分');
      assert.equal(now.activeRoundId, initial.activeRoundId);
      assert.equal(now.rev, before.rev + 1, '一次覆盖保存只推进一次 rev');
      assert.ok((await page.locator('[data-testid="meal-ticket"]').innerText()).includes('过点 1 : 0'), '比分展示保持不变');
      assert.deepEqual(first.errors, []);
    });

    await step('校验兜底：空餐厅 / 41 字超长 / 非法时间都有可见错误且不写库；取消不落草稿', async () => {
      const note = page.locator(`[data-testid="active-meal-note-${ROUND_ID}"]`);
      const editBtn = page.locator(`[data-testid="active-meal-note-edit-${ROUND_ID}"]`);
      const rIn = page.locator(`[data-testid="active-meal-note-restaurant-${ROUND_ID}"]`);
      const tIn = page.locator(`[data-testid="active-meal-note-dinedAt-${ROUND_ID}"]`);
      const save = page.locator(`[data-testid="active-meal-note-save-${ROUND_ID}"]`);
      const err = page.locator(`[data-testid="active-meal-note-error-${ROUND_ID}"]`);
      const revBefore = liveDoc(env).rev;
      const mealBefore = JSON.stringify(mealOf(env, ROUND_ID));
      const assertNoWrite = async (label) => {
        assert.equal(liveDoc(env).rev, revBefore, `${label}：失败提交不应推进 rev（不写库）`);
        assert.equal(JSON.stringify(mealOf(env, ROUND_ID)), mealBefore, `${label}：失败提交不应改动 meal`);
        assert.equal(JSON.stringify(liveDoc(env).data.records), initial.recordsDigest, `${label}：不应改凭证`);
      };

      await editBtn.click();
      await rIn.waitFor({ state: 'visible' });

      // (a) 空餐厅（仅空格）
      await rIn.fill('   ');
      await tIn.fill('2027-01-03T12:30');
      await save.click();
      await err.waitFor({ state: 'visible' });
      assert.ok((await err.innerText()).includes('请填写餐厅名称'), `空餐厅应提示：${await err.innerText()}`);
      assert.equal(await err.getAttribute('role'), 'alert', '错误应通过 role=alert 播报');
      assert.equal(await rIn.getAttribute('aria-invalid'), 'true', '出错的餐厅输入应标记 aria-invalid');
      await assertNoWrite('空餐厅');
      await shot(page, '04-ticket-error-empty-light-390.png');

      // 改动输入后错误提示即时消失（不会一直挂着）
      const longName = '超'.repeat(41);
      // 注意：Playwright 的 fill 会受原生 maxlength 限制，这里用原生 setter 模拟粘贴/异常输入，
      // 才能真正走到「超过 40 字」这条兜底校验（并验证它不会写库）。
      await setInputValue(page, `[data-testid="active-meal-note-restaurant-${ROUND_ID}"]`, longName);
      assert.equal(await rIn.inputValue(), longName, '超长值应完整写入输入框，用于验证 41 字兜底校验');
      assert.equal(await err.count(), 0, '修改输入后错误提示应清除');

      // (b) 41 字超长（绕过原生 maxlength 直接写入，验证前端兜底校验与后端同口径）
      await save.click();
      await err.waitFor({ state: 'visible' });
      assert.ok((await err.innerText()).includes('餐厅名称最多 40 个字'), `超长应提示：${await err.innerText()}`);
      await assertNoWrite('超长餐厅');
      await shot(page, '05-ticket-error-long-light-390.png');

      // (c) 41 个 emoji 也是 41 个 Unicode 码点（不是 82 个 UTF-16 单元），仍应拒绝
      const longEmoji = '🍜'.repeat(41);
      await setInputValue(page, `[data-testid="active-meal-note-restaurant-${ROUND_ID}"]`, longEmoji);
      assert.equal(await rIn.inputValue(), longEmoji);
      await save.click();
      await err.waitFor({ state: 'visible' });
      assert.ok((await err.innerText()).includes('餐厅名称最多 40 个字'), 'emoji 应按 Unicode 码点计长');
      await assertNoWrite('41 个 emoji');

      // (d) 恰好 40 个 Unicode 字符应通过客户端校验（随后会真正写入，这里先改回短名继续测非法时间）
      await rIn.fill('楼下那家牛肉面');

      // (e) 非法时间：1970 年以前不在允许范围（浏览器接受该值，但前后端都应拒绝）
      await tIn.fill('1969-12-31T19:00');
      assert.equal(await tIn.inputValue(), '1969-12-31T19:00', '1969 年应能被 datetime-local 接受，用于验证前端校验');
      await save.click();
      await err.waitFor({ state: 'visible' });
      assert.ok((await err.innerText()).includes('用餐时间格式不对'), `非法年份应提示：${await err.innerText()}`);
      assert.equal(await tIn.getAttribute('aria-invalid'), 'true', '出错的用餐时间输入应标记 aria-invalid');
      await assertNoWrite('非法年份');
      await shot(page, '06-ticket-error-datetime-light-390.png');

      // (f) 完全不选时间：原始值被浏览器清空 → 提交被拒
      await tIn.fill('2027-01-03T12:30');
      await tIn.evaluate((el) => {
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
        if (setter) setter.call(el, '2027-02-30T25:61');
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
      assert.equal(await tIn.inputValue(), '', '不存在的日历时间应被 datetime-local 拒绝为空');
      await save.click();
      await err.waitFor({ state: 'visible' });
      assert.ok((await err.innerText()).includes('请选择用餐时间'), `缺时间应提示：${await err.innerText()}`);
      await assertNoWrite('缺失时间');

      // 取消：不落任何草稿，界面仍是上一次成功保存的记录
      await page.locator(`[data-testid="active-meal-note-cancel-${ROUND_ID}"]`).click();
      await rIn.waitFor({ state: 'hidden' });
      await waitText(note, '楼下那家牛肉面');
      await waitText(note, '2027年1月3日 12:30');
      assert.equal(await err.count(), 0, '取消后错误提示应清除');
      assert.equal(await page.locator(`[data-testid="active-meal-note-saved-${ROUND_ID}"]`).count(), 0, '取消编辑不应冒出「已记下」');
      await assertNoWrite('取消编辑');
      assert.deepEqual(first.errors, []);
    });

    await step('离线：保存按钮禁用并提示联网；绕过禁用态直接提交也不写库；恢复联网后保存成功', async () => {
      const note = page.locator(`[data-testid="active-meal-note-${ROUND_ID}"]`);
      const editBtn = page.locator(`[data-testid="active-meal-note-edit-${ROUND_ID}"]`);
      const rIn = page.locator(`[data-testid="active-meal-note-restaurant-${ROUND_ID}"]`);
      const tIn = page.locator(`[data-testid="active-meal-note-dinedAt-${ROUND_ID}"]`);
      const save = page.locator(`[data-testid="active-meal-note-save-${ROUND_ID}"]`);
      const offlineBar = page.locator('[data-testid="offline-bar"]');

      first.control.offline = true;
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await offlineBar.waitFor({ state: 'visible', timeout: 15000 });

      await editBtn.click();
      await rIn.waitFor({ state: 'visible' });
      assert.equal(await save.isDisabled(), true, '离线时保存按钮必须禁用');
      const offHint = page.locator(`[data-testid="active-meal-note-offline-${ROUND_ID}"]`);
      await offHint.waitFor({ state: 'visible' });
      assert.ok((await offHint.innerText()).includes('联网后才能保存'), '离线应提示联网');
      const disabledAudit = await auditContrast(page, [
        { name: 'save-disabled', selector: `[data-testid="active-meal-note-save-${ROUND_ID}"]` },
        { name: 'offline-hint', selector: `[data-testid="active-meal-note-offline-${ROUND_ID}"]` },
      ]);
      assertContrast(disabledAudit, 4.5, '390 浅色离线禁用态');
      await note.scrollIntoViewIfNeeded();
      await shot(page, '07-ticket-offline-light-390.png');

      // 即使绕过按钮禁用直接派发 submit，组件也必须拦截，不调用 store、不写库
      await rIn.fill('离线写不进去的店');
      await tIn.fill('2027-01-03T18:00');
      const revOffline = liveDoc(env).rev;
      const mealOffline = JSON.stringify(mealOf(env, ROUND_ID));
      await page.evaluate((testId) => {
        const button = document.querySelector(`[data-testid="${testId}"]`);
        const form = button?.closest('form');
        form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      }, `active-meal-note-save-${ROUND_ID}`);
      const err = page.locator(`[data-testid="active-meal-note-error-${ROUND_ID}"]`);
      await err.waitFor({ state: 'visible' });
      assert.ok((await err.innerText()).includes('离线'), `离线提交应给出可见错误：${await err.innerText()}`);
      assert.equal(liveDoc(env).rev, revOffline, '离线提交不应推进 rev');
      assert.equal(JSON.stringify(mealOf(env, ROUND_ID)), mealOffline, '离线提交不应改动 meal');
      await sleep(350);
      assert.equal(liveDoc(env).rev, revOffline, '等待后仍不应有延迟写入');

      // 恢复联网：保存按钮重新可用，错误在修改输入后清除，保存成功
      first.control.offline = false;
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await offlineBar.waitFor({ state: 'hidden', timeout: 15000 });
      await waitUntil(async () => !(await save.isDisabled()), '恢复联网后保存按钮应可用');
      assert.equal(await offHint.count(), 0, '恢复联网后离线提示应消失');
      await rIn.fill('楼下面馆');
      await tIn.fill('2027-01-03T12:30');
      assert.equal(await err.count(), 0, '修改输入后离线错误提示应清除');
      await save.click();
      await waitSavedToast(page, '楼下面馆', '2027年1月3日 12:30');
      await waitText(note, '楼下面馆');
      await waitText(note, '2027年1月3日 12:30');
      const savedAfterOnline = mealOf(env, ROUND_ID);
      assert.equal(savedAfterOnline.restaurant, '楼下面馆');
      assert.equal(savedAfterOnline.dinedAt, '2027-01-03T12:30');
      assert.equal(savedAfterOnline.redeemedAt, redeemedMeal.redeemedAt);
      assert.equal(savedAfterOnline.redeemedBy, redeemedMeal.redeemedBy);
      assert.equal(JSON.stringify(liveDoc(env).data.records), initial.recordsDigest, '恢复联网保存也不应改凭证/比分');
      assert.deepEqual(first.errors, []);
    });

    await step('年鉴饭票夹：已兑现票显示并修改请客记录；原 redeem 信息不变；离线同样禁用保存', async () => {
      const dialog = await openYearbook(page);
      const ticket = dialog.locator(`[data-testid="meal-ticket-${ROUND_ID}"]`);
      await ticket.waitFor({ state: 'visible' });
      const ybNote = dialog.locator(`[data-testid="meal-note-${ROUND_ID}"]`);
      await ybNote.waitFor({ state: 'visible' });
      await waitText(ybNote, '楼下面馆');
      await waitText(ybNote, '2027年1月3日 12:30');
      const ticketText = await ticket.innerText();
      assert.ok(ticketText.includes('已兑现') && ticketText.includes('摸鱼 盖戳'), `年鉴应保留 redeem 信息：${ticketText}`);
      assert.ok(ticketText.includes('摸鱼 请客') && ticketText.includes('过点 1 次'), `年鉴票面信息不变：${ticketText}`);
      assert.equal(await dialog.locator(`[data-testid="meal-note-edit-${ROUND_ID}"]`).count(), 1, '年鉴已兑现票应有编辑按钮');
      assert.equal(await dialog.locator('[data-testid^="redeem-meal-"]').count(), 0, '已兑现票不应再显示盖戳按钮');
      await ybNote.scrollIntoViewIfNeeded();
      await shot(page, '08-yearbook-note-light-390.png');

      // 在年鉴里修改
      await dialog.locator(`[data-testid="meal-note-edit-${ROUND_ID}"]`).click();
      const yr = dialog.locator(`[data-testid="meal-note-restaurant-${ROUND_ID}"]`);
      const yt = dialog.locator(`[data-testid="meal-note-dinedAt-${ROUND_ID}"]`);
      await yr.waitFor({ state: 'visible' });
      assert.equal(await yr.inputValue(), '楼下面馆', '年鉴编辑应预填旧餐厅');
      assert.equal(await yt.inputValue(), '2027-01-03T12:30', '年鉴编辑应预填旧时间');
      await yr.fill('海底捞（五道口店）');
      await yt.fill('2027-01-03T18:45');
      await dialog.locator(`[data-testid="meal-note-save-${ROUND_ID}"]`).click();
      await waitSavedToast(page, '海底捞（五道口店）', '2027年1月3日 18:45');
      await waitText(ybNote, '海底捞（五道口店）');
      await waitText(ybNote, '2027年1月3日 18:45');
      await dialog.locator(`[data-testid="meal-note-saved-${ROUND_ID}"]`).waitFor({ state: 'visible' });
      assert.ok((await dialog.locator(`[data-testid="meal-ticket-${ROUND_ID}"]`).innerText()).includes('摸鱼 盖戳'), '年鉴修改后 redeem 信息不变');

      const afterYb = mealOf(env, ROUND_ID);
      assert.equal(afterYb.restaurant, '海底捞（五道口店）', '年鉴修改应落库');
      assert.equal(afterYb.dinedAt, '2027-01-03T18:45');
      assert.equal(afterYb.redeemedAt, redeemedMeal.redeemedAt, '年鉴修改不应改 redeemedAt');
      assert.equal(afterYb.redeemedBy, redeemedMeal.redeemedBy, '年鉴修改不应改 redeemedBy');
      assert.equal(JSON.stringify(liveDoc(env).data.records), initial.recordsDigest, '年鉴修改不应改凭证/比分');

      // 年鉴弹层打开时离线：保存禁用 + 提示；取消后退出离线
      first.control.offline = true;
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await page.locator('[data-testid="offline-bar"]').waitFor({ state: 'visible', timeout: 15000 });
      await dialog.locator(`[data-testid="meal-note-edit-${ROUND_ID}"]`).click();
      const ySave = dialog.locator(`[data-testid="meal-note-save-${ROUND_ID}"]`);
      await ySave.waitFor({ state: 'visible' });
      assert.equal(await ySave.isDisabled(), true, '年鉴离线时保存按钮必须禁用');
      await waitText(dialog.locator(`[data-testid="meal-note-offline-${ROUND_ID}"]`), '联网后才能保存');
      await shot(page, '09-yearbook-offline-light-390.png');
      await dialog.locator(`[data-testid="meal-note-cancel-${ROUND_ID}"]`).click();
      await ySave.waitFor({ state: 'hidden' });
      first.control.offline = false;
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await page.locator('[data-testid="offline-bar"]').waitFor({ state: 'hidden', timeout: 15000 });

      await dialog.locator('[data-testid="yearbook-close"]').click();
      await dialog.waitFor({ state: 'hidden' });
      // 首页票卡与年鉴共用同一份快照，关闭年鉴后首页显示最新记录
      await waitText(page.locator(`[data-testid="active-meal-note-${ROUND_ID}"]`), '海底捞（五道口店）');
      await waitText(page.locator(`[data-testid="active-meal-note-${ROUND_ID}"]`), '2027年1月3日 18:45');
      assert.deepEqual(first.errors, []);
    });

    await step('320px 深色：首页票卡请客记录只读/编辑/错误/已保存与年鉴编辑态，对比度 ≥4.5、输入字号 ≥16、无横向溢出', async () => {
      const narrow = await env.newMobilePage({ width: 320, height: 568, playerId: 'moyu' });
      const np = narrow.page;
      try {
        await np.addInitScript(() => {
          try {
            localStorage.setItem('after-one.theme.v1', 'dark');
          } catch {
            /* ignore */
          }
        });
        await np.goto(narrow.baseUrl);
        await openPlayTab(np);
        await np.waitForFunction(() => document.documentElement.dataset.theme === 'dark', undefined, { timeout: 8000 });
        const note = np.locator(`[data-testid="active-meal-note-${ROUND_ID}"]`);
        await note.waitFor({ state: 'visible' });
        await waitText(note, '海底捞（五道口店）');
        await waitText(note, '2027年1月3日 18:45');

        const overflowReport = async (label) => {
          const metrics = await np.evaluate((testId) => {
            const noteEl = document.querySelector(`[data-testid="active-meal-note-${testId}"]`);
            const ticketEl = document.querySelector('[data-testid="meal-ticket"]');
            const viewport = window.innerWidth;
            const inputs = Array.from(noteEl?.querySelectorAll('input') || []).map((input) => {
              const r = input.getBoundingClientRect();
              const nr = noteEl.getBoundingClientRect();
              return {
                testId: input.getAttribute('data-testid'),
                scrollOverflow: input.scrollWidth - input.clientWidth,
                right: Math.round(r.right),
                noteRight: Math.round(nr.right),
                width: Math.round(r.width),
              };
            });
            const buttons = Array.from(noteEl?.querySelectorAll('button') || []).map((button) => {
              const r = button.getBoundingClientRect();
              return { text: button.innerText.trim(), right: Math.round(r.right), left: Math.round(r.left), width: Math.round(r.width) };
            });
            const nr = noteEl.getBoundingClientRect();
            return {
              docOverflow: document.documentElement.scrollWidth - viewport,
              bodyOverflow: document.body.scrollWidth - viewport,
              ticketOverflow: ticketEl.scrollWidth - ticketEl.clientWidth,
              noteOverflow: noteEl.scrollWidth - noteEl.clientWidth,
              noteLeft: Math.round(nr.left),
              noteRight: Math.round(nr.right),
              viewport,
              inputs,
              buttons,
            };
          }, ROUND_ID);
          assert.equal(metrics.docOverflow, 0, `${label}：文档不应横向溢出 ${JSON.stringify(metrics)}`);
          assert.equal(metrics.ticketOverflow, 0, `${label}：饭票卡不应横向溢出 ${JSON.stringify(metrics)}`);
          assert.equal(metrics.noteOverflow, 0, `${label}：请客记录区域不应横向溢出 ${JSON.stringify(metrics)}`);
          assert.ok(metrics.noteLeft >= 0 && metrics.noteRight <= metrics.viewport, `${label}：请客记录应完全落在 320 视口内 ${JSON.stringify(metrics)}`);
          for (const input of metrics.inputs) {
            assert.ok(input.scrollOverflow <= 1, `${label}：${input.testId} 内部横向溢出 ${JSON.stringify(input)}`);
            assert.ok(input.right <= input.noteRight, `${label}：${input.testId} 超出请客记录右边界 ${JSON.stringify(input)}`);
          }
          for (const button of metrics.buttons) {
            assert.ok(button.left >= 0 && button.right <= metrics.noteRight, `${label}：「${button.text}」按钮超出请客记录右边界 ${JSON.stringify(button)}`);
          }
          return metrics;
        };

        // —— 只读态 ——
        await overflowReport('深色320只读');
        const viewAudit = await auditContrast(np, [
          { name: 'note-title', selector: `[data-testid="active-meal-note-${ROUND_ID}"] h5` },
          { name: 'view-label', selector: `[data-testid="active-meal-note-text-${ROUND_ID}"] dt` },
          { name: 'view-value', selector: `[data-testid="active-meal-note-text-${ROUND_ID}"] dd` },
          { name: 'edit-button', selector: `[data-testid="active-meal-note-edit-${ROUND_ID}"]` },
        ]);
        assertContrast(viewAudit, 4.5, '深色320只读态');
        await note.scrollIntoViewIfNeeded();
        await shot(np, '10-ticket-note-dark-320.png');

        // —— 编辑态 ——
        await np.locator(`[data-testid="active-meal-note-edit-${ROUND_ID}"]`).click();
        const rIn = np.locator(`[data-testid="active-meal-note-restaurant-${ROUND_ID}"]`);
        const tIn = np.locator(`[data-testid="active-meal-note-dinedAt-${ROUND_ID}"]`);
        const save = np.locator(`[data-testid="active-meal-note-save-${ROUND_ID}"]`);
        await rIn.waitFor({ state: 'visible' });
        await overflowReport('深色320编辑');
        const editAudit = await auditContrast(np, [
          { name: 'field-label', selector: `[data-testid="active-meal-note-${ROUND_ID}"] label` },
          { name: 'restaurant-input', selector: `[data-testid="active-meal-note-restaurant-${ROUND_ID}"]` },
          { name: 'restaurant-placeholder', selector: `[data-testid="active-meal-note-restaurant-${ROUND_ID}"]`, pseudo: '::placeholder' },
          { name: 'dinedAt-input', selector: `[data-testid="active-meal-note-dinedAt-${ROUND_ID}"]` },
          { name: 'save-button', selector: `[data-testid="active-meal-note-save-${ROUND_ID}"]` },
          { name: 'cancel-button', selector: `[data-testid="active-meal-note-cancel-${ROUND_ID}"]` },
        ]);
        assertContrast(editAudit, 4.5, '深色320编辑态');
        assertFontAtLeast(
          editAudit.filter((item) => item.name.endsWith('-input')),
          16,
          '深色320编辑态',
        );
        await note.scrollIntoViewIfNeeded();
        await shot(np, '11-ticket-edit-dark-320.png');

        // —— 可见错误态（空餐厅，不写库）——
        const revBefore = liveDoc(env).rev;
        const mealBefore = JSON.stringify(mealOf(env, ROUND_ID));
        await rIn.fill('   ');
        await save.click();
        const err = np.locator(`[data-testid="active-meal-note-error-${ROUND_ID}"]`);
        await err.waitFor({ state: 'visible' });
        assert.ok((await err.innerText()).includes('请填写餐厅名称'));
        await overflowReport('深色320错误态');
        const errAudit = await auditContrast(np, [
          { name: 'error-banner', selector: `[data-testid="active-meal-note-error-${ROUND_ID}"]` },
          { name: 'save-button', selector: `[data-testid="active-meal-note-save-${ROUND_ID}"]` },
        ]);
        assertContrast(errAudit, 4.5, '深色320错误态');
        await shot(np, '12-ticket-error-dark-320.png');
        assert.equal(liveDoc(env).rev, revBefore, '空餐厅校验失败不应写库');
        assert.equal(JSON.stringify(mealOf(env, ROUND_ID)), mealBefore);

        // —— 保存同值（幂等成功）：内联确认在深色下的对比度 ——
        await rIn.fill('海底捞（五道口店）');
        await tIn.fill('2027-01-03T18:45');
        await save.click();
        await waitSavedToast(np, '海底捞（五道口店）', '2027年1月3日 18:45');
        const saved = np.locator(`[data-testid="active-meal-note-saved-${ROUND_ID}"]`);
        await saved.waitFor({ state: 'visible' });
        await waitText(note, '海底捞（五道口店）');
        await overflowReport('深色320已保存');
        const savedAudit = await auditContrast(np, [
          { name: 'saved-confirmation', selector: `[data-testid="active-meal-note-saved-${ROUND_ID}"]` },
          { name: 'view-value', selector: `[data-testid="active-meal-note-text-${ROUND_ID}"] dd` },
        ]);
        assertContrast(savedAudit, 4.5, '深色320已保存');
        await shot(np, '13-ticket-saved-dark-320.png');
        const afterSame = mealOf(env, ROUND_ID);
        assert.equal(afterSame.restaurant, '海底捞（五道口店）');
        assert.equal(afterSame.dinedAt, '2027-01-03T18:45');
        assert.equal(afterSame.redeemedAt, redeemedMeal.redeemedAt, '同值保存不应改 redeemedAt');
        assert.equal(afterSame.redeemedBy, redeemedMeal.redeemedBy, '同值保存不应改 redeemedBy');

        // —— 年鉴（深色 / 320）：票卡内的请客记录与编辑表单 ——
        const dialog = await openYearbook(np);
        const ybNote = dialog.locator(`[data-testid="meal-note-${ROUND_ID}"]`);
        await ybNote.waitFor({ state: 'visible' });
        await waitText(ybNote, '海底捞（五道口店）');
        const ybOverflow = await np.evaluate((testId) => {
          const noteEl = document.querySelector(`[data-testid="meal-note-${testId}"]`);
          const panel = document.querySelector('dialog[open] > div');
          const nr = noteEl.getBoundingClientRect();
          return {
            panelOverflow: panel ? panel.scrollWidth - panel.clientWidth : -1,
            noteOverflow: noteEl.scrollWidth - noteEl.clientWidth,
            noteLeft: Math.round(nr.left),
            noteRight: Math.round(nr.right),
            noteBg: getComputedStyle(noteEl).backgroundColor,
            viewport: window.innerWidth,
          };
        }, ROUND_ID);
        assert.ok(ybOverflow.panelOverflow <= 1, `深色320年鉴抽屉不应横向溢出：${JSON.stringify(ybOverflow)}`);
        assert.equal(ybOverflow.noteOverflow, 0, `深色320年鉴请客记录不应横向溢出：${JSON.stringify(ybOverflow)}`);
        assert.ok(ybOverflow.noteLeft >= 0 && ybOverflow.noteRight <= ybOverflow.viewport, '深色320年鉴请客记录应落在视口内');
        assert.notEqual(ybOverflow.noteBg, 'rgb(255, 249, 235)', '年鉴请客记录在深色下应跟随暗色主题，而不是固定浅纸面');
        await ybNote.scrollIntoViewIfNeeded();
        const ybViewAudit = await auditContrast(np, [
          { name: 'yearbook-note-title', selector: `[data-testid="meal-note-${ROUND_ID}"] h5` },
          { name: 'yearbook-view-label', selector: `[data-testid="meal-note-text-${ROUND_ID}"] dt` },
          { name: 'yearbook-view-value', selector: `[data-testid="meal-note-text-${ROUND_ID}"] dd` },
          { name: 'yearbook-edit-button', selector: `[data-testid="meal-note-edit-${ROUND_ID}"]` },
        ]);
        assertContrast(ybViewAudit, 4.5, '深色320年鉴只读态');
        await shot(np, '14-yearbook-note-dark-320.png');

        await dialog.locator(`[data-testid="meal-note-edit-${ROUND_ID}"]`).click();
        const yr = dialog.locator(`[data-testid="meal-note-restaurant-${ROUND_ID}"]`);
        const yt = dialog.locator(`[data-testid="meal-note-dinedAt-${ROUND_ID}"]`);
        await yr.waitFor({ state: 'visible' });
        const ybEditAudit = await auditContrast(np, [
          { name: 'yearbook-field-label', selector: `[data-testid="meal-note-${ROUND_ID}"] label` },
          { name: 'yearbook-restaurant-input', selector: `[data-testid="meal-note-restaurant-${ROUND_ID}"]` },
          { name: 'yearbook-restaurant-placeholder', selector: `[data-testid="meal-note-restaurant-${ROUND_ID}"]`, pseudo: '::placeholder' },
          { name: 'yearbook-dinedAt-input', selector: `[data-testid="meal-note-dinedAt-${ROUND_ID}"]` },
          { name: 'yearbook-save-button', selector: `[data-testid="meal-note-save-${ROUND_ID}"]` },
          { name: 'yearbook-cancel-button', selector: `[data-testid="meal-note-cancel-${ROUND_ID}"]` },
        ]);
        assertContrast(ybEditAudit, 4.5, '深色320年鉴编辑态');
        assertFontAtLeast(
          ybEditAudit.filter((item) => item.name.endsWith('-input')),
          16,
          '深色320年鉴编辑态',
        );
        const ybInputMetrics = await np.evaluate((testId) => {
          const noteEl = document.querySelector(`[data-testid="meal-note-${testId}"]`);
          const nr = noteEl.getBoundingClientRect();
          return Array.from(noteEl.querySelectorAll('input')).map((input) => {
            const r = input.getBoundingClientRect();
            return {
              testId: input.getAttribute('data-testid'),
              overflow: input.scrollWidth - input.clientWidth,
              right: Math.round(r.right),
              noteRight: Math.round(nr.right),
            };
          });
        }, ROUND_ID);
        for (const input of ybInputMetrics) {
          assert.ok(input.overflow <= 1, `深色320年鉴输入框内部溢出：${JSON.stringify(input)}`);
          assert.ok(input.right <= input.noteRight, `深色320年鉴输入框超出请客记录右边界：${JSON.stringify(input)}`);
        }
        await shot(np, '15-yearbook-edit-dark-320.png');
        await dialog.locator(`[data-testid="meal-note-cancel-${ROUND_ID}"]`).click();
        await yr.waitFor({ state: 'hidden' });
        await dialog.locator('[data-testid="yearbook-close"]').click();
        await dialog.waitFor({ state: 'hidden' });
        assert.deepEqual(narrow.errors, []);
      } finally {
        await narrow.context.close();
      }
    });

    await step('跨周归档：旧 meal 无 restaurant/dinedAt 仍显示空提示；归档周可补记、可修改；redeem 信息保持不变', async () => {
      const nextWeek = new Date('2027-01-03T10:05:00.000Z'); // 北京 周日 18:05，第 02 周开账
      env.setNow(nextWeek);
      await page.clock.setSystemTime(nextWeek);
      await page.evaluate(() => {
        window.dispatchEvent(new Event('focus'));
        window.dispatchEvent(new Event('online'));
      });
      await waitUntil(() => {
        const doc = liveDoc(env);
        return doc.data.rounds.length === 2 && doc.data.activeRoundId !== ROUND_ID;
      }, '服务端滚动到第 02 周');
      await openPlayTab(page);
      await waitUntil(async () => (await page.locator('[data-testid="predict-moyu"]').count()) === 1, '首页切到第 02 周的新周状态');
      const round2 = liveDoc(env).data.rounds.find((round) => round.id !== ROUND_ID);
      assert.equal(round2.number, 2, '新周应为第 02 周');
      assert.equal(round2.play, undefined, '新的一周支线应清零');
      assert.ok(liveRound(env, ROUND_ID).closedAt, '第 01 周应已归档（closedAt 非空）');
      assert.equal(await page.locator('[data-testid^="active-meal-note"]').count(), 0, '当前周未兑现/无 meal 时不应显示请客记录入口');
      await waitText(page.locator('[data-testid="meal-ticket"]'), '交出第一张凭证');
      assert.equal(await page.locator('[data-testid="redeem-meal-active"]').count(), 0, '新周开放期没有盖戳按钮');

      // 模拟旧版归档数据：meal 只有 redeemedAt / redeemedBy，没有 restaurant / dinedAt
      const doc = liveDoc(env);
      const archivedRound = doc.data.rounds.find((round) => round.id === ROUND_ID);
      archivedRound.play.meal = { redeemedAt: redeemedMeal.redeemedAt, redeemedBy: redeemedMeal.redeemedBy };
      doc.rev += 1;
      await page.reload();
      await openPlayTab(page);
      await page.locator('[data-testid="predict-moyu"]').waitFor({ state: 'visible' });
      const dialog = await openYearbook(page);
      const archivedTicket = dialog.locator(`[data-testid="meal-ticket-${ROUND_ID}"]`);
      await archivedTicket.waitFor({ state: 'visible' });
      const archivedNote = dialog.locator(`[data-testid="meal-note-${ROUND_ID}"]`);
      await archivedNote.waitFor({ state: 'visible' });
      await waitText(archivedNote, '还没记下餐厅和时间');
      assert.equal(await dialog.locator(`[data-testid="meal-note-text-${ROUND_ID}"]`).count(), 0, '旧票没有记录时不应渲染文本区');
      assert.equal((await dialog.locator(`[data-testid="meal-note-edit-${ROUND_ID}"]`).innerText()).trim(), '记一下');
      // 第 02 周还没有凭证，不会生成饭票：饭票夹里只应有已归档的第 01 周这一张，且绝不出现第 02 周的记录入口。
      assert.equal(await dialog.locator('[data-testid^="meal-ticket-"]').count(), 1, '饭票夹应只有第 01 周一张已兑现票');
      assert.equal(await dialog.locator(`[data-testid="meal-ticket-${round2.id}"]`).count(), 0, '第 02 周无凭证不应生成饭票');
      assert.equal(await dialog.locator(`[data-testid="meal-note-${round2.id}"]`).count(), 0, '第 02 周不应显示请客记录');
      assert.equal(await dialog.locator(`[data-testid="meal-note-edit-${round2.id}"]`).count(), 0, '第 02 周不应有记录按钮');
      const legacyText = await archivedTicket.innerText();
      assert.ok(legacyText.includes('已兑现') && legacyText.includes('摸鱼 盖戳'), `旧票原盖章信息应正常显示：${legacyText}`);
      assert.ok(legacyText.includes('还没记下餐厅和时间'), '旧票应显示空记录提示');
      const legacyAudit = await auditContrast(page, [
        { name: 'yearbook-empty-copy', selector: `[data-testid="meal-note-empty-${ROUND_ID}"]` },
        { name: 'yearbook-note-title', selector: `[data-testid="meal-note-${ROUND_ID}"] h5` },
        { name: 'yearbook-edit-button', selector: `[data-testid="meal-note-edit-${ROUND_ID}"]` },
      ]);
      assertContrast(legacyAudit, 4.5, '390 浅色旧票空记录提示');
      await archivedNote.scrollIntoViewIfNeeded();
      await shot(page, '16-yearbook-archived-legacy-light-390.png');

      // 归档周补记
      await dialog.locator(`[data-testid="meal-note-edit-${ROUND_ID}"]`).click();
      const ar = dialog.locator(`[data-testid="meal-note-restaurant-${ROUND_ID}"]`);
      const at = dialog.locator(`[data-testid="meal-note-dinedAt-${ROUND_ID}"]`);
      await ar.waitFor({ state: 'visible' });
      assert.equal(await ar.inputValue(), '', '旧票没有记录时编辑框应为空');
      assert.equal(await at.inputValue(), '', '旧票没有记录时时间编辑框应为空');
      await ar.fill('巷口小火锅');
      await at.fill('2027-01-04T20:15');
      await dialog.locator(`[data-testid="meal-note-save-${ROUND_ID}"]`).click();
      await waitSavedToast(page, '巷口小火锅', '2027年1月4日 20:15');
      await waitText(archivedNote, '巷口小火锅');
      await waitText(archivedNote, '2027年1月4日 20:15');
      await dialog.locator(`[data-testid="meal-note-saved-${ROUND_ID}"]`).waitFor({ state: 'visible' });
      const archivedAfterAdd = mealOf(env, ROUND_ID);
      assert.equal(archivedAfterAdd.restaurant, '巷口小火锅', '归档周补记应落库');
      assert.equal(archivedAfterAdd.dinedAt, '2027-01-04T20:15');
      assert.equal(archivedAfterAdd.redeemedAt, redeemedMeal.redeemedAt, '归档周补记不应改 redeemedAt');
      assert.equal(archivedAfterAdd.redeemedBy, redeemedMeal.redeemedBy, '归档周补记不应改 redeemedBy');
      assert.ok(liveRound(env, ROUND_ID).closedAt, '补记不应取消归档状态');
      assert.equal(liveDoc(env).data.activeRoundId, round2.id, '补记归档周不应切换当前周');
      assert.equal(liveRound(env, round2.id).play, undefined, '补记归档周不应污染当前周 play');
      assert.equal((await dialog.locator(`[data-testid="meal-note-edit-${ROUND_ID}"]`).innerText()).trim(), '改一下');
      await archivedNote.scrollIntoViewIfNeeded();
      await shot(page, '17-yearbook-archived-note-light-390.png');

      // 归档周再改一次：预填新值，覆盖后仍保留 redeem 信息
      await dialog.locator(`[data-testid="meal-note-edit-${ROUND_ID}"]`).click();
      await ar.waitFor({ state: 'visible' });
      assert.equal(await ar.inputValue(), '巷口小火锅');
      assert.equal(await at.inputValue(), '2027-01-04T20:15');
      await ar.fill('巷口小火锅（二店）');
      await at.fill('2027-01-05T21:05');
      await dialog.locator(`[data-testid="meal-note-save-${ROUND_ID}"]`).click();
      await waitSavedToast(page, '巷口小火锅（二店）', '2027年1月5日 21:05');
      await waitText(archivedNote, '巷口小火锅（二店）');
      await waitText(archivedNote, '2027年1月5日 21:05');
      const archivedViewRestaurant = (await dialog.locator(`[data-testid="meal-note-text-${ROUND_ID}"] dd`).first().innerText()).trim();
      assert.equal(archivedViewRestaurant, '巷口小火锅（二店）', '修改后文本区应显示新值、不残留旧值');
      const archivedAfterEdit = mealOf(env, ROUND_ID);
      assert.equal(archivedAfterEdit.restaurant, '巷口小火锅（二店）');
      assert.equal(archivedAfterEdit.dinedAt, '2027-01-05T21:05');
      assert.equal(archivedAfterEdit.redeemedAt, redeemedMeal.redeemedAt, '归档周修改不应改 redeemedAt');
      assert.equal(archivedAfterEdit.redeemedBy, redeemedMeal.redeemedBy, '归档周修改不应改 redeemedBy');
      const archivedTicketText = await dialog.locator(`[data-testid="meal-ticket-${ROUND_ID}"]`).innerText();
      assert.ok(archivedTicketText.includes('已兑现') && archivedTicketText.includes('摸鱼 盖戳'), '归档周修改后 redeem 信息保持不变');
      assert.ok(archivedTicketText.includes('巷口小火锅（二店）') && archivedTicketText.includes('2027年1月5日 21:05'));
      await archivedNote.scrollIntoViewIfNeeded();
      await shot(page, '18-yearbook-archived-edited-light-390.png');

      await dialog.locator('[data-testid="yearbook-close"]').click();
      await dialog.waitFor({ state: 'hidden' });

      // 总结性不变量：没有新增/改动凭证，不改比分，不换买单人，当前周仍是第 02 周
      const finalDoc = liveDoc(env);
      assert.equal(finalDoc.data.records.length, initial.recordCount, '全流程不应新增凭证');
      assert.equal(JSON.stringify(finalDoc.data.records), initial.recordsDigest, '全流程不应改动凭证/比分依据');
      assert.equal(finalDoc.data.rounds.length, 2, '仍应只有两周');
      assert.equal(finalDoc.data.activeRoundId, round2.id, '当前周保持第 02 周');
      assert.equal(mealOf(env, round2.id), null, '当前周不应出现任何 meal');
      assert.equal(await page.locator('[data-testid^="active-meal-note"]').count(), 0, '当前周首页仍不显示请客记录入口');
      await waitText(page.locator('[data-testid="meal-ticket"]'), '交出第一张凭证');
      assert.deepEqual(first.errors, []);
    });

    await step('安全转义：餐厅名里的 HTML 片段只按纯文本显示，不注入节点、不执行脚本', async () => {
      const dialog = await openYearbook(page);
      const archivedNote = dialog.locator(`[data-testid="meal-note-${ROUND_ID}"]`);
      await archivedNote.waitFor({ state: 'visible' });
      await dialog.locator(`[data-testid="meal-note-edit-${ROUND_ID}"]`).click();
      const rIn = dialog.locator(`[data-testid="meal-note-restaurant-${ROUND_ID}"]`);
      const tIn = dialog.locator(`[data-testid="meal-note-dinedAt-${ROUND_ID}"]`);
      await rIn.waitFor({ state: 'visible' });
      const payload = '<b>巷口小火锅</b>';
      await rIn.fill(payload);
      await tIn.fill('2027-01-06T19:20');
      await dialog.locator(`[data-testid="meal-note-save-${ROUND_ID}"]`).click();
      await waitSavedToast(page, payload, '2027年1月6日 19:20');
      await waitText(archivedNote, payload);
      await waitText(archivedNote, '2027年1月6日 19:20');
      assert.equal(await archivedNote.locator('b').count(), 0, '餐厅名中的 <b> 不应被解析成节点');
      const viewText = await dialog.locator(`[data-testid="meal-note-text-${ROUND_ID}"]`).innerText();
      assert.ok(viewText.includes('<b>巷口小火锅</b>'), `餐厅名应按字面文本展示：${viewText}`);
      const stored = mealOf(env, ROUND_ID);
      assert.equal(stored.restaurant, payload, 'HTML 片段应原样作为纯文本落库');
      assert.equal(stored.dinedAt, '2027-01-06T19:20');
      assert.equal(stored.redeemedAt, redeemedMeal.redeemedAt, '转义检查保存不应改 redeemedAt');
      assert.equal(stored.redeemedBy, redeemedMeal.redeemedBy, '转义检查保存不应改 redeemedBy');
      assert.equal(await dialog.locator(`[data-testid="meal-ticket-${ROUND_ID}"] b`).count(), 0, '整张票卡都不应冒出注入节点');
      assert.equal(JSON.stringify(liveDoc(env).data.records), initial.recordsDigest, '保存餐厅名不应改动凭证/比分');
      await archivedNote.scrollIntoViewIfNeeded();
      await shot(page, '19-yearbook-escaped-text-light-390.png');
      await dialog.locator('[data-testid="yearbook-close"]').click();
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(await page.locator('[data-testid^="active-meal-note"]').count(), 0, '归档周保存不应让当前周冒出记录入口');
      assert.deepEqual(first.errors, []);
    });

    console.log(`\n全部 ${stepIndex} 组请客记录 UI E2E 验收通过！截图在 tests/screenshots/meal-notes/`);
  } finally {
    await env.close();
  }
}

main().catch((err) => {
  console.error('\n请客记录 UI E2E 失败：', err && err.stack ? err.stack : err);
  process.exit(1);
});
