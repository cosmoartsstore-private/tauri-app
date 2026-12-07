import { INPUT_LIMITS } from '@/config/constants';
import { messages } from '@/messages/ja';
import type { CastBean } from '@/types/entities';
import { findCastNameUsages } from '@/utils/castReferences';
import { X_USERNAME_PATTERN } from '@/utils/xId';

export type ContactMarkerKind = 'externalChat' | 'vrchat' | 'x' | 'https' | 'text' | 'empty';
export type EventMutationResult = 'saved' | 'failed' | 'stale';

export const CAST_SEARCH_MAX_LENGTH = INPUT_LIMITS.SEARCH_QUERY;
export const CAST_NAME_MAX_LENGTH = INPUT_LIMITS.NAME;
export const CAST_GROUP_NAME_MAX_LENGTH = INPUT_LIMITS.NAME;
export const CAST_ALIAS_MAX_LENGTH = INPUT_LIMITS.NAME;
export const CAST_MEMO_MAX_LENGTH = INPUT_LIMITS.NOTES;
export const CAST_CONTACT_MAX_LENGTH = 4_096;

export interface CommonShortcutLink {
  key: 'externalChat' | 'x' | 'vrchat';
  label: string;
  marker: string;
  url: string;
}

// 名簿全体から開く共通ショートカットと、連絡先入力値の表示分類を一つの定義に揃える。
export const COMMON_SHORTCUT_LINKS: readonly CommonShortcutLink[] = [
  {
    key: 'externalChat',
    label: messages.CastManagementPage.discordLabel,
    marker: messages.CastManagementPage.discordMarker,
    url: 'https://discord.com/channels/@me',
  },
  {
    key: 'x',
    label: messages.CastManagementPage.xLabel,
    marker: messages.CastManagementPage.xMarker,
    url: 'https://x.com/i/chat',
  },
  {
    key: 'vrchat',
    label: messages.CastManagementPage.vrchatLabel,
    marker: messages.CastManagementPage.vrchatMarker,
    url: 'https://vrchat.com/home',
  },
];

function isHttpsContactUrl(url: string): boolean {
  return url.trim().toLowerCase().startsWith('https://');
}

function getXProfileUrl(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed.startsWith('@')) return null;
  const username = trimmed.replace(/^@+/, '');
  if (!X_USERNAME_PATTERN.test(username)) return null;
  return `https://x.com/${username}`;
}

export function getOpenableContactUrl(url: string): string | null {
  const trimmed = url.trim();
  if (isHttpsContactUrl(trimmed)) return trimmed;
  return getXProfileUrl(trimmed);
}

export function getContactMarker(url: string): { label: string; kind: ContactMarkerKind } {
  const trimmed = url.trim();
  const lowerUrl = trimmed.toLowerCase();
  const matched = COMMON_SHORTCUT_LINKS.find((item) => lowerUrl.startsWith(item.url.toLowerCase()));
  if (matched) return { label: matched.marker, kind: matched.key };
  if (!trimmed) return { label: messages.CastManagementPage.urlMarker, kind: 'empty' };
  if (lowerUrl.startsWith('https://vrchat.com/')) {
    return { label: messages.CastManagementPage.vrchatMarker, kind: 'vrchat' };
  }
  if (
    lowerUrl.startsWith('https://x.com/')
    || lowerUrl.startsWith('https://twitter.com/')
    || getXProfileUrl(trimmed)
  ) {
    return { label: messages.CastManagementPage.xMarker, kind: 'x' };
  }
  if (isHttpsContactUrl(trimmed)) {
    return { label: messages.CastManagementPage.httpsMarker, kind: 'https' };
  }
  return { label: messages.CastManagementPage.textMarker, kind: 'text' };
}

export function getFormalNameConflictMessage(name: string, casts: CastBean[]): string | null {
  const usage = findCastNameUsages(name, casts)[0];
  if (!usage) return null;
  if (usage.source === 'name') {
    return messages.CastManagementPage.formalNameInUse({ name });
  }
  return messages.CastManagementPage.formalNameUsedAsAlias({ name, castName: usage.castName });
}

export function getAliasConflictMessage(alias: string, casts: CastBean[], owner: CastBean, editingAliasIndex?: number): string | null {
  const usage = findCastNameUsages(alias, casts).find((item) => !(item.castId === owner.id && item.source === 'alias' && item.aliasIndex === editingAliasIndex));
  if (!usage) return null;
  if (usage.castId === owner.id && usage.source === 'name') {
    return messages.CastManagementPage.aliasMatchesFormalName({ alias });
  }
  if (usage.castId === owner.id) {
    return messages.CastManagementPage.aliasAlreadyRegistered({ alias });
  }
  if (usage.source === 'name') {
    return messages.CastManagementPage.aliasUsedAsFormalName({ alias, castName: usage.castName });
  }
  return messages.CastManagementPage.aliasUsedByOtherCast({ alias, castName: usage.castName });
}

export function filterCasts(casts: CastBean[], searchQuery: string): CastBean[] {
  const query = searchQuery.trim().toLowerCase();
  if (!query) return casts;
  return casts.filter((cast) => (cast.name.toLowerCase().includes(query) || cast.aliases?.some((alias) => alias.toLowerCase().includes(query))));
}

export function getEditableContactUrls(cast: CastBean): string[] {
  return cast.contact_urls && cast.contact_urls.length > 0 ? cast.contact_urls : [''];
}
