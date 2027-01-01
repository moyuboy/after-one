import { useEffect, useState } from 'react';
import { IconCamera, IconClock, IconCoin } from '../components/Icons';
import styles from './RulesSection.module.css';

export function RulesSection() {
  // 手机默认收起长规则卡，桌面默认展开；断点变化时跟随一次初始默认值，用户手动展开后不强行覆盖。
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 760px)').matches : false,
  );
  const [expanded, setExpanded] = useState(() =>
    typeof window !== 'undefined' ? !window.matchMedia('(max-width: 760px)').matches : true,
  );

  useEffect(() => {
    const media = window.matchMedia('(max-width: 760px)');
    const onChange = (event: MediaQueryListEvent) => {
      setIsMobile(event.matches);
      setExpanded(!event.matches);
    };
    setIsMobile(media.matches);
    setExpanded(!media.matches);
    media.addEventListener?.('change', onChange);
    return () => media.removeEventListener?.('change', onChange);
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
          <strong aria-hidden="true">{showBody ? '−' : '+'}</strong>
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
                  周一到周五要上班，所以周日晚上到周四晚上要早睡；这 5 个夜里凌晨 01:00 后入睡记过点 1 次。第二天白天（不晚于次日 18:00）记下入睡时间即可入账，iPhone「屏幕使用时间」截图选填，忘了也能交；晚交也能补盖「迟交」章。
                </p>
                <div className={styles.ruleFoot}>
                  <span className={styles.dotRule} aria-hidden="true" />
                  比拼夜 · 周日 / 周一 / 周二 / 周三 / 周四
                </div>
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
                  凌晨 01:00 整不算，01:01 起算过点。看的是分钟，不四舍五入；在比拼夜（周日~周四）内，01:01 之后入睡就记过点 1 次。
                </p>
                <div className={styles.ruleFoot}>
                  <span className={styles.dotRule} aria-hidden="true" />
                  只看分钟，不四舍五入
                </div>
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
                  周五 18:00 封账结算本周：次数多的人请客，平局（含已开账的 0:0）摸鱼请，空账「还没开张」不讨债。周五晚和周六晚不计数、不能交凭证；封账后已有记录不能改或撤回，但本人还没入账的比拼夜可在周日 18:00 前补交（按实际时间标「迟交」，照常计入原周）。周日 18:00 自动开启新一周，旧周归档只读。
                </p>
                <div className={styles.ruleFoot}>
                  <span className={styles.dotRule} aria-hidden="true" />
                  到点自动开，不用手动重开
                </div>
              </article>
            </div>

            <aside className={styles.note}>
              <span className={styles.noteTape}>备注</span>
              <p>
                <b>周末休息，但遗漏仍可补交 · 每周日 18:00 自动更新。</b>
                周五 18:00 封账后已有记录只读：不能改时间、重交或撤回；周五晚、周六晚随便熬夜不记账。本人还没入账的周日~周四比拼夜，可在下周日 18:00 前补交，只新增那一夜，按实际时间盖「迟交」章并计入原周比分。到下周日 18:00 自动封账留档、开启下一周（第 N+1 周），旧周的时间记录和已留截图在「全部记录」里随时回看。
              </p>
            </aside>
          </>
        )}
      </div>
    </section>
  );
}
