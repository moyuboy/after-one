/**
 * UI 审查回归（内存 MockCloud，不访问线上）：
 * 1) 夜详情大图在原生 dialog 子树内嵌套模态：完整覆盖、X/遮罩/Esc 只关灯箱、焦点进入并在灯箱内循环、关闭回缩略图；
 * 2) 未保存草稿确认层：背景 inert/不可 Tab、Tab/Shift+Tab 循环、取消与关闭后焦点归还；
 * 3) 复制当前邀请函失败不冒充“新邀请函/旧链接已失效”，轮换成功后才使用新链接文案；
 * 4) 隐藏 file input 不再暴露重复 “Choose File”，中文按钮可正常触发选图与预览；
 * 5) “跳到主内容”跳过链接与 ≥44px 快捷跳转热区，320px 仍无横向溢出；
 * 6) 服务端时钟校准：浏览器拨快后默认夜、日期快捷项、未来时间预览与“此刻”仍按服务端时间；
 *    正常时钟下原有默认夜与表单流程不回归。
 *
 * 运行前需 `npm run build`（dist/index.html）。
 */
import assert from 'node:assert/strict';
import { launchMobileAudit, makeTestScreenshotPng } from './mobile-probe.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const WEEK_START = '2026-12-27';
const THU_CLOCK = '2026-12-24T03:00:00.000Z'; // 北京时间 2026-12-24 周四 11:00，开放期
const OPEN_RECORDS = [
  { id: 'ui-rec-moyu', playerId: 'moyu', nightDate: '2026-12-23', sleptClock: '01:26', submittedAt: '2026-12-23T20:00:00.000Z' },
  { id: 'ui-rec-owen', playerId: 'owen', nightDate: '2026-12-23', sleptClock: '00:48', submittedAt: '2026-12-24T02:00:00.000Z' },
];

let stepIndex = 0;
async function step(name, fn) {
  stepIndex += 1;
  process.stdout.write(`\n[${String(stepIndex).padStart(2, '0')}] ${name} … `);
  await fn();
  console.log('ok');
}

async function waitUntil(fn, label, timeout = 10_000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try {
      last = await fn();
      if (last) return last;
    } catch (error) {
      last = error?.message;
    }
    await sleep(100);
  }
  throw new Error(`等待超时：${label}（最后状态：${String(last).slice(0, 220)}）`);
}

async function activeInfo(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    return {
      tag: el?.tagName ?? 'NONE',
      id: el?.id ?? '',
      testid: el?.getAttribute('data-testid') ?? '',
      label: el?.getAttribute('aria-label') ?? '',
      text: (el?.innerText ?? el?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60),
      inLightbox: !!el?.closest('[data-testid="evidence-lightbox"]'),
      inConfirm: !!el?.closest('[role="alertdialog"]'),
      inMain: !!el?.closest('main'),
    };
  });
}

async function openDialog(page, trigger) {
  await trigger.click();
  await page.locator('dialog[open]').first().waitFor({ state: 'visible' });
  await page.waitForTimeout(220);
}

async function main() {
  await step('夜详情大图：X/遮罩/Esc 只关灯箱，焦点进入关闭键并在灯箱内循环、关闭回缩略图', async () => {
    const env = await launchMobileAudit({ clockIso: THU_CLOCK, seedRecords: OPEN_RECORDS });
    try {
      const { page, baseUrl, errors } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await page.goto(baseUrl);
      await page.locator('[data-testid="hero-view-screenshots-mobile"]').waitFor({ state: 'visible' });
      await openDialog(page, page.locator('[data-testid="hero-view-screenshots-mobile"]'));

      const img = page.locator('[data-testid="detail-card-moyu"] img');
      await page.waitForFunction((el) => el && el.complete && el.naturalWidth > 0, await img.elementHandle(), { timeout: 10_000 });
      const thumb = page.locator('[data-testid="detail-card-moyu"] button').first();
      const lightbox = page.locator('dialog[open] [data-testid="evidence-lightbox"]');
      const openLightbox = async () => {
        await thumb.click();
        await lightbox.waitFor({ state: 'visible' });
        await page.waitForTimeout(120);
      };

      await openLightbox();
      const info = await page.evaluate(() => {
        const lb = document.querySelector('[data-testid="evidence-lightbox"]');
        const close = lb?.querySelector('button[aria-label="关闭大图预览"]');
        const closeRect = close?.getBoundingClientRect();
        const hit = closeRect
          ? document.elementFromPoint(closeRect.left + closeRect.width / 2, closeRect.top + closeRect.height / 2)
          : null;
        const rect = lb?.getBoundingClientRect();
        return {
          tag: lb?.tagName,
          open: lb?.hasAttribute('open'),
          modal: lb?.matches(':modal'),
          parentTag: lb?.parentElement?.tagName,
          insideOuterDialog: !!lb?.closest('dialog') && lb.parentElement?.tagName === 'DIALOG',
          fullViewport: !!rect
            && rect.left <= 1 && rect.top <= 1
            && rect.right >= window.innerWidth - 1 && rect.bottom >= window.innerHeight - 1,
          closeHittable: !!hit?.closest('[data-testid="evidence-lightbox"]'),
          closeHitInsideButton: !!hit?.closest('button[aria-label="关闭大图预览"]'),
          openDialogs: document.querySelectorAll('dialog[open]').length,
        };
      });
      assert.equal(info.tag, 'DIALOG', '大图容器应使用原生 dialog，才能进入 top layer');
      assert.equal(info.open, true);
      assert.equal(info.modal, true, '大图应以 showModal() 打开，背景自动 inert');
      assert.equal(info.insideOuterDialog, true, '大图必须挂在当前 dialog 子树内，不能 portal 到 body');
      assert.equal(info.fullViewport, true, '大图模态应完整覆盖 390×844 视口');
      assert.equal(info.closeHittable, true, '关闭按钮必须可命中（不再被外层 dialog 的 inert 拦截）');
      assert.equal(info.closeHitInsideButton, true);
      assert.equal(info.openDialogs, 2, '应同时只有外层详情与大图两个 dialog');
      assert.equal((await activeInfo(page)).label, '关闭大图预览', '打开后焦点应进入关闭键');

      for (let i = 0; i < 4; i += 1) {
        await page.keyboard.press(i === 2 ? 'Shift+Tab' : 'Tab');
        const current = await activeInfo(page);
        assert.equal(current.inLightbox, true, `第 ${i + 1} 次 Tab 不可逃到灯箱外`);
        assert.equal(current.label, '关闭大图预览');
      }

      // X 关闭
      await page.locator('[data-testid="evidence-lightbox"] button[aria-label="关闭大图预览"]').click({ timeout: 3_000 });
      await lightbox.waitFor({ state: 'hidden' });
      assert.equal(await page.locator('dialog[open]').count(), 1, '点 X 只能关闭大图');
      assert.ok((await activeInfo(page)).label.startsWith('放大查看截图：摸鱼'), '关闭后焦点应回缩略图');

      // Esc 关闭
      await openLightbox();
      await page.keyboard.press('Escape');
      await lightbox.waitFor({ state: 'hidden' });
      assert.equal(await page.locator('dialog[open]').count(), 1, 'Esc 只能关闭大图');
      assert.ok((await activeInfo(page)).label.startsWith('放大查看截图：摸鱼'), 'Esc 关闭后焦点应回缩略图');

      // 点遮罩关闭
      await openLightbox();
      await page.mouse.click(8, 8);
      await lightbox.waitFor({ state: 'hidden' });
      assert.equal(await page.locator('dialog[open]').count(), 1, '点遮罩只能关闭大图');
      assert.ok((await activeInfo(page)).label.startsWith('放大查看截图：摸鱼'), '遮罩关闭后焦点应回缩略图');

      await page.locator('dialog[open] button[aria-label="关闭这一夜详情"]').click();
      await page.locator('dialog[open]').waitFor({ state: 'hidden' });
      assert.deepEqual(errors, []);
    } finally {
      await env.close();
    }
  });

  await step('未保存草稿确认层：背景 inert、Tab/Shift+Tab 循环、Esc/继续填写/丢弃后焦点归还', async () => {
    const env = await launchMobileAudit({ clockIso: THU_CLOCK, seedRecords: OPEN_RECORDS });
    try {
      const { page, baseUrl, errors } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await page.goto(baseUrl);
      await page.locator('[data-testid="hero-evidence-mobile"]').waitFor({ state: 'visible' });
      await openDialog(page, page.locator('[data-testid="hero-evidence-mobile"]'));
      const dialog = page.locator('dialog[open]');
      const confirm = page.locator('dialog[open] [role="alertdialog"]');
      await dialog.locator('input[type="time"]').fill('01:40');
      await dialog.getByRole('button', { name: '关闭交凭证弹层' }).click();
      await confirm.waitFor({ state: 'visible' });
      await page.waitForTimeout(80);

      const confirmState = await page.evaluate(() => {
        const alert = document.querySelector('dialog[open] [role="alertdialog"]');
        const panel = document.querySelector('dialog[open] [class*="panel"]');
        return {
          role: alert?.getAttribute('role'),
          ariaModal: alert?.getAttribute('aria-modal'),
          labelled: !!document.getElementById(alert?.getAttribute('aria-labelledby') ?? ''),
          described: !!document.getElementById(alert?.getAttribute('aria-describedby') ?? ''),
          panelInert: panel?.hasAttribute('inert'),
          panelAriaHidden: panel?.getAttribute('aria-hidden'),
          openDialogs: document.querySelectorAll('dialog[open]').length,
        };
      });
      assert.equal(confirmState.role, 'alertdialog');
      assert.equal(confirmState.ariaModal, 'true', '草稿确认层应声明模态');
      assert.equal(confirmState.labelled, true);
      assert.equal(confirmState.described, true);
      assert.equal(confirmState.panelInert, true, '确认层打开时底层表单应 inert');
      assert.equal(confirmState.panelAriaHidden, 'true');
      assert.equal(confirmState.openDialogs, 1, '确认层不应叠第二个 dialog');
      assert.equal((await activeInfo(page)).text, '继续填写', '确认层打开后焦点应落在取消键');

      for (let i = 0; i < 6; i += 1) {
        await page.keyboard.press(i < 4 ? 'Tab' : 'Shift+Tab');
        const current = await activeInfo(page);
        assert.equal(current.inConfirm, true, `第 ${i + 1} 次 Tab 不可逃到确认层外：${JSON.stringify(current)}`);
      }

      // Esc 只取消确认，保留草稿并把焦点还给关闭键
      await page.keyboard.press('Escape');
      await confirm.waitFor({ state: 'hidden' });
      assert.equal(await page.locator('dialog[open]').count(), 1);
      assert.equal(await dialog.locator('input[type="time"]').inputValue(), '01:40', '取消后草稿应保留');
      assert.equal((await activeInfo(page)).label, '关闭交凭证弹层', 'Esc 取消后焦点应回到原触发键');

      // 继续填写
      await dialog.getByRole('button', { name: '关闭交凭证弹层' }).click();
      await confirm.waitFor({ state: 'visible' });
      await confirm.getByRole('button', { name: '继续填写' }).click();
      await confirm.waitFor({ state: 'hidden' });
      assert.equal(await dialog.locator('input[type="time"]').inputValue(), '01:40');
      assert.equal((await activeInfo(page)).label, '关闭交凭证弹层', '继续填写后焦点应回到原触发键');

      // 丢弃草稿并合上：整张 Sheet 关闭后，焦点回到打开它的首屏主 CTA
      await dialog.getByRole('button', { name: '关闭交凭证弹层' }).click();
      await confirm.waitFor({ state: 'visible' });
      await confirm.getByRole('button', { name: '丢掉草稿并合上' }).click();
      await page.locator('dialog[open]').waitFor({ state: 'hidden' });
      await page.waitForTimeout(120);
      assert.equal((await activeInfo(page)).testid, 'hero-evidence-mobile', '丢弃并关闭抽屉后焦点应回到首屏主 CTA');
      assert.deepEqual(errors, []);
    } finally {
      await env.close();
    }
  });

  await step('复制当前邀请函失败：中性显示“当前邀请函（未更换）/仍然有效”，轮换成功后才显示新链接文案', async () => {
    const env = await launchMobileAudit({ clockIso: THU_CLOCK, seedRecords: OPEN_RECORDS });
    try {
      const { page, baseUrl, errors } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await page.goto(baseUrl);
      await page.locator('[data-testid="open-settings"]').waitFor({ state: 'visible' });
      await openDialog(page, page.locator('[data-testid="open-settings"]'));
      const dialog = page.locator('dialog[open]');

      await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: { writeText: async () => { throw new Error('clipboard denied'); } },
        });
        document.execCommand = () => false;
      });

      await dialog.getByRole('button', { name: /复制当前邀请函/ }).click();
      const fallback = dialog.locator('[data-testid="current-invite-fallback"]');
      await fallback.waitFor({ state: 'visible' });
      const fallbackText = await fallback.innerText();
      for (const expected of ['当前邀请函（未更换）', '仍然有效', '复制当前链接']) {
        assert.ok(fallbackText.includes(expected), `当前链接复制失败应显示「${expected}」：${fallbackText}`);
      }
      for (const banned of ['新的邀请函', '旧链接已失效', '复制新链接', '要用这条新链接']) {
        assert.ok(!fallbackText.includes(banned), `当前链接未轮换，不应出现「${banned}」：${fallbackText}`);
      }
      assert.ok(fallbackText.includes('不需要重新入座'), '应明确当前链接下对方不需要重新入座');
      assert.ok((await dialog.innerText()).includes('旧链接仍然有效'), '状态提示应明确旧链接仍然有效');
      assert.ok(!(await dialog.innerText()).includes('请手动选中上面的链接'), '不应再让用户找不存在的“上面链接”');

      const fallbackInput = fallback.locator('input');
      const originalLink = await fallbackInput.inputValue();
      assert.ok(originalLink.endsWith(`#k=${env.token}`), `应展示当前邀请链接：${originalLink}`);
      assert.equal(await fallbackInput.getAttribute('readonly'), '', '邀请链接输入框应只读可选');
      // 复制失败后 30ms 自动聚焦并全选链接，用户可直接手动复制
      await page.waitForTimeout(120);
      const selection = await fallbackInput.evaluate((el) => ({
        start: el.selectionStart,
        end: el.selectionEnd,
        length: el.value.length,
        active: document.activeElement === el,
      }));
      assert.deepEqual(selection, { start: 0, end: selection.length, length: selection.length, active: true }, '复制失败后链接框应自动全选以便手动复制');
      const reselectable = await fallbackInput.evaluate((el) => {
        el.select();
        return [el.selectionStart, el.selectionEnd, el.value.length, el.readOnly];
      });
      assert.deepEqual(reselectable, [0, originalLink.length, originalLink.length, true], '输入框应只读但可手动全选');

      // 轮换成功：这时才出现新邀请函 / 旧链接失效 / 需要重新入座
      await dialog.getByRole('button', { name: /换新邀请函/ }).click();
      const confirm = page.locator('dialog[open] [role="alertdialog"]');
      await confirm.waitFor({ state: 'visible' });
      await confirm.getByRole('button', { name: '换新并让旧链接失效' }).click();
      const rotated = dialog.locator('[data-testid="rotated-invite-box"]');
      await rotated.waitFor({ state: 'visible', timeout: 10_000 });
      assert.equal(await fallback.count(), 0, '轮换成功后不应保留“当前邀请函”提示框');
      const rotatedText = await rotated.innerText();
      for (const expected of ['新的邀请函', '旧链接已失效', '复制新链接', '重新入座']) {
        assert.ok(rotatedText.includes(expected), `轮换成功后应显示「${expected}」：${rotatedText}`);
      }
      const newLink = await rotated.locator('input').inputValue();
      assert.notEqual(newLink, originalLink, '轮换后应展示新邀请链接');
      assert.ok(newLink.endsWith('#k=') === false && newLink.includes('#k='));
      assert.equal(await rotated.locator('input').getAttribute('aria-label'), '新的邀请函链接');
      assert.deepEqual(errors, []);
    } finally {
      await env.close();
    }
  });

  await step('隐藏 file input 不再暴露 “Choose File”，中文按钮可键盘触发选图并生成预览', async () => {
    const env = await launchMobileAudit({ clockIso: THU_CLOCK, seedRecords: OPEN_RECORDS });
    try {
      const { page, baseUrl, errors } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await page.goto(baseUrl);
      await page.locator('[data-testid="hero-evidence-mobile"]').waitFor({ state: 'visible' });
      await openDialog(page, page.locator('[data-testid="hero-evidence-mobile"]'));
      const dialog = page.locator('dialog[open]');

      // 换到还没有记录的一夜，走“选一张屏幕使用时间截图”主上传入口（无草稿，不触发换夜确认）
      await dialog.getByRole('button', { name: '周二 12.22' }).click();
      const upload = dialog.getByRole('button', { name: /选一张屏幕使用时间截图/ });
      await upload.waitFor({ state: 'visible' });
      const snapshot = await dialog.ariaSnapshot();
      assert.ok(!snapshot.includes('Choose File'), `无障碍树不应暴露隐藏英文文件控件：\n${snapshot}`);
      assert.ok(snapshot.includes('选一张屏幕使用时间截图'), '中文可见上传按钮必须保留可访问名称');

      const hidden = await page.evaluate(() => {
        const el = document.querySelector('#evidence-file');
        return el ? {
          ariaHidden: el.getAttribute('aria-hidden'),
          tabIndex: el.tabIndex,
          rect: el.getBoundingClientRect().toJSON(),
        } : null;
      });
      assert.ok(hidden, '应保留隐藏 input 供可见按钮触发');
      assert.equal(hidden.ariaHidden, 'true');
      assert.equal(hidden.tabIndex, -1);
      assert.ok(hidden.rect.width <= 1 && hidden.rect.height <= 1);

      await upload.focus();
      assert.equal((await activeInfo(page)).text.includes('选一张屏幕使用时间截图'), true, '上传按钮应可键盘聚焦');
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        // 用 locator.press 在按键前重新确认目标按钮的焦点，避免轮询重渲染期间焦点丢失造成测试偶发失败。
        upload.press('Enter'),
      ]);
      assert.ok(chooser, '中文按钮按 Enter 应触发文件选择');
      await chooser.setFiles({
        name: 'screen-time.png',
        mimeType: 'image/png',
        buffer: makeTestScreenshotPng(),
      });
      await waitUntil(async () => {
        const text = await dialog.innerText();
        return text.includes('新截图已选') && text.includes('随本次记录一起保存');
      }, '选图后的预览信息');
      const preview = dialog.locator('[class*="fileChosen"] img');
      await preview.waitFor({ state: 'visible' });
      assert.ok((await preview.getAttribute('src'))?.startsWith('data:image/jpeg;base64,'), '选图后应生成 JPEG 预览');
      assert.deepEqual(errors, []);
    } finally {
      await env.close();
    }
  });

  await step('跳过链接：首 Tab 出现并聚焦 main；390/320 底部分类标签热区均 ≥44px 且无横向溢出', async () => {
    const env = await launchMobileAudit({ clockIso: THU_CLOCK, seedRecords: OPEN_RECORDS });
    try {
      for (const [width, height] of [[390, 844], [320, 568]]) {
        const { page, baseUrl, errors } = await env.newMobilePage({ width, height, playerId: 'moyu' });
        await page.goto(baseUrl);
        await page.locator('[data-testid="hero-verdict"]').waitFor({ state: 'visible' });
        const layout = await page.evaluate(() => ({
          width: window.innerWidth,
          scrollWidth: document.documentElement.scrollWidth,
          tabRects: [...document.querySelectorAll('[data-testid="bottom-tabbar"] [role="tab"]')].map((el) => {
            const rect = el.getBoundingClientRect();
            return { w: rect.width, h: rect.height };
          }),
        }));
        assert.ok(layout.scrollWidth <= layout.width + 1, `${width}px 首页横向溢出：${layout.scrollWidth}/${layout.width}`);
        assert.equal(layout.tabRects.length, 5, `${width}px 应有 5 个底部分类标签`);
        assert.ok(layout.tabRects.every((r) => r.w >= 44 - 0.5 && r.h >= 44 - 0.5), `${width}px 底部分类标签热区应 ≥44px：${JSON.stringify(layout.tabRects)}`);

        if (width === 390) {
          const skip = page.locator('a[href="#main-content"]');
          assert.equal(await skip.count(), 1, '应只有一个跳到主内容链接');
          await page.evaluate(() => {
            if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
            window.scrollTo(0, 0);
          });
          const before = await skip.boundingBox();
          assert.ok(before && before.y + before.height <= 1, `未聚焦时跳过链接应移出视口：${JSON.stringify(before)}`);
          await page.keyboard.press('Tab');
          const first = await activeInfo(page);
          assert.equal(first.text, '跳到主内容', `首 Tab 应为跳过链接，实际：${JSON.stringify(first)}`);
          const focused = await skip.boundingBox();
          assert.ok(focused && focused.y >= 0 && focused.height >= 44 && focused.width >= 44, `聚焦后跳过链接应在视口内且热区 ≥44：${JSON.stringify(focused)}`);
          await page.keyboard.press('Enter');
          await waitUntil(async () => (await activeInfo(page)).id === 'main-content', '按 Enter 后焦点进入 main');
          await page.keyboard.press('Tab');
          assert.equal((await activeInfo(page)).inMain, true, '跳过页头后下一次 Tab 应在 main 内');
        }
        assert.deepEqual(errors, []);
        await page.context().close();
      }
    } finally {
      await env.close();
    }
  });

  await step('时钟校准：浏览器拨到 2027-01-04 后刷新，默认夜/快捷夜/未来时间仍按服务端 2026-12-30；正常时钟不回归', async () => {
    const localAhead = new Date('2027-01-04T02:00:00.000Z');
    // A. 复现 lead 场景：服务端 2026-12-30 03:00Z 开放，浏览器拨快 5 天，刷新后点底栏交凭证
    {
      const env = await launchMobileAudit({ clockIso: '2026-12-30T03:00:00.000Z', startNight: WEEK_START });
      try {
        const { page, baseUrl, errors } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
        await page.goto(baseUrl);
        await page.locator('[data-testid="hero-verdict"]').waitFor({ state: 'visible' });
        await page.clock.setSystemTime(localAhead);
        const refreshed = page.waitForResponse((res) => res.url().endsWith('/api/state') && res.request().method() === 'GET');
        await page.reload();
        await refreshed;
        await page.locator('[data-testid="hero-verdict"]').waitFor({ state: 'visible' });
        await page.waitForTimeout(180);
        assert.ok((await page.evaluate(() => new Date().toISOString())).startsWith('2027-01-04T02:00:'), '浏览器时钟应处于被拨快状态');
        await waitUntil(
          async () => (await page.locator('[data-testid="week-status-banner"]').count()) === 0
            && (await page.locator('[data-testid="hero-evidence-mobile"]').isEnabled()),
          '服务端校准后应处于开放周',
        );
        await page.locator('[data-testid="hero-evidence-mobile"]').click();
        const dialog = page.locator('dialog[open]');
        await dialog.waitFor({ state: 'visible' });
        await page.waitForTimeout(150);

        assert.equal(await dialog.locator('input[type="date"]').inputValue(), '2026-12-29', '默认夜应落在服务端当前可提交夜（12-29）');
        const dialogText = await dialog.innerText();
      assert.ok(dialogText.includes('12月29日 · 周二 · 摸鱼 · 填好时间就能入账 · 截图选填'), `默认夜摘要应按服务端窗口开放编辑并说明截图可选：${dialogText.slice(0, 220)}`);
        assert.ok(!dialogText.includes('只读'), '默认夜不应误判为只读');
        assert.ok(!dialogText.includes('非比拼夜'), '默认夜不应误判为非比拼夜');
        assert.equal(await dialog.getByRole('button', { name: '昨夜 12.29' }).count(), 1, '快捷日期应按服务端今天（12-30）推算为昨夜 12.29');
        const submit = dialog.locator('[data-testid="evidence-submit"]');
        assert.equal(await submit.innerText().then((t) => t.replace(/\s+/g, ' ').trim()), '交凭证，记下这一夜');
        assert.equal(await submit.isEnabled(), true, '默认夜合法时交凭证按钮应可用');

        const timeInput = dialog.locator('input[type="time"]');
        await timeInput.fill('14:00');
        await page.waitForTimeout(100);
        assert.ok((await dialog.innerText()).includes('还没到 14:00'), '未来时间提示应基于服务端校准时钟');
        assert.equal(await timeInput.inputValue(), '14:00');
        await timeInput.fill('01:10');
        await page.waitForTimeout(100);
        assert.ok((await dialog.innerText()).includes('过点 +1'), '填写凌晨 01:10 应正常显示过点 +1');
        assert.ok((await dialog.innerText()).includes('次日 01:10'), '凌晨时间应正常换算到次日');
        assert.deepEqual(errors, []);
      } finally {
        await env.close();
      }
    }

    // B. 正常时钟：默认夜与表单流程不回归
    {
      const env = await launchMobileAudit({ clockIso: '2026-12-30T03:00:00.000Z', startNight: WEEK_START });
      try {
        const { page, baseUrl, errors } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
        await page.goto(baseUrl);
        await page.locator('[data-testid="hero-evidence-mobile"]').waitFor({ state: 'visible' });
        await page.locator('[data-testid="hero-evidence-mobile"]').click();
        const dialog = page.locator('dialog[open]');
        await dialog.waitFor({ state: 'visible' });
        await page.waitForTimeout(150);
        assert.equal(await dialog.locator('input[type="date"]').inputValue(), '2026-12-29');
        assert.equal(await dialog.locator('[data-testid="evidence-submit"]').isEnabled(), true);
        assert.equal(await dialog.getByRole('button', { name: '昨夜 12.29' }).count(), 1);
        await dialog.locator('input[type="time"]').fill('01:10');
        await page.waitForTimeout(100);
        assert.ok((await dialog.innerText()).includes('次日 01:10'));
        assert.deepEqual(errors, []);
      } finally {
        await env.close();
      }
    }

    // C. 校准后的“此刻”按钮：服务端周四 03:00（19:00Z），浏览器拨到 2027-01-04 10:00 北京
    {
      const env = await launchMobileAudit({ clockIso: '2026-12-30T19:00:00.000Z', startNight: WEEK_START });
      try {
        const { page, baseUrl, errors } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
        await page.clock.setSystemTime(localAhead);
        await page.goto(baseUrl);
        await page.locator('[data-testid="hero-evidence-mobile"]').waitFor({ state: 'visible' });
        await waitUntil(
          async () => (await page.locator('[data-testid="week-status-banner"]').count()) === 0,
          '服务端周四凌晨仍应处于开放周',
        );
        await page.locator('[data-testid="hero-evidence-mobile"]').click();
        const dialog = page.locator('dialog[open]');
        await dialog.waitFor({ state: 'visible' });
        await page.waitForTimeout(150);
        assert.equal(await dialog.locator('input[type="date"]').inputValue(), '2026-12-30', '默认夜应为服务端当前夜 12-30');
        assert.equal(await dialog.getByRole('button', { name: /^此刻 03:\d{2}$/ }).count(), 1, '“此刻”按钮应显示服务端北京时间为 03:xx 而非被拨快的 10:xx');
        assert.equal(await dialog.getByRole('button', { name: /^此刻 10:/ }).count(), 0);
        assert.deepEqual(errors, []);
      } finally {
        await env.close();
      }
    }
  });

  await step('页脚年份按北京时间：设备处于非 UTC+8 时区跨年也不回退一年', async () => {
    // 北京 2027-01-01 04:00；洛杉矶仍是 2026-12-31 12:00。年份口径必须跟账本一致用北京时间。
    const env = await launchMobileAudit({ clockIso: '2026-12-31T20:00:00.000Z' });
    try {
      const { page, context, baseUrl, errors } = await env.newMobilePage({
        width: 390,
        height: 844,
        playerId: 'moyu',
        timezoneId: 'America/Los_Angeles',
      });
      await page.goto(baseUrl);
      await page.locator('[data-testid="hero-verdict"]').waitFor({ state: 'visible' });
      assert.equal(
        await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone),
        'America/Los_Angeles',
        '浏览器时区覆盖应生效（否则本用例测不到跨时区）',
      );
      const footer = await page.locator('footer').innerText();
      assert.match(footer, /2027 起营业/, `页脚年份应按北京时间显示 2027：${footer.slice(-160)}`);
      assert.doesNotMatch(footer, /2026 起营业/, `页脚年份不应取设备本地时区回退到 2026：${footer.slice(-160)}`);
      assert.deepEqual(errors, []);
      await context.close();
    } finally {
      await env.close();
    }
  });

  console.log(`\n全部 ${stepIndex} 组 UI 审查回归通过。`);
}

main().catch((error) => {
  console.error('\nUI 审查回归失败：', error?.stack ?? error);
  process.exit(1);
});
