import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  PLAYER_META,
  formatRoundNumber,
  otherPlayer,
  type PlayerId,
} from './domain/model';
import { addDays, formatLocalDateTime, formatNumericDate } from './domain/night';
import { selectDefaultNight } from './application/defaultNight';
import { getBillCopy } from './application/billPresentation';
import { selectViewModel } from './application/selectors';
import { createLedgerStore } from './application/ledgerStore';
import { createCloudGateway } from './infrastructure/cloudGateway';
import { createBrowserSessionStorage, createBrowserSnapshotCache } from './infrastructure/sessionStorage';
import { HeroSection } from './ui/sections/HeroSection';
import { BillSection } from './ui/sections/BillSection';
import { PlaySection } from './ui/sections/PlaySection';
import { LedgerSection } from './ui/sections/LedgerSection';
import { RulesSection } from './ui/sections/RulesSection';
import { Brand } from './ui/components/Brand';
import { IconArrowDown, IconCamera, IconHeart, IconMoon, IconSettings, IconSun } from './ui/components/Icons';
import { Toast, type ToastState } from './ui/components/Toast';
import { StampBurst, type StampState } from './ui/components/StampBurst';
import { ConfirmProvider } from './ui/sheets/ConfirmProvider';
import { EvidenceSheet, type SavedEvidenceInfo } from './ui/sheets/EvidenceSheet';
import { NightDetailSheet } from './ui/sheets/NightDetailSheet';
import { WeeklyReportSheet } from './ui/sheets/WeeklyReportSheet';
import { YearbookSheet } from './ui/sheets/YearbookSheet';
import { SettingsSheet } from './ui/sheets/SettingsSheet';
import { ErrorScreen, IdentityGate, InviteGate, LoadingScreen } from './ui/gates/Gates';
import { useLedgerState } from './ui/useStoreState';
import { useNow } from './ui/hooks/useNow';
import { useTheme } from './ui/hooks/useTheme';
import styles from './App.module.css';

/**
 * 组装根：应用只有一个 store（会话 + 同步状态机）和一个全局确认弹层。
 * 小块本地 UI 状态（打开哪个弹层、toast、盖章）留在本文件，业务事实都在 store/domain。
 */
const store = createLedgerStore({
  gateway: createCloudGateway(),
  sessionStorage: createBrowserSessionStorage(),
  cache: createBrowserSnapshotCache(),
  hash: window.location.hash,
  onHashConsumed: () => {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  },
});

interface EvidenceSheetState {
  nonce: number;
  nightDate: string;
  lockNight: boolean;
}

interface NightDetailState {
  nonce: number;
  roundId: string;
  nightDate: string;
}

function AppView() {
  const state = useLedgerState(store);
  const { theme, toggleTheme } = useTheme();
  const now = useNow(20_000, state.serverOffsetMs);
  const data = state.snapshot?.data ?? null;
  const vm = useMemo(() => (data ? selectViewModel(data, now) : null), [data, now]);

  const [evidenceSheet, setEvidenceSheet] = useState<EvidenceSheetState | null>(null);
  const [nightDetail, setNightDetail] = useState<NightDetailState | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [reportRoundId, setReportRoundId] = useState<string | null>(null);
  const [yearbookOpen, setYearbookOpen] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [stamp, setStamp] = useState<StampState | null>(null);
  const toastSeq = useRef(0);
  const stampSeq = useRef(0);

  useEffect(() => {
    void store.bootstrap();
  }, []);

  // 只要账本已经打开，就每 4.5 秒静默对一次账；从后台回来立即对。
  useEffect(() => {
    if (state.phase !== 'ready' || !state.token) return;
    const tick = () => {
      if (document.visibilityState === 'visible') void store.refresh({ silent: true });
    };
    const timer = window.setInterval(tick, 4500);
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    window.addEventListener('online', tick);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', tick);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [state.phase, state.token]);

  // 离开已入座状态时收起所有弹层，避免换了邀请函又冒出旧弹层。
  useEffect(() => {
    if (state.phase !== 'ready') {
      setEvidenceSheet(null);
      setNightDetail(null);
      setSettingsOpen(false);
      setReportRoundId(null);
      setYearbookOpen(false);
    }
  }, [state.phase]);

  const dismissToast = useCallback((id: number) => {
    setToast((current) => (current && current.id === id ? null : current));
  }, []);

  const dismissStamp = useCallback((id: number) => {
    setStamp((current) => (current && current.id === id ? null : current));
  }, []);

  const pushToast = useCallback((message: string, tone: 'success' | 'error' = 'success', durationMs?: number) => {
    toastSeq.current += 1;
    setToast({ id: toastSeq.current, message, tone, durationMs });
  }, []);

  const openDefaultEvidence = useCallback(() => {
    if (!vm || !data || !state.playerId) return;
    // 未开账 / 周末封账期没有可交的凭证：主按钮改为带路去看开账安排或本周结果，
    // 不再把用户送进一整张禁用的交凭证表单。
    if (!vm.canSubmit) {
      setToast(null);
      setNightDetail(null);
      const target = vm.week.status === 'not_started' ? 'ledger' : 'bill';
      document.getElementById(target)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    setToast(null);
    setNightDetail(null);
    const chosen = selectDefaultNight(data, state.playerId, now);
    setEvidenceSheet({ nonce: Date.now(), nightDate: chosen.nightDate, lockNight: false });
  }, [vm, data, state.playerId, now]);

  const openNightDetail = useCallback((roundId: string, nightDate: string) => {
    setToast(null);
    setNightDetail({ nonce: Date.now(), roundId, nightDate });
  }, []);

  const openSettings = useCallback(() => {
    setToast(null);
    setSettingsOpen(true);
  }, []);

  const openEditFromDetail = useCallback((nightDate: string) => {
    setNightDetail(null);
    setEvidenceSheet({ nonce: Date.now(), nightDate, lockNight: true });
  }, []);

  const openReport = useCallback((roundId: string) => {
    setToast(null);
    setNightDetail(null);
    setEvidenceSheet(null);
    setSettingsOpen(false);
    setYearbookOpen(false);
    setReportRoundId(roundId);
  }, []);

  const openYearbook = useCallback(() => {
    setToast(null);
    setNightDetail(null);
    setEvidenceSheet(null);
    setSettingsOpen(false);
    setReportRoundId(null);
    setYearbookOpen(true);
  }, []);

  const handleEvidenceSaved = useCallback((info: SavedEvidenceInfo) => {
    setEvidenceSheet(null);
    const meta = PLAYER_META[info.playerId];
    const other = PLAYER_META[otherPlayer(info.playerId)];
    const clock = info.clock;
    const lateText = info.late ? '过点 +1' : '准点落笔';
    const timelyText = info.timely ? '按时交' : '迟交，次数照算';
    stampSeq.current += 1;
    setStamp({
      id: stampSeq.current,
      text: info.late ? '过点 +1' : '准点落笔',
      sub: info.timeOnly
        ? `${meta.name} · 只改了时间`
        : info.bothDone
          ? `两盏灯都亮了 · ${formatNumericDate(info.nightDate)}`
          : `${meta.name} · ${formatNumericDate(info.nightDate)}`,
    });
    const message = info.timeOnly
      ? `已改时间 · ${meta.name} ${clock}，${lateText}（保留原提交时间：${info.timely ? '按时交' : '迟交'}）。`
      : info.bothDone
        ? `${info.updated ? '已重交' : '已入账'} · ${meta.name} ${clock}，${lateText}（${timelyText}）。两盏灯都亮了，这一夜记齐。`
        : `${info.updated ? '已重交' : '已入账'} · ${meta.name} ${clock}，${lateText}（${timelyText}）。等 ${other.name} 也交上。`;
    toastSeq.current += 1;
    setToast({
      id: toastSeq.current,
      message,
      tone: 'success',
      durationMs: 4500,
      actionLabel: '看比分',
      onAction: () => {
        document.getElementById('bill')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        setToast(null);
      },
    });
  }, []);

  const handleOwnEvidenceDeleted = useCallback((nightDate: string) => {
    setNightDetail(null);
    setEvidenceSheet(null);
    const name = state.playerId ? PLAYER_META[state.playerId].name : '你';
    pushToast(`已撤回 ${name} 在 ${formatNumericDate(nightDate)} 这一夜的凭证，对账单已重算。`, 'success', 6200);
  }, [pushToast, state.playerId]);

  if (state.phase === 'invite') {
    return (
      <>
        <div className="grainLayer" aria-hidden="true" />
        <InviteGate message={state.message} onSubmit={store.submitInvite} />
      </>
    );
  }

  if (state.phase === 'loading') {
    return (
      <>
        <div className="grainLayer" aria-hidden="true" />
        <LoadingScreen />
      </>
    );
  }

  if (state.phase === 'error') {
    return (
      <>
        <div className="grainLayer" aria-hidden="true" />
        <ErrorScreen
          message={state.message}
          busy={state.sync === 'syncing'}
          onRetry={() => void store.refresh()}
          onReenter={() => store.signOutLocal()}
        />
      </>
    );
  }

  if (!vm || !data) {
    return (
      <>
        <div className="grainLayer" aria-hidden="true" />
        <LoadingScreen />
      </>
    );
  }

  if (!state.playerId) {
    return (
      <>
        <div className="grainLayer" aria-hidden="true" />
        <IdentityGate onPick={(playerId: PlayerId) => store.setPlayerId(playerId)} />
      </>
    );
  }

  const playerId = state.playerId;
  const roundLabel = formatRoundNumber(vm.activeRound.number);
  const dockBill = getBillCopy(vm.settlement, vm.week.status);
  // 全站口径是北京时间：页脚年份不能取设备本地时区（跨年时非 UTC+8 设备会早/晚一年）。
  const beijingYear = formatLocalDateTime(now).slice(0, 4);
  const defaultNightInfo = selectDefaultNight(data, playerId, now);
  const defaultOwnDone = Boolean(
    vm.tally.nights.find((night) => night.nightDate === defaultNightInfo.nightDate)?.records[playerId],
  );

  return (
    <div className={styles.appShell}>
      <a href="#main-content" className={styles.skipLink}>跳到主内容</a>
      <div className="grainLayer" aria-hidden="true" />
      {state.sync === 'syncing' && <div className={styles.syncLine} aria-hidden="true" />}

      <header className={styles.topbar}>
        <div className={`container ${styles.topbarInner}`}>
          <Brand asLink={false} />
          <nav className={styles.nav} aria-label="页面导航">
            <a href="#bill">
              <span className={styles.navIcon} aria-hidden="true">▸</span>
              对账单
            </a>
            <a href="#ledger">
              <span className={styles.navIcon} aria-hidden="true">▸</span>
              夜账明细
            </a>
            <a href="#rules">
              <span className={styles.navIcon} aria-hidden="true">▸</span>
              桌上的规矩
            </a>
          </nav>
          <button
            type="button"
            className={styles.seatButton}
            onClick={openSettings}
            aria-label={`打开账本管理。当前是${PLAYER_META[playerId].name}的座位`}
            data-testid="open-settings"
          >
            <span className={`${styles.seatDot} ${styles[playerId]}`} aria-hidden="true" />
            <span className={styles.seatButtonText}>
              {PLAYER_META[playerId].name}
              <small>管理</small>
            </span>
            <IconSettings size={18} />
          </button>
          <button
            type="button"
            className={styles.themeBtn}
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? '切换到开灯模式（浅色）' : '切换到关灯模式（深色）'}
            title={theme === 'dark' ? '开灯（浅色）' : '关灯（夜间深色）'}
            data-testid="toggle-theme"
          >
            {theme === 'dark' ? <IconSun size={22} /> : <IconMoon size={22} />}
          </button>
        </div>
      </header>

      {state.sync === 'offline' && (
        <div className={styles.offlineBar} role="status" data-testid="offline-bar">
          <div className={`container ${styles.offlineInner}`}>
            <span className={styles.offlineDot} aria-hidden="true" />
            <p>离线中 · 先看上次同步的账本，交凭证需要联网。</p>
            <button type="button" className={styles.offlineRetry} onClick={() => void store.refresh()}>
              重试<span className={styles.retryArrow} aria-hidden="true">▶</span>
            </button>
          </div>
        </div>
      )}

      {!vm.canSubmit && state.sync !== 'offline' && (
        <div className={styles.weekClosedBanner} role="status" data-testid="week-status-banner">
          <div className={`container ${styles.weekClosedInner}`}>
            <span className={styles.weekClosedMark} aria-hidden="true">■</span>
            <p className={styles.weekClosedCopy}>
              <strong>
                {vm.week.status === 'weekend_closed'
                  ? `第 ${roundLabel} 周已封账 · 周末休息`
                  : `第 ${roundLabel} 周尚未开账`}
              </strong>
              <span className={styles.weekClosedRule}>
              {vm.week.status === 'weekend_closed'
                ? (
                    <>
                      <span className={styles.weekClosedSeg}>周五晚、周六晚不比拼</span>
                      <span className={styles.weekClosedDot} aria-hidden="true">·</span>
                      <span className={styles.weekClosedSeg}>{formatNumericDate(addDays(vm.week.startNight, 7))} 周日 18:00 自动开新周</span>
                    </>
                  )
                : (
                    <>
                      <span className={styles.weekClosedSeg}>{formatNumericDate(vm.week.startNight)} 周日 18:00 开账</span>
                      <span className={styles.weekClosedDot} aria-hidden="true">·</span>
                      <span className={styles.weekClosedSeg}>只比周日~周四 5 夜</span>
                    </>
                  )}
              </span>
            </p>
          </div>
        </div>
      )}

      <nav className={styles.mobileQuickNav} aria-label="快捷跳转">
        <span className={styles.mobileQuickLabel}>跳到</span>
        <a href="#bill" className={styles.quickLink}>
          <span className={styles.quickIcon} aria-hidden="true">▸</span>比分
        </a>
        <a href="#ledger" className={styles.quickLink}>
          <span className={styles.quickIcon} aria-hidden="true">▸</span>夜账
        </a>
        <a href="#rules" className={styles.quickLink}>
          <span className={styles.quickIcon} aria-hidden="true">▸</span>规矩
        </a>
      </nav>

      <main id="main-content" className={styles.main} tabIndex={-1}>
        <HeroSection
          vm={vm}
          data={data}
          playerId={playerId}
          offline={state.sync === 'offline'}
          onRecord={openDefaultEvidence}
          onOpenNight={(nightDate) => openNightDetail(vm.activeRound.id, nightDate)}
        />
        <BillSection
          vm={vm}
          data={data}
          offline={state.sync === 'offline'}
          onRecord={openDefaultEvidence}
          onOpenReport={openReport}
        />
        <PlaySection
          store={store}
          vm={vm}
          data={data}
          playerId={playerId}
          offline={state.sync === 'offline'}
          onNotify={pushToast}
          onOpenReport={openReport}
          onOpenYearbook={openYearbook}
        />
        <LedgerSection
          vm={vm}
          data={data}
          onRecord={openDefaultEvidence}
          onOpenNight={openNightDetail}
          onOpenReport={openReport}
          onOpenYearbook={openYearbook}
        />
        <RulesSection />
      </main>

      <footer className={styles.footer}>
        <div className={`container ${styles.footerInner}`}>
          <div className={styles.footerBrand}>
            <Brand light asLink={false} />
            <p className={styles.footerMotto}>把两个人的熬夜，记成一本明明白白的饭账。</p>
          </div>
          <div className={styles.footerCols}>
            <div>
              <span className={styles.footerLabel}>桌号</span>
              <p>2 号桌 · 第 {roundLabel} 周 · 固定两位常客</p>
            </div>
            <div>
              <span className={styles.footerLabel}>时区</span>
              <p>一律按北京时间（UTC+8）记</p>
            </div>
            <div>
              <span className={styles.footerLabel}>私密</span>
              <p>只给摸鱼和 Owen 的私有账本看，不公开展示</p>
            </div>
          </div>
        </div>
        <div className={`container ${styles.footerLinks}`}>
          <a href="#top" className={styles.footerTopLink}>▶ 回到顶部</a>
          <a href="#bill" className={styles.footerJumpLink}>▸ 看对账单</a>
          <a href="#ledger" className={styles.footerJumpLink}>▸ 翻夜账</a>
        </div>
        <div className={`container ${styles.footerBottom}`}>
          <span>一点以后 · AFTER ONE · {beijingYear} 起营业</span>
          <span>愿赌服输，也记得偶尔早点关灯。</span>
        </div>
      </footer>

      <div className={styles.mobileDock}>
        <button
          type="button"
          className={styles.dockStatusBtn}
          onClick={() => document.getElementById('top')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          aria-label="查看首屏小票与对账详情"
        >
          <span className={styles.dockHpRow}>
            <span className={styles.dockHeart} aria-hidden="true">
              <IconHeart size={16} />
            </span>
            <strong className={styles.dockPayer}>
              {dockBill.payerId ? `${dockBill.payerName}请` : dockBill.payerName}
            </strong>
            <span className={styles.dockUpHint} aria-hidden="true">▴</span>
          </span>
          <span className={styles.dockLabel}>
            <span className={styles.dockScoreValue}>{vm.tally.late.moyu}:{vm.tally.late.owen}</span>
            <span className={styles.dockRound}>第 {roundLabel} 周</span>
            <span className={styles.dockTapHint}>点看首屏</span>
          </span>
        </button>
        <button
          type="button"
          className={`btn btn--primary ${styles.dockBtn}${!vm.canSubmit && state.sync !== 'offline' ? ` ${styles.dockBtnCalm}` : ''}`}
          onClick={openDefaultEvidence}
          disabled={state.sync === 'offline'}
          data-testid="dock-evidence-cta"
        >
          {state.sync !== 'offline' && vm.canSubmit && (
            <span className={styles.dockKeyCap} aria-hidden="true">A</span>
          )}
          {vm.canSubmit || state.sync === 'offline' ? (
            <IconCamera size={18} aria-hidden="true" />
          ) : (
            <IconArrowDown size={18} aria-hidden="true" />
          )}
          {state.sync === 'offline'
            ? '离线中'
            : !vm.canSubmit
              ? vm.week.status === 'weekend_closed'
                ? '看本周结果'
                : '看开账安排'
              : defaultOwnDone
                ? '改凭证'
                : defaultNightInfo.isPendingLastNight
                  ? '补昨夜'
                  : '交凭证'}
          {vm.canSubmit && <span className={styles.dockBtnArrow} aria-hidden="true">▶</span>}
        </button>
      </div>

      {toast && <Toast toast={toast} onDismiss={dismissToast} />}
      <StampBurst stamp={stamp} onDone={dismissStamp} />

      {evidenceSheet && (
        <EvidenceSheet
          key={`ev-${evidenceSheet.nonce}`}
          store={store}
          vm={vm}
          data={data}
          playerId={playerId}
          initialNight={evidenceSheet.nightDate}
          lockNight={evidenceSheet.lockNight}
          serverOffsetMs={state.serverOffsetMs}
          onClose={() => setEvidenceSheet(null)}
          onSaved={handleEvidenceSaved}
          onDeleted={handleOwnEvidenceDeleted}
        />
      )}

      {nightDetail && (
        <NightDetailSheet
          key={`nd-${nightDetail.nonce}`}
          store={store}
          vm={vm}
          data={data}
          roundId={nightDetail.roundId}
          nightDate={nightDetail.nightDate}
          playerId={playerId}
          onClose={() => setNightDetail(null)}
          onEditOwn={openEditFromDetail}
          onDeleted={handleOwnEvidenceDeleted}
        />
      )}

      {reportRoundId && (
        <WeeklyReportSheet
          key={`wr-${reportRoundId}`}
          data={data}
          vm={vm}
          roundId={reportRoundId}
          onClose={() => setReportRoundId(null)}
          onNotify={pushToast}
        />
      )}

      {yearbookOpen && (
        <YearbookSheet
          store={store}
          data={data}
          vm={vm}
          playerId={playerId}
          offline={state.sync === 'offline'}
          onClose={() => setYearbookOpen(false)}
          onNotify={pushToast}
        />
      )}

      {settingsOpen && (
        <SettingsSheet
          store={store}
          vm={vm}
          state={state}
          onClose={() => setSettingsOpen(false)}
          onNotify={(message, tone) => pushToast(message, tone ?? 'success')}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ConfirmProvider>
      <AppView />
    </ConfirmProvider>
  );
}
