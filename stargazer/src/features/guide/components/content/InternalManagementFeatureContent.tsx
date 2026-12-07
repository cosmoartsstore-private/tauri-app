// キャスト、NG、出欠、投稿の機能別ガイド本文。

import { Calendar, Settings, Users, UserX } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { FeatureGuideSample } from '@/features/guide/components/GuideFeatureSample';
import type { FeatureId } from '@/features/guide/types/guideFeature';
import { messages } from '@/messages/ja';
import { FeatureHeader, FeatureTable, GuideActionTable, getGuideFeatureHeadingId, NOTICE_SECTION_TITLE, NoteList, Section } from './GuideContentPrimitives';

type InternalManagementFeatureId = Extract<FeatureId, 'cast' | 'ng' | 'attendance' | 'tweet'>;

const TWEET_PLACEHOLDER_CODE_STYLE: CSSProperties = {
  fontFamily: 'monospace',
  fontWeight: 700,
  fontSize: 13,
  color: 'var(--accent-primary)',
  background: 'rgba(var(--theme-accent-rgb, 88, 101, 242), 0.12)',
  padding: '2px 8px',
  borderRadius: 4,
  flexShrink: 0,
};

export const INTERNAL_MANAGEMENT_FEATURE_CONTENT: Record<InternalManagementFeatureId, ReactNode> = {
  'cast': (
    <div>
      <FeatureHeader icon={<Users size={26} />} headingId={getGuideFeatureHeadingId('cast')} title={messages.GuidePage.nav.cast} description={messages.GuidePage.feature.cast.description} />
      <FeatureGuideSample feature="cast" />

      <Section title={messages.GuidePage.section.screenLayout}>
        <p>{messages.GuidePage.feature.cast.layoutDescription}</p>
      </Section>

      <Section title={messages.GuidePage.feature.cast.listTitle}><FeatureTable items={[messages.GuidePage.feature.cast.list1, messages.GuidePage.feature.cast.list2, messages.GuidePage.feature.cast.list3, messages.GuidePage.feature.cast.list4]} /></Section>

      <Section title={messages.GuidePage.feature.cast.detailTitle}><FeatureTable items={[messages.GuidePage.feature.cast.detail1, messages.GuidePage.feature.cast.detail2, messages.GuidePage.feature.cast.detail3, messages.GuidePage.feature.cast.detail4, messages.GuidePage.feature.cast.detail5, messages.GuidePage.feature.cast.detail6, messages.GuidePage.feature.cast.detail7, messages.GuidePage.feature.cast.detail8]} /></Section>

      <Section title={messages.GuidePage.feature.cast.attendanceRelationTitle}>
        <p>{messages.GuidePage.feature.cast.attendanceRelation}</p>
      </Section>

      <Section title={NOTICE_SECTION_TITLE}><NoteList items={[messages.GuidePage.feature.cast.note1, messages.GuidePage.feature.cast.note2, messages.GuidePage.feature.cast.note3, messages.GuidePage.feature.cast.note4, messages.GuidePage.feature.cast.note5, messages.GuidePage.feature.cast.note6]} /></Section>
    </div>
  ),

  'ng': (
    <div>
      <FeatureHeader icon={<UserX size={26} />} headingId={getGuideFeatureHeadingId('ng')} title={messages.GuidePage.nav.ng} description={messages.GuidePage.feature.ng.description} />
      <FeatureGuideSample feature="ng" />

      <Section title={messages.GuidePage.section.tabStructure}><FeatureTable items={[messages.GuidePage.feature.ng.tab1, messages.GuidePage.feature.ng.tab2]} /></Section>

      <Section title={messages.GuidePage.feature.ng.castTabTitle}>
        <p>{messages.GuidePage.feature.ng.castTabDescription}</p>
        <FeatureTable items={[messages.GuidePage.feature.ng.castFeature1, messages.GuidePage.feature.ng.castFeature2, messages.GuidePage.feature.ng.castFeature3, messages.GuidePage.feature.ng.castFeature4, messages.GuidePage.feature.ng.castFeature5]} />
      </Section>

      <Section title={messages.GuidePage.feature.ng.cautionTabTitle}>
        <p>{messages.GuidePage.feature.ng.cautionTabDescription}</p>

        <h4 style={{ color: 'var(--text-heading)', fontSize: 14, fontWeight: 600, margin: '16px 0 8px' }}>{messages.GuidePage.feature.ng.candidateSection}</h4>
        <FeatureTable items={[messages.GuidePage.feature.ng.candidate1, messages.GuidePage.feature.ng.candidate2, messages.GuidePage.feature.ng.candidate3, messages.GuidePage.feature.ng.candidate4]} />

        <h4 style={{ color: 'var(--text-heading)', fontSize: 14, fontWeight: 600, margin: '16px 0 8px' }}>{messages.GuidePage.feature.ng.registeredSection}</h4>
        <FeatureTable items={[messages.GuidePage.feature.ng.registered1, messages.GuidePage.feature.ng.registered2, messages.GuidePage.feature.ng.registered3, messages.GuidePage.feature.ng.registered4]} />
      </Section>

      <Section title={NOTICE_SECTION_TITLE}><NoteList items={[messages.GuidePage.feature.ng.note1, messages.GuidePage.feature.ng.note2, messages.GuidePage.feature.ng.note3]} /></Section>
    </div>
  ),

  'attendance': (
    <div>
      <FeatureHeader icon={<Calendar size={26} />} headingId={getGuideFeatureHeadingId('attendance')} title={messages.GuidePage.nav.attendance} description={messages.GuidePage.feature.attendance.description} />
      <FeatureGuideSample feature="attendance" />

      <Section title={messages.GuidePage.section.tabStructure}><FeatureTable items={[messages.GuidePage.feature.attendance.tab1, messages.GuidePage.feature.attendance.tab2]} /></Section>

      <Section title={messages.GuidePage.feature.attendance.settingsTabTitle}>
        <p>{messages.GuidePage.feature.attendance.settingsDescription}</p>
        <FeatureTable items={[messages.GuidePage.feature.attendance.setting1, messages.GuidePage.feature.attendance.setting2, messages.GuidePage.feature.attendance.setting3, messages.GuidePage.feature.attendance.setting4, messages.GuidePage.feature.attendance.setting5]} />

        <h4 style={{ color: 'var(--text-heading)', fontSize: 14, fontWeight: 600, margin: '16px 0 8px' }}>{messages.GuidePage.feature.attendance.saveModalTitle}</h4>
        <FeatureTable items={[messages.GuidePage.feature.attendance.modal1, messages.GuidePage.feature.attendance.modal2, messages.GuidePage.feature.attendance.modal3, messages.GuidePage.feature.attendance.modal4, messages.GuidePage.feature.attendance.modal5]} />
      </Section>

      <Section title={messages.GuidePage.feature.attendance.historyTabTitle}><FeatureTable items={[messages.GuidePage.feature.attendance.history1, messages.GuidePage.feature.attendance.history2, messages.GuidePage.feature.attendance.history3]} /></Section>

      <Section title={NOTICE_SECTION_TITLE}><NoteList items={[messages.GuidePage.feature.attendance.note1, messages.GuidePage.feature.attendance.note2, messages.GuidePage.feature.attendance.note3, messages.GuidePage.feature.attendance.note4]} /></Section>
    </div>
  ),

  'tweet': (
    <div>
      <FeatureHeader icon={<Settings size={26} />} headingId={getGuideFeatureHeadingId('tweet')} title={messages.GuidePage.nav.tweet} description={messages.GuidePage.feature.tweet.description} />
      <FeatureGuideSample feature="tweet" />

      <Section title={messages.GuidePage.section.screenLayout}><FeatureTable items={[messages.GuidePage.feature.tweet.layout1, messages.GuidePage.feature.tweet.layout2]} /></Section>

      <Section title={messages.GuidePage.feature.tweet.editorTitle}>
        <p>{messages.GuidePage.feature.tweet.editorDescription}</p>

        <h4 style={{ color: 'var(--text-heading)', fontSize: 14, fontWeight: 600, margin: '16px 0 8px' }}>{messages.GuidePage.feature.tweet.placeholderListTitle}</h4>
        <GuideActionTable rows={[
          {
            target: <code style={TWEET_PLACEHOLDER_CODE_STYLE}>{messages.GuidePage.feature.tweet.castsToken}</code>,
            action: messages.GuidePage.feature.tweet.castsDescription,
          },
          {
            target: <code style={TWEET_PLACEHOLDER_CODE_STYLE}>{messages.GuidePage.feature.tweet.eventNameToken}</code>,
            action: messages.GuidePage.feature.tweet.eventNameDescription,
          },
        ]} />
        <p style={{ marginTop: 10, fontSize: 13, color: 'var(--text-muted)' }}>{messages.GuidePage.feature.tweet.placeholderHelp}</p>
      </Section>

      <Section title={messages.GuidePage.section.preview}><FeatureTable items={[messages.GuidePage.feature.tweet.preview1, messages.GuidePage.feature.tweet.preview2, messages.GuidePage.feature.tweet.preview3, messages.GuidePage.feature.tweet.preview4]} /></Section>

      <Section title={NOTICE_SECTION_TITLE}><NoteList items={[messages.GuidePage.feature.tweet.note1, messages.GuidePage.feature.tweet.note2, messages.GuidePage.feature.tweet.note3]} /></Section>
    </div>
  ),
};
