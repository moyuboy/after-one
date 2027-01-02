import { useEffect, useRef, useState, type FormEvent, type JSX } from 'react';
import type { LedgerStore } from '../../application/ledgerStore';
import {
  isValidDinedAt,
  isValidRestaurantName,
  RESTAURANT_MAX_LENGTH,
} from '../../domain/play';
import styles from './MealNoteEditor.module.css';

/**
 * 请客记录：饭票兑现之后，在存根上补一句「在哪吃的、什么时候吃的」。
 *
 * 契约（与本轮 domain/backend 对齐）：
 * - 落库字段是 `round.play.meal = { redeemedAt, redeemedBy, restaurant?, dinedAt? }`；
 *   这里只写 restaurant / dinedAt，redeem 的盖章人与时间永远不动。
 * - `dinedAt` 是北京时间墙上时间 `YYYY-MM-DDTHH:mm`，不做时区换算，按字面展示。
 * - `restaurant` 去掉首尾空白后 1–40 个 Unicode 码点，不含换行/控制字符。
 * - 写入只走 `store.saveMealDetails(roundId, { restaurant, dinedAt })`；成功后界面展示的
 *   永远是 props（来自新快照），本地不保存/不乐观写入任何业务字段。
 */
export interface MealNoteEditorProps {
  roundId: string;
  restaurant: string | null;
  dinedAt: string | null;
  offline: boolean;
  store: LedgerStore;
  onNotify: (message: string, tone?: 'success' | 'error') => void;
  /** `paper`：首页饭票固定米白纸面（深色主题也不反色）；`theme`：跟随当前主题（年鉴抽屉）。 */
  surface?: 'paper' | 'theme';
  /** testid 前缀：首页当前周用 `active-meal-note`，年鉴用 `meal-note`，避免两个区域同屏冲突。 */
  testIdPrefix?: string;
}

/** 与后端一致：C0/C1 控制字符、换行、制表符、U+2028/U+2029 都不可进餐厅名。 */
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const DINED_AT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
const SAVE_FALLBACK = '请客记录没保存成功，请稍后再试一次';

/** 把 `YYYY-MM-DDTHH:mm`（北京时间墙上时间）格式化为 `2027年1月2日 19:00`；不做时区换算。 */
export function formatDinedAt(value: string): string {
  const match = DINED_AT_RE.exec(value);
  if (!match) return value;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return `${year}年${month}月${day}日 ${match[4]}:${match[5]}`;
}

export type MealNoteField = 'restaurant' | 'dinedAt';

export interface MealNoteValidation {
  readonly field: MealNoteField;
  readonly message: string;
}

/**
 * 客户端先行校验（与后端 `dine` action / domain `isValidRestaurantName` / `isValidDinedAt`
 * 同一口径），返回第一个不合格的字段与文案。通过后仍要等 store / 服务端确认，界面不做乐观写入。
 */
export function validateMealNote(restaurantInput: string, dinedAt: string): MealNoteValidation | null {
  const restaurant = restaurantInput.trim();
  if (restaurant.length === 0) return { field: 'restaurant', message: '请填写餐厅名称' };
  if (CONTROL_CHARS.test(restaurant)) {
    return { field: 'restaurant', message: '餐厅名称不能包含控制字符或换行' };
  }
  if (Array.from(restaurant).length > RESTAURANT_MAX_LENGTH) {
    return { field: 'restaurant', message: `餐厅名称最多 ${RESTAURANT_MAX_LENGTH} 个字` };
  }
  if (!isValidRestaurantName(restaurant)) {
    return { field: 'restaurant', message: '餐厅名称格式不对，请重新填一下' };
  }
  if (dinedAt.length === 0) return { field: 'dinedAt', message: '请选择用餐时间' };
  if (!isValidDinedAt(dinedAt)) {
    return { field: 'dinedAt', message: '用餐时间格式不对，请重新选一下' };
  }
  return null;
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function MealNoteEditor({
  roundId,
  restaurant,
  dinedAt,
  offline,
  store,
  onNotify,
  surface = 'theme',
  testIdPrefix = 'meal-note',
}: MealNoteEditorProps): JSX.Element {
  const [editing, setEditing] = useState(false);
  const [draftRestaurant, setDraftRestaurant] = useState('');
  const [draftDinedAt, setDraftDinedAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<MealNoteField | null>(null);
  const [saved, setSaved] = useState(false);

  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const roundRef = useRef(roundId);
  roundRef.current = roundId;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // 周次切换（首页跨周）时回到只读态，避免把上一周的草稿带进新一周；年鉴里每个 round 各自一个实例。
  useEffect(() => {
    busyRef.current = false;
    setEditing(false);
    setDraftRestaurant('');
    setDraftDinedAt('');
    setBusy(false);
    setError(null);
    setErrorField(null);
    setSaved(false);
  }, [roundId]);

  const hasRestaurant = typeof restaurant === 'string' && restaurant.length > 0;
  const hasDinedAt = typeof dinedAt === 'string' && dinedAt.length > 0;
  const hasNote = hasRestaurant || hasDinedAt;

  const testId = (suffix: string): string => `${testIdPrefix}-${suffix}-${roundId}`;
  const inputKey = `${testIdPrefix}-${roundId}`;
  const restaurantInputId = `${inputKey}-restaurant-input`;
  const dinedAtInputId = `${inputKey}-dinedAt-input`;
  const errorId = `${inputKey}-error`;
  const rootClass = `${styles.note} ${surface === 'paper' ? styles.onPaper : styles.onTheme}`;

  function openEditor(): void {
    if (busyRef.current) return;
    setDraftRestaurant(hasRestaurant ? (restaurant as string) : '');
    setDraftDinedAt(hasDinedAt ? (dinedAt as string) : '');
    setError(null);
    setErrorField(null);
    setSaved(false);
    setEditing(true);
  }

  function cancelEdit(): void {
    if (busyRef.current) return;
    setEditing(false);
    setError(null);
    setErrorField(null);
  }

  function changeField(field: MealNoteField, value: string): void {
    if (field === 'restaurant') setDraftRestaurant(value);
    else setDraftDinedAt(value);
    if (error !== null) {
      setError(null);
      setErrorField(null);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busyRef.current) return;
    if (offline) {
      // 保存按钮此时是禁用态；即使通过回车等方式提交，也绝不发请求。
      setError('当前离线，联网后才能保存请客记录');
      setErrorField(null);
      return;
    }
    const validation = validateMealNote(draftRestaurant, draftDinedAt);
    if (validation !== null) {
      setError(validation.message);
      setErrorField(validation.field);
      return;
    }
    const requestRoundId = roundId;
    const trimmed = draftRestaurant.trim();
    const submittedDinedAt = draftDinedAt;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setErrorField(null);
    try {
      const result = await store.saveMealDetails(requestRoundId, {
        restaurant: trimmed,
        dinedAt: submittedDinedAt,
      });
      if (!mountedRef.current || roundRef.current !== requestRoundId) return;
      if (result.ok) {
        // 展示数据仍来自新快照的 props；这里只收起表单并亮出内联确认。
        setEditing(false);
        setSaved(true);
        onNotify(`请客记录已保存：${trimmed} · ${formatDinedAt(submittedDinedAt)}。`, 'success');
      } else {
        setError(result.error.message || SAVE_FALLBACK);
        onNotify(result.error.message || SAVE_FALLBACK, 'error');
      }
    } catch (caught) {
      if (!mountedRef.current || roundRef.current !== requestRoundId) return;
      const message = errorText(caught, SAVE_FALLBACK);
      setError(message);
      onNotify(message, 'error');
    } finally {
      if (mountedRef.current && roundRef.current === requestRoundId) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  }

  return (
    <section className={rootClass} data-testid={`${testIdPrefix}-${roundId}`} aria-label="请客记录">
      <div className={styles.head}>
        <h5 className={styles.title}>
          <span className={styles.titleMark} aria-hidden="true" />
          请客记录
        </h5>
        {!editing && (
          <button
            type="button"
            className={styles.editBtn}
            data-testid={testId('edit')}
            onClick={openEditor}
          >
            {hasNote ? '改一下' : '记一下'}
          </button>
        )}
      </div>

      {editing ? (
        <form
          className={styles.form}
          noValidate
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
        >
          <div className={styles.field}>
            <label className={styles.label} htmlFor={restaurantInputId}>
              餐厅
            </label>
            <input
              id={restaurantInputId}
              type="text"
              className={styles.input}
              value={draftRestaurant}
              maxLength={40}
              placeholder="比如：楼下那家牛肉面"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="done"
              disabled={busy}
              aria-invalid={errorField === 'restaurant' ? true : undefined}
              aria-describedby={error !== null ? errorId : undefined}
              data-testid={testId('restaurant')}
              onChange={(event) => changeField('restaurant', event.target.value)}
            />
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor={dinedAtInputId}>
              用餐时间
            </label>
            {/* iOS Safari 会忽略原生日期时间的 box-sizing 并自带最小宽度/高度；
                把边框、背景和固定高度放到普通 div 上，原生输入只负责显示与取值。 */}
            <div
              className={`${styles.dateField}${errorField === 'dinedAt' ? ` ${styles.dateFieldInvalid}` : ''}${busy ? ` ${styles.dateFieldDisabled}` : ''}`}
              data-testid={testId('dinedAt-field')}
            >
              <input
                id={dinedAtInputId}
                type="datetime-local"
                className={`${styles.input} ${styles.dateInput}`}
                value={draftDinedAt}
                step={60}
                disabled={busy}
                aria-invalid={errorField === 'dinedAt' ? true : undefined}
                aria-describedby={error !== null ? errorId : undefined}
                data-testid={testId('dinedAt')}
                onChange={(event) => changeField('dinedAt', event.target.value)}
              />
            </div>
          </div>

          {offline && (
            <p className={styles.offline} data-testid={testId('offline')}>
              当前离线：联网后才能保存请客记录。
            </p>
          )}
          {error !== null && (
            <p className={styles.error} id={errorId} role="alert" data-testid={testId('error')}>
              {error}
            </p>
          )}

          <div className={styles.actions}>
            <button
              type="button"
              className={styles.cancelBtn}
              data-testid={testId('cancel')}
              disabled={busy}
              onClick={cancelEdit}
            >
              取消
            </button>
            <button
              type="submit"
              className={styles.saveBtn}
              data-testid={testId('save')}
              disabled={offline || busy}
              aria-busy={busy}
              title={offline ? '离线中，联网后才能保存请客记录' : undefined}
            >
              {busy ? '保存中…' : '保存记录'}
            </button>
          </div>
        </form>
      ) : (
        <div className={styles.viewWrap}>
          {hasNote ? (
            <dl className={styles.view} data-testid={testId('text')}>
              {hasRestaurant && (
                <div className={styles.viewRow}>
                  <dt className={styles.viewLabel}>餐厅：</dt>
                  <dd className={styles.viewValue}>{restaurant}</dd>
                </div>
              )}
              {hasDinedAt && (
                <div className={styles.viewRow}>
                  <dt className={styles.viewLabel}>用餐时间：</dt>
                  <dd className={styles.viewValue}>{formatDinedAt(dinedAt as string)}</dd>
                </div>
              )}
            </dl>
          ) : (
            <p className={styles.empty} data-testid={testId('empty')}>
              还没记下餐厅和时间
            </p>
          )}
          {saved && (
            <p className={styles.saved} role="status" data-testid={testId('saved')}>
              已记下，这一顿有回忆了。
            </p>
          )}
        </div>
      )}
    </section>
  );
}
