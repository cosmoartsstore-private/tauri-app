import { type KeyboardEvent, useEffect, useRef } from 'react';
import { activeTab } from '@/stores/store';
import { useStore } from '@/stores/useStore';
import type { TabId } from '@/types/mira';

interface TabDef {
  id: TabId;
  label: string;
}

const TAB_DEFS: TabDef[] = [
  { id: 'home', label: 'Home' },
  { id: 'calendar', label: 'Calendar' },
  { id: 'settings', label: 'Settings' },
  ...(import.meta.env.DEV ? [{ id: 'debug' as TabId, label: 'Debug' }] : []),
];

const TAB_IDS: TabId[] = TAB_DEFS.map((d) => d.id);

// 上部ナビゲーションバー。WAI-ARIA Tablist パターン（roving tabindex・矢印/Home/End 操作）に準拠する。
export function Navbar() {
  const currentTab = useStore(activeTab);
  const tabsRef = useRef<HTMLDivElement>(null);
  const prevTabRef = useRef<TabId>(currentTab);

  // タブ変更時、すでにナビバー内にフォーカスがあるときだけ新タブへフォーカスを移す。
  useEffect(() => {
    const prev = prevTabRef.current;
    prevTabRef.current = currentTab;
    if (prev === currentTab) return;
    const tabsEl = tabsRef.current;
    if (!tabsEl?.contains(document.activeElement)) return;
    const nextBtn = tabsEl.querySelector<HTMLButtonElement>(`.navbar-tab[data-tab="${currentTab}"]`);
    nextBtn?.focus();
  }, [currentTab]);

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const idx = TAB_IDS.indexOf(currentTab);
    if (idx < 0) return;
    let nextIdx: number;
    if (e.key === 'ArrowLeft') {
      nextIdx = (idx - 1 + TAB_IDS.length) % TAB_IDS.length;
    } else if (e.key === 'ArrowRight') {
      nextIdx = (idx + 1) % TAB_IDS.length;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else {
      nextIdx = TAB_IDS.length - 1;
    }
    const next = TAB_IDS[nextIdx];
    if (next !== undefined && next !== currentTab) {
      activeTab.set(next);
    }
  };

  return (
    <nav className="navbar">
      <div className="navbar-logo">Mira</div>
      <div
        ref={tabsRef}
        className="navbar-tabs"
        role="tablist"
        aria-label="メインナビゲーション"
        onKeyDown={handleKeyDown}
      >
        {TAB_DEFS.map((def) => {
          const isActive = def.id === currentTab;
          return (
            <button
              key={def.id}
              type="button"
              className={isActive ? 'navbar-tab active' : 'navbar-tab'}
              data-tab={def.id}
              role="tab"
              aria-controls={`page-${def.id}`}
              aria-selected={isActive}
              tabIndex={isActive ? 0 : -1}
              onClick={() => activeTab.set(def.id)}
            >
              {def.label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
