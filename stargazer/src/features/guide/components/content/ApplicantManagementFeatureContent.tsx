// 応募者データ、取込、抽選、マッチングの機能別ガイド本文。

import { BarChart3, CheckCircle, Database, FileText } from 'lucide-react';
import type React from 'react';
import { FeatureGuideSample } from '@/features/guide/components/GuideFeatureSample';
import type { FeatureId } from '@/features/guide/types/guideFeature';
import { messages } from '@/messages/ja';
import { FeatureHeader, FeatureTable, GuideActionTable, getGuideFeatureHeadingId, NOTICE_SECTION_TITLE, NoteList, Section, StepList } from './GuideContentPrimitives';

type ApplicantManagementFeatureId = Extract<FeatureId, 'applicant-data' | 'import' | 'lottery' | 'matching'>;

export const APPLICANT_MANAGEMENT_FEATURE_CONTENT: Record<ApplicantManagementFeatureId, React.ReactNode> = {
  'applicant-data': (
    <div>
      <FeatureHeader icon={<Database size={26} />} headingId={getGuideFeatureHeadingId('applicant-data')} title={messages.GuidePage.nav.applicantData} description={messages.GuidePage.feature.applicantData.description} />
      <FeatureGuideSample feature="applicant-data" />

      <Section title={messages.GuidePage.section.overview}>
        <p>{messages.GuidePage.feature.applicantData.overview}</p>
      </Section>

      <Section title={messages.GuidePage.section.mainFeatures}><FeatureTable items={[messages.GuidePage.feature.applicantData.feature1, messages.GuidePage.feature.applicantData.feature2, messages.GuidePage.feature.applicantData.feature3, messages.GuidePage.feature.applicantData.feature4, messages.GuidePage.feature.applicantData.feature5, messages.GuidePage.feature.applicantData.feature6, messages.GuidePage.feature.applicantData.feature7, messages.GuidePage.feature.applicantData.feature8]} /></Section>

      <Section title={messages.GuidePage.feature.applicantData.cautionTitle}>
        <p>
          {messages.GuidePage.feature.applicantData.cautionIntro}
          <br />
          {messages.GuidePage.feature.applicantData.cautionDetail}
        </p>
      </Section>

      <Section title={NOTICE_SECTION_TITLE}><NoteList items={[messages.GuidePage.feature.applicantData.note1, messages.GuidePage.feature.applicantData.note2, messages.GuidePage.feature.applicantData.note3]} /></Section>
    </div>
  ),

  'import': (
    <div>
      <FeatureHeader icon={<FileText size={26} />} headingId={getGuideFeatureHeadingId('import')} title={messages.GuidePage.nav.import} description={messages.GuidePage.feature.import.description} />
      <FeatureGuideSample feature="import" />

      <Section title={messages.GuidePage.feature.import.stepsTitle}><StepList items={[messages.GuidePage.feature.import.step1, messages.GuidePage.feature.import.step2, messages.GuidePage.feature.import.step3, messages.GuidePage.feature.import.step4, messages.GuidePage.feature.import.step5, messages.GuidePage.feature.import.step6, messages.GuidePage.feature.import.step7, messages.GuidePage.feature.import.step8]} /></Section>

      <Section title={messages.GuidePage.feature.import.mappingTitle}>
        <FeatureTable items={[messages.GuidePage.feature.import.mapping1, messages.GuidePage.feature.import.mapping2, messages.GuidePage.feature.import.mapping3, messages.GuidePage.feature.import.mapping4]} />
        <p style={{ marginTop: 8 }}>{messages.GuidePage.feature.import.mappingHelp}</p>
      </Section>

      <Section title={messages.GuidePage.section.preview}>
        <p>{messages.GuidePage.feature.import.previewDescription}</p>
      </Section>

      <Section title={NOTICE_SECTION_TITLE}><NoteList items={[messages.GuidePage.feature.import.note1, messages.GuidePage.feature.import.note2, messages.GuidePage.feature.import.note3]} /></Section>
    </div>
  ),

  'lottery': (
    <div>
      <FeatureHeader icon={<CheckCircle size={26} />} headingId={getGuideFeatureHeadingId('lottery')} title={messages.GuidePage.nav.lottery} description={messages.GuidePage.feature.lottery.description} />
      <FeatureGuideSample feature="lottery" />

      <Section title={messages.GuidePage.feature.lottery.matchingFormatTitle}><GuideActionTable rows={[{ target: messages.GuidePage.feature.lottery.rotationTitle, action: messages.GuidePage.feature.lottery.rotationDescription }, { target: messages.GuidePage.feature.lottery.random, action: messages.GuidePage.feature.lottery.randomDescription }, { target: messages.GuidePage.feature.lottery.groupTitle, action: messages.GuidePage.feature.lottery.groupDescription }, { target: messages.GuidePage.feature.lottery.onlyTitle, action: messages.GuidePage.feature.lottery.onlyDescription }]} /></Section>

      <Section title={messages.GuidePage.feature.lottery.settingsTitle}><FeatureTable items={[messages.GuidePage.feature.lottery.setting1, messages.GuidePage.feature.lottery.setting2, messages.GuidePage.feature.lottery.setting3, messages.GuidePage.feature.lottery.setting4, messages.GuidePage.feature.lottery.setting5, messages.GuidePage.feature.lottery.setting6, messages.GuidePage.feature.lottery.setting7]} /></Section>

      <Section title={messages.GuidePage.feature.lottery.statusTitle}>
        <p>{messages.GuidePage.feature.lottery.statusDescription}</p>
      </Section>

      <Section title={messages.GuidePage.feature.lottery.afterExecutionTitle}><FeatureTable items={[messages.GuidePage.feature.lottery.result1, messages.GuidePage.feature.lottery.result2, messages.GuidePage.feature.lottery.result3, messages.GuidePage.feature.lottery.result4, messages.GuidePage.feature.lottery.result5]} /></Section>

      <Section title={NOTICE_SECTION_TITLE}><NoteList items={[messages.GuidePage.feature.lottery.note1, messages.GuidePage.feature.lottery.note2, messages.GuidePage.feature.lottery.note3]} /></Section>
    </div>
  ),

  'matching': (
    <div>
      <FeatureHeader icon={<BarChart3 size={26} />} headingId={getGuideFeatureHeadingId('matching')} title={messages.GuidePage.nav.matching} description={messages.GuidePage.feature.matching.description} />
      <FeatureGuideSample feature="matching" />

      <Section title={messages.GuidePage.section.screenLayout}><FeatureTable items={[messages.GuidePage.feature.matching.layout1, messages.GuidePage.feature.matching.layout2, messages.GuidePage.feature.matching.layout3, messages.GuidePage.feature.matching.layout4]} /></Section>

      <Section title={messages.GuidePage.feature.matching.ngTitle}>
        <p>{messages.GuidePage.feature.matching.ngDescription}</p>
        <FeatureTable items={[messages.GuidePage.feature.matching.ng1, messages.GuidePage.feature.matching.ng2]} />
      </Section>

      <Section title={messages.GuidePage.feature.matching.executeTitle}>
        <p>{messages.GuidePage.feature.matching.executeDescription}</p>
      </Section>

      <Section title={messages.GuidePage.feature.matching.outputTitle}>
        <FeatureTable items={[messages.GuidePage.feature.matching.output1, messages.GuidePage.feature.matching.output2, messages.GuidePage.feature.matching.output3]} />
        <ul style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '10px 0 0', padding: 0, listStyle: 'none' }}>
          {([{ label: messages.GuidePage.feature.matching.firstChoice, bg: '#f5c400', text: '#000' }, { label: messages.GuidePage.feature.matching.secondChoice, bg: '#a8a8a8', text: '#000' }, { label: messages.GuidePage.feature.matching.thirdChoice, bg: '#ad6f2d', text: '#fff' }, { label: messages.GuidePage.feature.matching.laterChoice, bg: '#4a4a4a', text: '#bbb' }] as const).map(b => (
            <li key={b.label} style={{ padding: '4px 10px', borderRadius: 20, background: b.bg, color: b.text, fontSize: 12, fontWeight: 700 }}>{b.label}</li>
          ))}
        </ul>
      </Section>

      <Section title={NOTICE_SECTION_TITLE}><NoteList items={[messages.GuidePage.feature.matching.note1, messages.GuidePage.feature.matching.note2, messages.GuidePage.feature.matching.note3, messages.GuidePage.feature.matching.note4]} /></Section>
    </div>
  ),
};
