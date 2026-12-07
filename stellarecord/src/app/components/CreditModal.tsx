import { getVersion } from '@tauri-apps/api/app';
import { openUrl } from '@tauri-apps/plugin-opener';
import { useEffect, useState } from 'react';
import avatarSrc from '@/assets/avatar.jpg';
import logoDarkSrc from '@/assets/logos/logo-dark.png';
import { StellaIcon, stellaIconNames } from '@/components/Icons';
import { appDisplayName, publisherName } from '@/config/constants';
import { closeDialog, closeDialogOnBackdrop, useModalDialog } from '@/hooks/useModalDialog';
import { messages } from '@/messages/ja';
import shared from '@/styles/shared.module.css';
import styles from './CreditModal.module.css';

const LINKS = [
  { label: messages.CreditModal.profileLink, icon: stellaIconNames.sparkle, url: 'https://lit.link/planet_vrc' },
  { label: messages.CreditModal.xLink, icon: stellaIconNames.bell, url: 'https://x.com/planet_vrc' },
  { label: messages.CreditModal.storeLink, icon: stellaIconNames.rocket, url: 'https://cosmo-arts-store.booth.pm/' },
] as const;

/** クレジットモーダルを開閉するヘッダー右側のフローティングボタン。 */
export function CreditButton() {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <>
      <button type="button" className={styles.trigger} onClick={() => {
          setIsOpen(true);
        }} aria-label={messages.CreditModal.title}>
        <StellaIcon name={stellaIconNames.info} style={{ width: '18px', height: '18px', fill: 'currentColor' }} />
      </button>

      {isOpen && (
        <CreditModal
          onClose={() => { setIsOpen(false); }}
        />
      )}
    </>
  );
}

/** 制作者情報・アプリバージョン・外部リンクを表示するクレジットモーダル本体。 */
function CreditModal({ onClose }: { onClose: () => void }) {
  const [version, setVersion] = useState('');
  const dialogRef = useModalDialog();

  useEffect(() => {
    void getVersion().then(setVersion);
  }, []);

  /** 指定 URL を OS の既定ブラウザで開く。 */
  const handleLink = (url: string) => {
    void openUrl(url);
  };

  return (
    <dialog ref={dialogRef} className={shared.modalOverlay} aria-labelledby="credit-title" onClose={onClose} onMouseDown={closeDialogOnBackdrop}>
      <div className={`${shared.modalContent} ${styles.modal}`}>
        <h3 id="credit-title" className={styles.visuallyHidden}>{messages.CreditModal.title}</h3>
        {/* biome-ignore lint/a11y/noAutofocus: HTML dialog 仕様に従いモーダル表示時の初期フォーカスを指定する。 */}
        <button type="button" className={styles.closeButton} onClick={closeDialog} aria-label={messages.CreditModal.close} autoFocus><StellaIcon name={stellaIconNames.close} /></button>
        <div className={styles.banner}>
          <div className={styles.bannerGlow} />
          <img src={logoDarkSrc} alt={appDisplayName} className={styles.bannerLogo} />
          {version && <span className={styles.bannerVersion}>v{version}</span>}
        </div>

        <div className={styles.body}>
          <div className={styles.profile}>
            <img src={avatarSrc} alt={messages.CreditModal.author} className={styles.avatar} />
            <div className={styles.profileText}>
              <p className={styles.brandName}>{publisherName}</p>
              <p className={styles.creatorName}>{messages.CreditModal.authorByline}</p>
            </div>
          </div>

          <div className={styles.divider} />

          <div className={styles.links}>
            {LINKS.map((link) => (
              <button key={link.label} type="button" className={styles.linkItem} onClick={() => {
                  handleLink(link.url);
                }}>
                <span className={styles.linkIcon}><StellaIcon name={link.icon} style={{ width: '14px', height: '14px', fill: 'currentColor' }} /></span>
                <span className={styles.linkLabel}>{link.label}</span>
                <span className={styles.linkArrow}>&#8250;</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </dialog>
  );
}
