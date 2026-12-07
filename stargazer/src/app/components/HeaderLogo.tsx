// 表示領域と配色に応じた STARGAZER のヘッダーロゴ画像を描画する。

import logoDark from '@/assets/logos/logo-dark.png';
import logoLight from '@/assets/logos/logo-light.png';
import logoMobileDark from '@/assets/logos/logo-mobile-dark.png';
import logoMobileLight from '@/assets/logos/logo-mobile-light.png';
import styles from './HeaderLogo.module.css';

const LOGO_ALT = 'STARGAZER';

export function HeaderLogo() {
  return (
    <div className={styles.headerLogo} data-header-logo>
      {/* サイドバー用フルロゴ */}
      <img src={logoDark} alt={LOGO_ALT} className={`${styles.headerLogo__img} ${styles.headerLogo__imgDark} ${styles.headerLogo__imgFull}`} />
      <img src={logoLight} alt={LOGO_ALT} className={`${styles.headerLogo__img} ${styles.headerLogo__imgLight} ${styles.headerLogo__imgFull}`} />
      {/* モバイルヘッダー用タイトルのみ */}
      <img src={logoMobileDark} alt={LOGO_ALT} className={`${styles.headerLogo__img} ${styles.headerLogo__imgDark} ${styles.headerLogo__imgMobile}`} />
      <img src={logoMobileLight} alt={LOGO_ALT} className={`${styles.headerLogo__img} ${styles.headerLogo__imgLight} ${styles.headerLogo__imgMobile}`} />
    </div>
  );
}
