import { useEffect, useState } from 'react';
import { IconCamera, IconClock, IconCoin } from '../components/Icons';
import styles from './RulesSection.module.css';

export function RulesSection() {
  // 手机默认收起、桌面始终展开：showBody = !isMobile || expanded。
  // expanded 初值 false，仅在手机上由用户点击翻转；跨断点 resize 只更新 isMobile、不重置 expanded——
  // 这样桌面首次缩到手机仍是默认收起，而用户在手机上手动展开后跨断点来回切也不丢展开状态。
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 760px)').matches : false,
  );
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 760px)');
    const onChange = (event: MediaQueryListEvent) => {
      setIsMobile(event.matches);
    };
    setIsMobile(media.matches);
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', onChange);
      return () => media.removeEventListener('change', onChange);
    }
    // 老 Safari 兼容兜底
    media.addListener?.(onChange);
    return () => media.removeListener?.(onChange);
  }, []);

  const showBody = !isMobile || expanded;

  return (
    <section className={styles.rules} id="rules" aria-labelledby="rules-title">
      <div className="container">
        <header className={styles.head}>
          <div>
            <p className="kicker">HOW TO PLAY · 玩法说明书</p>
            <h2 id="rules-title" className={`sectionTitle ${styles.title}`}>先把规矩摆上桌。</h2>
          </div>
          <p className={styles.intro}>
            周一到周五要上班，周日到周四得早睡。
            <br />
            周五晚、周六晚放开熬，不记过点。
          </p>
        </header>

        <button
          type="button"
          className={styles.mobileToggle}
          aria-expanded={showBody}
          aria-controls="rules-grid-body"
          onClick={() => setExpanded((value) => !value)}
        >
          <span>{showBody ? '收起桌规全文' : '展开桌规三则（周日~周四比拼 · 01:01 起算过点）'}</span>
          <strong aria-hidden="true">{showBody ? '-' : '+'}</strong>
        </button>

        {showBody && (
          <>
            <div className={styles.grid} id="rules-grid-body">
              <article className={`${styles.rule} ${styles.ruleItemA}`}>
                <div className={styles.ruleTop}>
                  <span className={styles.itemIconBox} aria-hidden="true">
                    <IconCamera size={24} />
                  </span>
                  <span className={styles.ruleNo}>ITEM 01</span>
                  <span className={styles.ruleTag}>5 夜比拼</span>
                </div>
                <h3 className={styles.ruleTitle}>周日至周四，<br />5 个夜比拼。</h3>
                <p className={styles.ruleBody}>
                  这 5 个夜里，01:00 后入睡记过点 1 次。第二天不晚于 18:00 记下入睡时间即入账；截图选填，晚交也能补，标「迟交」。
                </p>
              </article>

              <article className={`${styles.rule} ${styles.ruleItemB}`}>
                <div className={styles.ruleTop}>
                  <span className={styles.itemIconBox} aria-hidden="true">
                    <IconClock size={24} />
                  </span>
                  <span className={styles.ruleNo}>ITEM 02</span>
                  <span className={styles.ruleTag}>按分钟算</span>
                </div>
                <h3 className={styles.ruleTitle}>一点整不算，<br />一点零一才加餐。</h3>
                <div className={styles.cutoffVisual} aria-label="凌晨 1 点整不算过点，1 点 01 分起算过点">
                  <span className={styles.cutoffTime}>01:00</span>
                  <em className={styles.cutoffCalm}>不算</em>
                  <i aria-hidden="true">→</i>
                  <span className={styles.cutoffTime}>01:01</span>
                  <em className={styles.cutoffLate}>过点 +1</em>
                </div>
                <p className={styles.ruleBody}>
                  只看分钟，不四舍五入；比拼夜 01:01 起入睡记 1 次。
                </p>
              </article>

              <article className={`${styles.rule} ${styles.ruleItemC}`}>
                <div className={styles.ruleTop}>
                  <span className={styles.itemIconBox} aria-hidden="true">
                    <IconCoin size={24} />
                  </span>
                  <span className={styles.ruleNo}>ITEM 03</span>
                  <span className={styles.ruleTag}>自动开周</span>
                </div>
                <h3 className={styles.ruleTitle}>周五周六不比拼，<br />周日自动开新周。</h3>
                <p className={styles.ruleBody}>
                  周五 18:00 封账：过点多的请客，平局（含已开账 0:0）摸鱼请，空账不讨债。周五晚、周六晚不计数；封账后已有记录只读，遗漏的比拼夜可在周日 18:00 前补交，按实际时间标「迟交」并计入原周。周日 18:00 自动开新周，旧周只读。
                </p>
              </article>
            </div>

            <aside className={styles.note}>
              <span className={styles.noteTape}>备注</span>
              <p>
                <b>遗漏仍可补交，已有记录只读。</b>
                补交只新增那一夜，按实际时间标「迟交」，仍计入原周；旧周在「全部记录」里随时回看。
              </p>
            </aside>
          </>
        )}
      </div>
    </section>
  );
}
