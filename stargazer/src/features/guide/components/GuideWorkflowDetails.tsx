// 全体フローに含まれる各画面の操作手順を表示する。

import { BarChart3, CheckCircle, Database, FileText, Settings, Users } from 'lucide-react';
import type React from 'react';
import type { FeatureId } from '@/features/guide/types/guideFeature';
import { messages } from '@/messages/ja';
import shared from '@/styles/shared.module.css';
import { GuideActualFeaturePreview } from './GuideFeatureSample';
import styles from './GuidePage.module.css';

interface WorkflowStep {
  number: number;
  icon: React.ReactNode;
  title: string;
  items: readonly string[];
  preview: {
    feature: FeatureId;
  };
}

const WORKFLOW_STEPS: readonly WorkflowStep[] = [{ number: 1, icon: <FileText size={18} />, title: messages.GuidePage.flow.import.title, items: [messages.GuidePage.flow.import.step1, messages.GuidePage.flow.import.step2, messages.GuidePage.flow.import.step3, messages.GuidePage.flow.import.step4], preview: { feature: 'import' } }, { number: 2, icon: <Database size={18} />, title: messages.GuidePage.flow.applicantData.title, items: [messages.GuidePage.flow.applicantData.step1, messages.GuidePage.flow.applicantData.step2, messages.GuidePage.flow.applicantData.step3, messages.GuidePage.flow.applicantData.step4], preview: { feature: 'applicant-data' } }, { number: 3, icon: <Users size={18} />, title: messages.GuidePage.flow.attendance.title, items: [messages.GuidePage.flow.attendance.step1, messages.GuidePage.flow.attendance.step2, messages.GuidePage.flow.attendance.step3, messages.GuidePage.flow.attendance.step4], preview: { feature: 'attendance' } }, { number: 4, icon: <Settings size={18} />, title: messages.GuidePage.flow.lottery.title, items: [messages.GuidePage.flow.lottery.step1, messages.GuidePage.flow.lottery.step2, messages.GuidePage.flow.lottery.step3, messages.GuidePage.flow.lottery.step4, messages.GuidePage.flow.lottery.step5], preview: { feature: 'lottery' } }, { number: 5, icon: <CheckCircle size={18} />, title: messages.GuidePage.flow.matching.title, items: [messages.GuidePage.flow.matching.step1, messages.GuidePage.flow.matching.step2, messages.GuidePage.flow.matching.step3, messages.GuidePage.flow.matching.step4], preview: { feature: 'matching' } }, { number: 6, icon: <BarChart3 size={18} />, title: messages.GuidePage.flow.output.title, items: [messages.GuidePage.flow.output.step1, messages.GuidePage.flow.output.step2, messages.GuidePage.flow.output.step3, messages.GuidePage.flow.output.step4], preview: { feature: 'matching' } }];

interface FlowStepHeaderProps {
  headingId: string;
  number: number;
  icon: React.ReactNode;
  title: string;
}

/** 基本的な流れで繰り返す、手順番号付きの共通見出し。 */
function FlowStepHeader({ headingId, number, icon, title }: FlowStepHeaderProps) {
  return (
    <header className={styles.guideWorkflowStepHeader}>
      <span className={styles.guideWorkflowStepNumber} aria-hidden="true">{number}.</span>
      <span aria-hidden="true">{icon}</span>
      <h3 id={headingId}>{title}</h3>
    </header>
  );
}

/** 工程内の操作を、TSV準備手順と同じ番号形式で表示する。 */
function FlowStepList({ items }: { items: readonly string[] }) {
  return (
    <ol className={styles.guideNumberedSteps}>
      {items.map((item) => <li key={item}>{item}</li>)}
    </ol>
  );
}

function WorkflowStepCard({ step }: { step: WorkflowStep }) {
  const headingId = `guide-workflow-step-${step.number}`;

  return (
    <article className={styles.guideCard} style={{ padding: 0, overflow: 'hidden' }} aria-labelledby={headingId}>
      <FlowStepHeader headingId={headingId} number={step.number} icon={step.icon} title={step.title} />
      <div className={styles.guideWorkflowStepLayout}>
        <FlowStepList items={step.items} />
        <GuideActualFeaturePreview feature={step.preview.feature} />
      </div>
    </article>
  );
}

/** 初回取込から結果出力までの各画面の操作手順を表示する。 */
export function GuideWorkflowDetails() {
  return (
    <section className={styles.guideSection}>
      <h2 className={`${shared.pageHeaderTitle} ${shared.pageHeaderTitleMd} ${styles.guideSectionTitle}`}>
        <FileText size={22} aria-hidden="true" />
        {messages.GuidePage.flow.stepDetailsTitle}
      </h2>
      <div className={styles.guideStackVertical}>{WORKFLOW_STEPS.map(step => <WorkflowStepCard key={step.number} step={step} />)}</div>
    </section>
  );
}
