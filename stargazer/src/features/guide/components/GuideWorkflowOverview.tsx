import { BarChart3, CheckCircle, Database, FileText, Settings, Users } from 'lucide-react';
import { messages } from '@/messages/ja';
import shared from '@/styles/shared.module.css';
import styles from './GuidePage.module.css';

/** 全体フローと、応募管理画面が担う範囲を説明する。 */
export function GuideWorkflowOverview() {
  return (
    <>
      {/* 概要グリッド */}
      <section className={styles.guideSection}>
        <h2 className={`${shared.pageHeaderTitle} ${shared.pageHeaderTitleMd} ${styles.guideSectionTitle}`}><BarChart3 size={22} />{messages.GuidePage.tab.flow}</h2>
        <div className={styles.guideFlowBox}>
          <div className={styles.guideFlowGrid}>
            {[{ icon: FileText, text: messages.GuidePage.flow.import.title, desc: messages.GuidePage.flow.import.description }, { icon: Database, text: messages.GuidePage.flow.applicantData.title, desc: messages.GuidePage.flow.applicantData.description }, { icon: Users, text: messages.GuidePage.flow.attendance.title, desc: messages.GuidePage.flow.attendance.description }, { icon: Settings, text: messages.GuidePage.flow.lottery.title, desc: messages.GuidePage.flow.lottery.description }, { icon: CheckCircle, text: messages.GuidePage.flow.matching.title, desc: messages.GuidePage.flow.matching.description }, { icon: BarChart3, text: messages.GuidePage.flow.output.title, desc: messages.GuidePage.flow.output.description }].map((item, idx) => (
              <div key={item.text} className={styles.guideFlowItem}>
                <item.icon size={24} className={styles.guideFlowItemIcon} />
                <div className={styles.guideFlowItemTitle}>{idx + 1}. {item.text}</div>
                <div className={styles.guideFlowItemDesc}>{item.desc}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className={styles.guideSection}>
        <h2 className={`${shared.pageHeaderTitle} ${shared.pageHeaderTitleMd} ${styles.guideSectionTitle}`}><Database size={22} />{messages.GuidePage.flow.applicantManagementTitle}</h2>
        <div className={`${styles.guideSectionGrid} ${styles.guideOverviewCardGrid}`}>
          {[{ title: messages.GuidePage.nav.import, body: messages.GuidePage.flow.applicantManagementImport }, { title: messages.GuidePage.nav.lottery, body: messages.GuidePage.flow.applicantManagementLottery }, { title: messages.GuidePage.nav.matching, body: messages.GuidePage.flow.applicantManagementMatching }].map((item) => (
            <div key={item.title} className={`${styles.guideCard} ${styles.guideOverviewCard}`}>
              <h3 className={styles.guideOverviewCardTitle}>{item.title}</h3>
              <p className={styles.guideOverviewCardBody}>{item.body}</p>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
