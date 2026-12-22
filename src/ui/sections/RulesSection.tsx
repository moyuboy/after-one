import styles from './RulesSection.module.css';

export function RulesSection() {
  return (
    <section className={styles.rules} id="rules" aria-labelledby="rules-title">
      <div className="container">
        <header className={styles.head}>
          <div>
            <p className="kicker">HOUSE RULES / 桌规三则</p>
            <h2 id="rules-title" className={`sectionTitle ${styles.title}`}>先把规矩摆上桌。</h2>
          </div>
          <p className={styles.intro}>
            不拼酒量，拼谁把手机放得晚。
            <br />
            这是愿赌服输的夜账，不是养生打卡。
          </p>
        </header>

        <div className={styles.grid}>
          <article className={styles.rule}>
            <div className={styles.ruleTop}>
              <span className={styles.ruleNo}>01</span>
              <span className={styles.ruleTag}>先留证据</span>
            </div>
            <h3 className={styles.ruleTitle}>截图作凭证，<br />时间本人签。</h3>
            <p className={styles.ruleBody}>
              第二天白天，各自上传一张 iPhone「屏幕使用时间」截图，再确认前一晚实际几点睡的。截图证明手机用到几点，真正入睡时间由本人签字确认。
            </p>
            <div className={styles.ruleFoot}>
              <span className={styles.dotRule} aria-hidden="true" />
              按时线 · 第二天 18:00 前
            </div>
          </article>

          <article className={styles.rule}>
            <div className={styles.ruleTop}>
              <span className={styles.ruleNo}>02</span>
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
              一夜从当天 18:00 到第二天 17:59。凌晨 1 点看的是分钟，不四舍五入；补记往夜也算，只要交得出凭证。
            </p>
          </article>

          <article className={styles.rule}>
            <div className={styles.ruleTop}>
              <span className={styles.ruleNo}>03</span>
              <span className={styles.ruleTag}>愿赌服输</span>
            </div>
            <h3 className={styles.ruleTitle}>多熬的人请客，<br />平局算摸鱼的。</h3>
            <p className={styles.ruleBody}>
              1 点后入睡次数更多的一方请对方吃饭；次数一样（包括已开账的 0:0），按老规矩算摸鱼请。没交凭证的夜先不入账，补上后自动重算。
            </p>
            <div className={styles.ruleFoot}>
              <span className={styles.dotRule} aria-hidden="true" />
              账本空着的时候不讨债
            </div>
          </article>
        </div>

        <aside className={styles.note}>
          <span className={styles.noteTape} aria-hidden="true">备注</span>
          <p>
            <b>晚交能补，但会盖「迟交」章。</b>
            没图不算入账；同一个人同一夜可以重交，旧图和旧时间会被替换。开新一局后，上一局封账留档，不能再改。
          </p>
        </aside>
      </div>
    </section>
  );
}
