// 機能別ガイドの静的説明で共有する見出しと一覧の表示部品。

import React from 'react';
import styles from '@/features/guide/components/GuidePage.module.css';
import type { FeatureId } from '@/features/guide/types/guideFeature';
import { messages } from '@/messages/ja';

const STEP_NUMBER_STYLE: React.CSSProperties = {
  width: 26,
  height: 26,
  borderRadius: '50%',
  background: 'var(--accent-primary)',
  color: '#fff',
  fontSize: 12,
  fontWeight: 700,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
  marginTop: 1,
};

export function getGuideFeatureHeadingId(feature: FeatureId): string {
  return `guide-feature-${feature}-heading`;
}

export function FeatureHeader({ icon, headingId, title, description }: {
  icon: React.ReactNode;
  headingId: string;
  title: string;
  description: string;
}) {
  const headerStyle: React.CSSProperties = {
    display: 'flex', alignItems: 'center', gap: 16,
    padding: '20px 22px',
    marginBottom: 24,
    marginLeft: -24, marginRight: -24, marginTop: -20,
    background: 'var(--guide-feature-header)',
    borderRadius: '10px 10px 0 0',
  };
  const iconStyle: React.CSSProperties = {
    width: 52, height: 52, flexShrink: 0,
    background: 'rgba(255,255,255,0.22)',
    borderRadius: 14,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    color: '#fff',
  };

  return (
    <header style={headerStyle}>
      <div style={iconStyle} aria-hidden="true">{icon}</div>
      <div>
        <h2 id={headingId} style={{ color: '#fff', fontSize: 20, fontWeight: 700, margin: 0, lineHeight: 1.3 }}>{title}</h2>
        <p style={{ color: 'rgba(255,255,255,0.85)', fontSize: 13, margin: '5px 0 0', lineHeight: 1.5 }}>{description}</p>
      </div>
    </header>
  );
}

// 注意枠の判定に使用する共通ラベル。
export const NOTICE_SECTION_TITLE = messages.GuidePage.section.notice;

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const headingId = React.useId();
  const isNotice = title === NOTICE_SECTION_TITLE;
  const sectionColor = isNotice ? 'var(--guide-notice)' : 'var(--border-default)';
  const headerBackground = isNotice ? 'var(--guide-notice)' : 'var(--surface-hover)';
  const headingWeight = isNotice ? 900 : 700;
  const headingColor = isNotice ? '#1a1000' : 'var(--text-muted)';

  return (
    <section style={{ marginBottom: 12 }} aria-labelledby={headingId}>
      <div style={{ border: `1px solid ${sectionColor}`, borderRadius: 10, overflow: 'hidden' }}>
        <div style={{ padding: '8px 14px', background: headerBackground, borderBottom: `1px solid ${sectionColor}` }}>
          <h3 id={headingId} style={{ fontSize: 11, fontWeight: headingWeight, color: headingColor, margin: 0, textTransform: 'uppercase', letterSpacing: '0.07em' }}>{title}</h3>
        </div>
        <div className={styles.guideContentSectionBody} style={{ padding: '14px 16px', fontSize: 14, color: 'var(--text-default)', lineHeight: 1.8, background: 'var(--surface-panel-muted)' }}>{children}</div>
      </div>
    </section>
  );
}

interface GuideActionRow {
  target: React.ReactNode;
  action: React.ReactNode;
}

interface GuideActionTableProps {
  rows: readonly GuideActionRow[];
}

function getReactNodeKeyText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(getReactNodeKeyText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    const tag = typeof node.type === 'string' ? node.type : 'el';
    return `<${tag}>${getReactNodeKeyText(node.props.children)}</${tag}>`;
  }
  return '';
}

/** 対象を行見出し、対応する操作をデータセルとして表示する。 */
export function GuideActionTable({ rows }: GuideActionTableProps) {
  return (
    <div className={styles.guideActionTableWrap}>
      <table className={styles.guideActionTable}>
        <thead>
          <tr>
            <th scope="col">{messages.GuidePage.table.target}</th>
            <th scope="col">{messages.GuidePage.table.action}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`${getReactNodeKeyText(row.target)}-${getReactNodeKeyText(row.action)}`}>
              <th scope="row">{row.target}</th>
              <td>{row.action}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function splitGuideFeatureItem(item: string, index: number): GuideActionRow {
  const bracketMatch = item.match(/^【([^】]+)】\s*(.+)$/u);
  if (bracketMatch) return { target: bracketMatch[1], action: bracketMatch[2] };

  const separatorIndex = item.indexOf('：');
  if (separatorIndex > 0) {
    return { target: item.slice(0, separatorIndex), action: item.slice(separatorIndex + 1) };
  }

  return { target: messages.GuidePage.table.item({ number: index + 1 }), action: item };
}

/** 文言カタログの「対象：操作」形式をガイド表へ変換する。 */
export function FeatureTable({ items }: { items: string[] }) {
  return <GuideActionTable rows={items.map(splitGuideFeatureItem)} />;
}

export function StepList({ items }: { items: string[] }) {
  return (
    <ol style={{ display: 'flex', flexDirection: 'column', gap: 6, margin: 0, padding: 0, listStyle: 'none' }}>
      {items.map((item, i) => (
        <li key={item} style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
          <span style={STEP_NUMBER_STYLE} aria-hidden="true">{i + 1}</span>
          <span style={{ fontSize: 14, color: 'var(--text-default)', lineHeight: 1.6, paddingTop: 4 }}>{item}</span>
        </li>
      ))}
    </ol>
  );
}

export function NoteList({ items }: { items: string[] }) {
  return (
    <ul style={{ display: 'flex', flexDirection: 'column', gap: 5, margin: 0, padding: 0, listStyle: 'none' }}>
      {items.map((item) => (
        <li key={item} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13, color: 'var(--text-default)', lineHeight: 1.6 }}>
          <span style={{ color: 'var(--guide-notice)', flexShrink: 0, fontWeight: 700 }} aria-hidden="true">•</span>
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}
