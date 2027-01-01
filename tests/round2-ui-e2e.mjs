/**
 * 第二轮 UI 交互与可访问性回归（内存 MockCloud，不访问线上；运行前需 `npm run build`）：
 *
 * 1) 入席门页“关灯”→认座页→主界面：主题是整页共享状态。主界面的主题键必须显示当前已生效主题
 *    （标题/aria-label/图标同源），第一次点击就从深色切回浅色并持久化；在门页切换后不能失步。
 * 2) 非北京时区跨年：浏览器/设备在 America/Los_Angeles（本地仍是 2026-12-31），
 *    服务端与校准时钟为北京时间 2027-01-01 01:30；页脚“起营业”年份必须按北京时间显示 2027。
 * 3) 设置抽屉（原生 showModal）里 Clipboard API 不可用/被拒时的回退复制：
 *    临时 textarea 必须挂进当前 dialog（否则 body 子树 inert，选区为空），copy 事件确实带着
 *    当前邀请链接；提示「已复制」必须与真实选区一致，结束后临时节点移除、焦点归还触发按钮。
 *
 * 复现基线：旧代码在 1) 深色下主键显示“关灯/切换到关灯模式”，首次点击后仍为深色；
 * 2) 洛杉矶时区显示 2026；3) copy 事件的 activeElement 是 BUTTON、selection 长度 0 却提示已复制。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { launchMobileAudit } from './mobile-probe.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { createHandler } = require(path.join(ROOT, 'server', 'src', 'app.js'));

const OUT = path.join(ROOT, 'tests', '.artifacts', 'round2-ui');
fs.mkdirSync(OUT, { recursive: true });

const THU_CLOCK = '2026-12-24T03:00:00.000Z'; // 北京时间 2026-12-24 周四 11:00，开放期

let stepIndex = 0;
async function step(name, fn) {
  stepIndex += 1;
  process.stdout.write(`\n[${String(stepIndex).padStart(2, '0')}] ${name} … `);
  await fn();
  console.log('ok');
}

async function tools(page) {
  return page.evaluate(() => {
    const button = document.querySelector('[data-testid="toggle-theme"]')
      ?? Array.from(document.querySelectorAll('header button')).find((el) => el.hasAttribute('title'));
    return {
      theme: document.documentElement.dataset.theme,
      stored: localStorage.getItem('after-one.theme.v1'),
      title: button?.getAttribute('title') ?? null,
      label: button?.getAttribute('aria-label') ?? null,
      colorScheme: document.documentElement.style.colorScheme,
      meta: document.querySelector('meta[name="theme-color"]')?.getAttribute('content') ?? null,
    };
  });
}

async function main() {
  await step('门页关灯后进入主界面：主题键状态与已生效主题一致，第一次点击即切回浅色并持久化', async () => {
    const env = await launchMobileAudit({ clockIso: THU_CLOCK });
    try {
      const { page, baseUrl, token, errors } = await env.newMobilePage({ width: 390, height: 844, invite: false });
      await page.emulateMedia({ colorScheme: 'light' });
      await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await page.locator('#invite-input').waitFor({ state: 'visible' });
      assert.equal((await tools(page)).theme, 'light', '未选过主题且系统为浅色，首帧应为浅色');

      // 在邀请函门页切换为关灯（深色）
      await page.locator('button[title="关灯"]').first().click();
      await page.waitForTimeout(120);
      const gateDark = await tools(page);
      assert.equal(gateDark.theme, 'dark');
      assert.equal(gateDark.stored, 'dark');
      assert.equal(gateDark.label, '切换到开灯模式（浅色）', '门页切到深色后按钮应提供切回浅色的动作');
      assert.equal(gateDark.colorScheme, 'dark');
      assert.equal(gateDark.meta, '#17162a');

      await page.locator('#invite-input').fill(token);
      await page.locator('button[type="submit"]').click();
      await page.locator('[data-testid="seat-moyu"]').waitFor({ state: 'visible', timeout: 10_000 });

      // 认座门页：此时 AppView 与 GateThemeButton 的 useTheme 实例并存，按钮必须仍是“切回浅色”
      const seatToggle = page.locator('button[title="开灯"]');
      assert.equal(await seatToggle.count(), 1, '认座门页在深色下应显示“开灯”主题键');
      assert.equal(await seatToggle.getAttribute('aria-label'), '切换到开灯模式（浅色）');

      await page.locator('[data-testid="seat-moyu"]').click();
      await page.locator('[data-testid="toggle-theme"]').waitFor({ state: 'visible' });
      await page.waitForTimeout(200);

      const mainDark = await tools(page);
      assert.deepEqual(
        { theme: mainDark.theme, stored: mainDark.stored, title: mainDark.title, label: mainDark.label, meta: mainDark.meta },
        {
          theme: 'dark',
          stored: 'dark',
          title: '开灯（浅色）',
          label: '切换到开灯模式（浅色）',
          meta: '#17162a',
        },
        '进入主界面时主题键必须与已生效的深色主题一致（旧代码仍显示“关灯/切换到关灯模式”）',
      );
      await page.screenshot({ path: path.join(OUT, 'after-theme-main-dark.png') });

      // 关键回归：第一次点击就必须切到浅色，而不是只纠正内部状态、页面仍停在深色
      await page.locator('[data-testid="toggle-theme"]').click();
      await page.waitForTimeout(120);
      const mainLight = await tools(page);
      assert.deepEqual(
        { theme: mainLight.theme, stored: mainLight.stored, title: mainLight.title, label: mainLight.label, meta: mainLight.meta },
        {
          theme: 'light',
          stored: 'light',
          title: '关灯（夜间深色）',
          label: '切换到关灯模式（深色）',
          meta: '#f7e7c4',
        },
        '深色下第一次点击主题键应立刻切回浅色并持久化',
      );
      await page.screenshot({ path: path.join(OUT, 'after-theme-main-light-first-click.png') });

      // 再点一次切回深色，确认双向切换与持久化
      await page.locator('[data-testid="toggle-theme"]').click();
      await page.waitForTimeout(120);
      const mainDarkAgain = await tools(page);
      assert.equal(mainDarkAgain.theme, 'dark');
      assert.equal(mainDarkAgain.stored, 'dark');
      assert.equal(mainDarkAgain.title, '开灯（浅色）');
      assert.deepEqual(errors, []);
    } finally {
      await env.close();
    }
  });

  await step('非北京时区跨年：洛杉矶本地 2026-12-31、北京 2027-01-01 01:30 时，页脚年份显示 2027', async () => {
    const clockIso = '2026-12-31T17:30:00.000Z'; // 北京 2027-01-01 01:30 / 洛杉矶 2026-12-31 09:30
    const env = await launchMobileAudit({ clockIso });
    let context;
    try {
      // 现有 probe 已把默认 context 固定在 Asia/Shanghai；这里另开一个真实非 UTC+8 的 context 才能复现旧缺陷。
      context = await env.browser.newContext({
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
        locale: 'zh-CN',
        timezoneId: 'America/Los_Angeles',
      });
      await context.addInitScript(({ token, playerId }) => {
        localStorage.setItem('after-one.session.v1', JSON.stringify({ token, playerId, pendingToken: null }));
      }, { token: env.token, playerId: 'moyu' });

      const handler = createHandler({ cloud: env.cloud, now: () => new Date(env.getNow().getTime()) });
      const origin = new URL(env.baseUrl).origin;
      await context.route('**/after-one-api/**', async (route) => {
        const req = route.request();
        const u = new URL(req.url());
        if (req.method() === 'OPTIONS') {
          return route.fulfill({
            status: 204,
            headers: {
              'Access-Control-Allow-Origin': origin,
              'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
              'Access-Control-Allow-Headers': 'Authorization, Content-Type',
              'Access-Control-Max-Age': '600',
            },
            body: '',
          });
        }
        const postData = req.postDataBuffer();
        const contentType = req.headers()['content-type'] || 'application/json';
        const isImage = contentType.startsWith('image/');
        const result = await handler({
          httpMethod: req.method(),
          path: u.pathname,
          headers: req.headers(),
          queryStringParameters: Object.fromEntries(u.searchParams.entries()),
          body: postData ? (isImage ? postData : postData.toString('utf8')) : undefined,
          isBase64Encoded: false,
        });
        return route.fulfill({
          status: result.statusCode,
          headers: { ...result.headers, 'Access-Control-Allow-Origin': origin },
          body: result.body || '',
        });
      });

      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.clock.install({ time: new Date(clockIso) });
      await page.goto(env.baseUrl, { waitUntil: 'domcontentloaded' });
      await page.locator('footer').waitFor({ state: 'visible' });
      await page.waitForTimeout(250);

      const info = await page.evaluate(() => {
        const now = new Date();
        const leaf = [...document.querySelectorAll('footer *')].find(
          (el) => el.children.length === 0 && (el.textContent?.trim().endsWith('起营业') ?? false),
        );
        return {
          tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
          localYear: now.getFullYear(),
          beijing: new Intl.DateTimeFormat('sv-SE', {
            timeZone: 'Asia/Shanghai',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
          }).format(now),
          footerLine: leaf?.textContent?.trim() ?? '',
        };
      });
      assert.equal(info.tz, 'America/Los_Angeles', '必须真的运行在非北京时区，回归才有意义');
      assert.equal(info.localYear, 2026, '浏览器本地时区仍处在 2026 年，才能区分“本地年”与“北京年”');
      assert.ok(info.beijing.startsWith('2027-01-01 01:30'), `校准时间应为北京 2027-01-01 01:30：${info.beijing}`);
      assert.equal(info.footerLine, '一点以后 · AFTER ONE · 2027 起营业', '页脚起营业年份必须按北京时间（不是设备本地时区）');
      assert.ok(!info.footerLine.includes('2026 起营业'), '洛杉矶本地 2026 不能出现在页脚年份');

      await page.locator('footer').scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);
      await page.screenshot({ path: path.join(OUT, 'after-footer-year-los-angeles.png') });
      assert.deepEqual(errors, []);
    } finally {
      await context?.close().catch(() => undefined);
      await env.close();
    }
  });

  await step('设置抽屉内复制回退：Clipboard API 不可用时 copy 事件选中完整链接、提示真实、焦点归还', async () => {
    const env = await launchMobileAudit({ clockIso: THU_CLOCK });
    try {
      const { page, baseUrl, token, errors } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await page.goto(baseUrl);
      await page.locator('[data-testid="open-settings"]').click();
      const dialog = page.locator('dialog[open]');
      await dialog.waitFor({ state: 'visible' });
      await page.waitForTimeout(150);

      await page.evaluate(() => {
        // 模拟旧浏览器 / 权限被拒：Clipboard API 走不到，只能退回 execCommand('copy')。
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
        window.__round2CopyEvents = [];
        document.addEventListener('copy', () => {
          const ae = document.activeElement;
          window.__round2CopyEvents.push({
            active: ae?.tagName ?? 'NONE',
            activeInDialog: !!ae?.closest('dialog'),
            activeInert: !!ae?.closest('[inert]'),
            selection: String(window.getSelection()),
            selectionLength: String(window.getSelection()).length,
            textareaInDialog: !!document.querySelector('dialog textarea'),
            textareaCount: document.querySelectorAll('textarea').length,
          });
        });
      });

      const copyButton = dialog.getByRole('button', { name: /复制当前邀请函/ });
      await copyButton.click();
      await page.waitForTimeout(400);

      const expectedInvite = `${baseUrl.split('#')[0].split('?')[0]}#k=${token}`;
      assert.ok(expectedInvite.endsWith(`#k=${token}`));
      const state = await page.evaluate(() => {
        const ae = document.activeElement;
        return {
          notice: document.querySelector('dialog[open] [role="status"]')?.textContent ?? '',
          copyEvents: window.__round2CopyEvents,
          textareaLeft: document.querySelectorAll('textarea').length,
          activeText: (ae?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 30),
          activeInDialog: !!ae?.closest('dialog'),
          triggerNowCopied: [...document.querySelectorAll('dialog[open] button')].some((b) => b.textContent?.includes('已复制')),
        };
      });

      assert.equal(state.copyEvents.length, 1, '回退复制应触发一次原生 copy 事件');
      const event = state.copyEvents[0];
      assert.equal(event.active, 'TEXTAREA', '执行复制时焦点必须在临时 textarea 上（旧代码仍是 BUTTON）');
      assert.equal(event.activeInert, false, '临时 textarea 不能处在 inert 子树里');
      assert.equal(event.activeInDialog, true, '临时 textarea 必须挂进当前打开的 dialog');
      assert.equal(event.textareaInDialog, true);
      assert.equal(event.selection, expectedInvite, 'copy 事件里的选区必须是完整当前邀请函链接（旧代码长度为 0）');
      assert.equal(event.selectionLength, expectedInvite.length);
      assert.ok(state.notice.includes('当前邀请函已复制'), `复制成功提示应与真实选区一致：${state.notice}`);
      assert.ok(!state.notice.includes('手动'), '选区已正确选中时不应再提示手动复制');
      assert.equal(state.textareaLeft, 0, '复制结束后临时 textarea 必须移除');
      assert.equal(state.activeInDialog, true, '焦点应归还到仍在抽屉内的触发按钮');
      assert.equal(state.activeText, '已复制', '焦点应回到刚才的复制按钮（成功后文案变为“已复制”）');
      assert.equal(state.triggerNowCopied, true);
      await page.screenshot({ path: path.join(OUT, 'after-settings-copy-fallback.png') });
      assert.deepEqual(errors, []);
    } finally {
      await env.close();
    }
  });

  await step('文件选择器取消（input[type=file] cancel 冒泡）不得关抽屉/弹丢草稿确认；Esc 仍走确认', async () => {
    const env = await launchMobileAudit({ clockIso: THU_CLOCK });
    try {
      const { page, baseUrl, errors } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await page.goto(baseUrl);
      await page.locator('[data-testid="hero-evidence-mobile"]').click();
      const dialog = page.locator('dialog[open]');
      await dialog.waitFor({ state: 'visible' });
      await page.waitForTimeout(150);

      const dispatchFileCancel = () =>
        page.evaluate(() => {
          const input = document.querySelector('#evidence-file');
          if (!input) throw new Error('没有 #evidence-file');
          // 规范：用户取消文件选择器时 input 触发冒泡的 cancel 事件；它与 <dialog> 的 Esc cancel 同名。
          // 旧代码把它冒泡到 <dialog> 的 onCancel，误当 Esc：无草稿直接关抽屉，有草稿弹“丢掉草稿”。
          input.dispatchEvent(new Event('cancel', { bubbles: true, composed: true }));
        });

      // A. 无草稿：取消选图后仍停在交凭证表单
      await dispatchFileCancel();
      await page.waitForTimeout(200);
      assert.equal(await page.locator('dialog[open]').count(), 1, '取消文件选择不能关闭凭证抽屉');
      assert.equal(await page.locator('[role="alertdialog"]').count(), 0, '取消文件选择不应弹出任何确认层');
      assert.ok((await dialog.innerText()).includes('选一张屏幕使用时间截图'), '取消后仍应停在交凭证表单');

      // B. 有草稿：取消选图不能误弹“丢掉草稿”确认，时间草稿保留
      await dialog.getByRole('button', { name: '周二 12.22' }).click();
      const timeInput = dialog.locator('input[type="time"]');
      await timeInput.fill('01:40');
      await dispatchFileCancel();
      await page.waitForTimeout(200);
      assert.equal(await page.locator('dialog[open]').count(), 1);
      assert.equal(await page.locator('[role="alertdialog"]').count(), 0, '有草稿时取消选图也不能被误判为关闭抽屉');
      assert.equal(await timeInput.inputValue(), '01:40', '取消选图后草稿时间必须保留');
      await page.screenshot({ path: path.join(OUT, 'after-file-cancel-keeps-draft.png') });

      // C. dialog 自身的 cancel（Esc）仍走原逻辑：有草稿先确认；取消确认后抽屉与草稿都还在
      await page.keyboard.press('Escape');
      const confirm = page.locator('dialog[open] [role="alertdialog"]');
      await confirm.waitFor({ state: 'visible' });
      assert.ok((await confirm.innerText()).includes('继续填写'), '有草稿时按 Esc 仍应先确认');
      await page.keyboard.press('Escape');
      await confirm.waitFor({ state: 'hidden' });
      assert.equal(await page.locator('dialog[open]').count(), 1);
      assert.equal(await timeInput.inputValue(), '01:40', '取消关闭确认后草稿仍保留');
      assert.deepEqual(errors, []);
    } finally {
      await env.close();
    }
  });

  console.log(`\n第二轮 UI 交互与可访问性回归：全部 ${stepIndex} 组通过。`);
}

main().catch((error) => {
  console.error('\n第二轮 UI 交互回归失败：', error?.stack ?? error);
  process.exit(1);
});
