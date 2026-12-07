// 機能別ガイドへ固定の実画面画像と注釈一覧を埋め込む。

import applicantDataScreenshot from '@/assets/guide-screenshots/applicant-data.png';
import attendanceScreenshot from '@/assets/guide-screenshots/attendance.png';
import castScreenshot from '@/assets/guide-screenshots/cast.png';
import importScreenshot from '@/assets/guide-screenshots/import.png';
import lotteryScreenshot from '@/assets/guide-screenshots/lottery.png';
import matchingScreenshot from '@/assets/guide-screenshots/matching.png';
import ngCastScreenshot from '@/assets/guide-screenshots/ng-cast.png';
import ngCautionScreenshot from '@/assets/guide-screenshots/ng-caution.png';
import tweetScreenshot from '@/assets/guide-screenshots/tweet.png';
import type { FeatureId } from '@/features/guide/types/guideFeature';
import { messages } from '@/messages/ja';
import styles from './GuidePage.module.css';

type AnnotationPoint = {
  number: number;
  title: string;
  description: string;
  x: number;
  y: number;
};

type FeatureSampleMeta = {
  title: string;
  summary: string;
  points: AnnotationPoint[];
};

type FeatureSampleScene = {
  key: string;
  title?: string;
  points: AnnotationPoint[];
  initialNgTab?: 'cast-ng' | 'caution';
};

// 実画面プレビュー上へ重ねる注釈と、表示中ナビゲーションの定義。
const FEATURE_SAMPLE_META: Record<FeatureId, FeatureSampleMeta> = {
  'applicant-data': { title: messages.GuidePage.meta.applicantData.title, summary: messages.GuidePage.meta.applicantData.summary, points: [{ number: 1, title: messages.GuidePage.meta.applicantData.point1.title, description: messages.GuidePage.meta.applicantData.point1.description, x: 34.7, y: 8.3 }, { number: 2, title: messages.GuidePage.meta.applicantData.point2.title, description: messages.GuidePage.meta.applicantData.point2.description, x: 50.3, y: 8.3 }, { number: 3, title: messages.GuidePage.meta.applicantData.point3.title, description: messages.GuidePage.meta.applicantData.point3.description, x: 34.6, y: 17.8 }, { number: 4, title: messages.GuidePage.meta.applicantData.point4.title, description: messages.GuidePage.meta.applicantData.point4.description, x: 71.9, y: 23.3 }, { number: 5, title: messages.GuidePage.meta.applicantData.point5.title, description: messages.GuidePage.meta.applicantData.point5.description, x: 87.4, y: 17.8 }] },
  import: { title: messages.GuidePage.meta.import.title, summary: messages.GuidePage.meta.import.summary, points: [{ number: 1, title: messages.GuidePage.meta.import.point1.title, description: messages.GuidePage.meta.import.point1.description, x: 25.7, y: 16.9 }, { number: 2, title: messages.GuidePage.meta.import.point2.title, description: messages.GuidePage.meta.import.point2.description, x: 33.3, y: 29.4 }, { number: 3, title: messages.GuidePage.meta.import.point3.title, description: messages.GuidePage.meta.import.point3.description, x: 40.8, y: 71.6 }, { number: 4, title: messages.GuidePage.meta.import.point4.title, description: messages.GuidePage.meta.import.point4.description, x: 68.9, y: 92.2 }, { number: 5, title: messages.GuidePage.meta.import.point5.title, description: messages.GuidePage.meta.import.point5.description, x: 86.2, y: 92.2 }] },
  lottery: { title: messages.GuidePage.meta.lottery.title, summary: messages.GuidePage.meta.lottery.summary, points: [{ number: 1, title: messages.GuidePage.meta.lottery.point1.title, description: messages.GuidePage.meta.lottery.point1.description, x: 39.0, y: 19.9 }, { number: 2, title: messages.GuidePage.meta.lottery.point2.title, description: messages.GuidePage.meta.lottery.point2.description, x: 41.0, y: 39.8 }, { number: 3, title: messages.GuidePage.meta.lottery.point3.title, description: messages.GuidePage.meta.lottery.point3.description, x: 25.0, y: 70.8 }, { number: 4, title: messages.GuidePage.meta.lottery.point4.title, description: messages.GuidePage.meta.lottery.point4.description, x: 87.6, y: 9.8 }, { number: 5, title: messages.GuidePage.meta.lottery.point5.title, description: messages.GuidePage.meta.lottery.point5.description, x: 76.6, y: 92.7 }] },
  matching: { title: messages.GuidePage.meta.matching.title, summary: messages.GuidePage.meta.matching.summary, points: [{ number: 1, title: messages.GuidePage.meta.matching.point1.title, description: messages.GuidePage.meta.matching.point1.description, x: 29, y: 28 }, { number: 2, title: messages.GuidePage.meta.matching.point2.title, description: messages.GuidePage.meta.matching.point2.description, x: 42, y: 71 }, { number: 3, title: messages.GuidePage.meta.matching.point3.title, description: messages.GuidePage.meta.matching.point3.description, x: 73, y: 43 }, { number: 4, title: messages.GuidePage.meta.matching.point4.title, description: messages.GuidePage.meta.matching.point4.description, x: 55, y: 37 }, { number: 5, title: messages.GuidePage.meta.matching.point5.title, description: messages.GuidePage.meta.matching.point5.description, x: 83, y: 22 }] },
  cast: { title: messages.GuidePage.meta.cast.title, summary: messages.GuidePage.meta.cast.summary, points: [{ number: 1, title: messages.GuidePage.meta.cast.point1.title, description: messages.GuidePage.meta.cast.point1.description, x: 29, y: 29 }, { number: 2, title: messages.GuidePage.meta.cast.point2.title, description: messages.GuidePage.meta.cast.point2.description, x: 31, y: 82 }, { number: 3, title: messages.GuidePage.meta.cast.point3.title, description: messages.GuidePage.meta.cast.point3.description, x: 57, y: 39 }, { number: 4, title: messages.GuidePage.meta.cast.point4.title, description: messages.GuidePage.meta.cast.point4.description, x: 48, y: 17 }, { number: 5, title: messages.common.delete, description: messages.GuidePage.meta.cast.point5.description, x: 46, y: 68 }] },
  ng: { title: messages.GuidePage.meta.ng.title, summary: messages.GuidePage.meta.ng.summary, points: [{ number: 1, title: messages.GuidePage.meta.ng.point1.title, description: messages.GuidePage.meta.ng.point1.description, x: 31, y: 13 }, { number: 2, title: messages.GuidePage.meta.ng.point2.title, description: messages.GuidePage.meta.ng.point2.description, x: 36, y: 26 }, { number: 3, title: messages.GuidePage.meta.ng.point3.title, description: messages.GuidePage.meta.ng.point3.description, x: 62, y: 36 }, { number: 4, title: messages.GuidePage.meta.ng.point4.title, description: messages.GuidePage.meta.ng.point4.description, x: 58, y: 27 }, { number: 5, title: messages.GuidePage.meta.ng.point5.title, description: messages.GuidePage.meta.ng.point5.description, x: 78, y: 54 }] },
  attendance: { title: messages.GuidePage.meta.attendance.title, summary: messages.GuidePage.meta.attendance.summary, points: [{ number: 1, title: messages.GuidePage.meta.attendance.point1.title, description: messages.GuidePage.meta.attendance.point1.description, x: 26, y: 13 }, { number: 2, title: messages.GuidePage.meta.attendance.point2.title, description: messages.GuidePage.meta.attendance.point2.description, x: 38, y: 38 }, { number: 3, title: messages.GuidePage.meta.attendance.point3.title, description: messages.GuidePage.meta.attendance.point3.description, x: 68, y: 38 }, { number: 4, title: messages.GuidePage.meta.attendance.point4.title, description: messages.GuidePage.meta.attendance.point4.description, x: 83, y: 20 }, { number: 5, title: messages.GuidePage.meta.attendance.point5.title, description: messages.GuidePage.meta.attendance.point5.description, x: 36, y: 13 }] },
  tweet: { title: messages.GuidePage.meta.tweet.title, summary: messages.GuidePage.meta.tweet.summary, points: [{ number: 1, title: messages.GuidePage.meta.tweet.point1.title, description: messages.GuidePage.meta.tweet.point1.description, x: 40, y: 30 }, { number: 2, title: messages.GuidePage.meta.tweet.point2.title, description: messages.GuidePage.meta.tweet.point2.description, x: 40, y: 44 }, { number: 3, title: messages.GuidePage.meta.tweet.point3.title, description: messages.GuidePage.meta.tweet.point3.description, x: 70, y: 27 }, { number: 4, title: messages.GuidePage.meta.tweet.point4.title, description: messages.GuidePage.meta.tweet.point4.description, x: 81, y: 43 }, { number: 5, title: messages.GuidePage.meta.tweet.point5.title, description: messages.GuidePage.meta.tweet.point5.description, x: 72, y: 47 }] },
};

const GUIDE_FEATURE_SCREENSHOT_PATHS: Record<FeatureId, string> = {
  'applicant-data': applicantDataScreenshot,
  import: importScreenshot,
  lottery: lotteryScreenshot,
  matching: matchingScreenshot,
  cast: castScreenshot,
  ng: ngCastScreenshot,
  attendance: attendanceScreenshot,
  tweet: tweetScreenshot,
};

function resolveGuideFeatureScreenshot(feature: FeatureId, initialNgTab?: 'cast-ng' | 'caution'): string {
  if (feature === 'ng' && initialNgTab === 'caution') {
    return ngCautionScreenshot;
  }
  return GUIDE_FEATURE_SCREENSHOT_PATHS[feature];
}

interface GuideActualFeaturePreviewProps {
  feature: FeatureId;
  initialNgTab?: 'cast-ng' | 'caution';
  points?: AnnotationPoint[];
}

/** 保存済みの実画面画像を表示し、操作箇所の注釈だけを画像上へ重ねる。 */
export function GuideActualFeaturePreview({ feature, initialNgTab, points = [] }: GuideActualFeaturePreviewProps) {
  const imagePath = resolveGuideFeatureScreenshot(feature, initialNgTab);
  const featureTitle = FEATURE_SAMPLE_META[feature].title;

  return (
    <div className={styles.guidePreviewAppFrame}>
      <img className={styles.guidePreviewImage} src={imagePath} alt={messages.GuidePage.sampleScreen.imageAlt({ feature: featureTitle })} loading="lazy" decoding="async" draggable={false} />
      <div className={styles.guidePreviewMarkerLayer} aria-hidden="true">
        {points.map(point => (
          <span key={point.number} className={styles.guidePreviewMarker} style={{ left: `${point.x}%`, top: `${point.y}%` }}>{point.number}</span>
        ))}
      </div>
    </div>
  );
}

export function FeatureGuideSample({ feature }: { feature: FeatureId }) {
  const meta = FEATURE_SAMPLE_META[feature];
  const scenes: FeatureSampleScene[] = feature === 'matching'
    ? [{ key: 'conditions', title: messages.GuidePage.sampleScreen.matchingConditions, points: meta.points.filter((point) => point.number <= 3) }, { key: 'results', title: messages.GuidePage.sampleScreen.matchingResults, points: meta.points.filter((point) => point.number >= 4) }]
    : feature === 'ng'
      ? [{ key: 'cast-ng', title: messages.GuidePage.sampleScreen.castNg, points: meta.points.filter((point) => point.number <= 3), initialNgTab: 'cast-ng' }, { key: 'caution', title: messages.GuidePage.sampleScreen.caution, points: meta.points.filter((point) => point.number >= 4), initialNgTab: 'caution' }]
      : [{ key: 'default', points: meta.points }];

  return (
    <section className={styles.featureGuideSample}>
      <div className={styles.featureGuideSampleHeader}>
        <div>
          <span className={styles.featureGuideSampleEyebrow}>{messages.GuidePage.sampleScreen.eyebrow}</span>
          <h3>{meta.title}</h3>
        </div>
        <p>{meta.summary}</p>
      </div>

      <div className={styles.featureGuideSampleLayout}>
        <div className={styles.guidePreviewScenes}>
          {scenes.map((scene) => (
            <div key={scene.key} className={styles.guidePreviewScene}>
              {scene.title && <h4 className={styles.guidePreviewSceneTitle}>{scene.title}</h4>}
              <GuideActualFeaturePreview feature={feature} initialNgTab={scene.initialNgTab} points={scene.points} />
            </div>
          ))}
        </div>

        <ol className={styles.featureGuideLegend}>
          {meta.points.map(point => (
            <li key={point.number} className={styles.featureGuideLegendItem}>
              <span>{point.number}</span>
              <div>
                <strong>{point.title}</strong>
                <p>{point.description}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
