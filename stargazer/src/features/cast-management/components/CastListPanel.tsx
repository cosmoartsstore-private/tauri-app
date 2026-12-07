import { Search, UserPlus } from 'lucide-react';
import type { ChangeEvent, FormEvent } from 'react';
import { CAST_NAME_MAX_LENGTH, CAST_SEARCH_MAX_LENGTH, filterCasts } from '@/features/cast-management/utils/castManagementModel';
import { messages } from '@/messages/ja';
import shared from '@/styles/shared.module.css';
import type { CastBean } from '@/types/entities';
import styles from './CastManagementPage.module.css';

interface CastListItemProps {
  cast: CastBean;
  isSelected: boolean;
  onSelect: (castId: number) => void;
}

const CastListItem = ({ cast, isSelected, onSelect }: CastListItemProps) => {
  const handleClick = () => onSelect(cast.id);
  const className = `${shared.managementListItem}${
    isSelected ? ` ${shared.managementListItemSelected}` : ''
  }`;

  return (
    <button type="button" className={className} aria-pressed={isSelected} onClick={handleClick}>
      <span className={shared.managementListItem__info}>
        <span className={`${shared.managementListItem__name} ${styles.castListItemName}`}>{cast.name}</span>
        {cast.group_name && <span className={styles.castListItemGroup}>{cast.group_name}</span>}
      </span>
    </button>
  );
};

export interface CastListPanelProps {
  casts: CastBean[];
  selectedCastId: number | null;
  searchQuery: string;
  inputCastName: string;
  isCreating: boolean;
  onSearchQueryChange: (value: string) => void;
  onInputCastNameChange: (value: string) => void;
  onAddCast: () => void | Promise<void>;
  onSelectCast: (castId: number) => void;
}

export const CastListPanel = ({ casts, selectedCastId, searchQuery, inputCastName, isCreating, onSearchQueryChange, onInputCastNameChange, onAddCast, onSelectCast }: CastListPanelProps) => {
  const filteredCasts = filterCasts(casts, searchQuery);

  const handleSearchQueryChange = (event: ChangeEvent<HTMLInputElement>) => {
    onSearchQueryChange(event.currentTarget.value);
  };
  const handleInputCastNameChange = (event: ChangeEvent<HTMLInputElement>) => {
    onInputCastNameChange(event.currentTarget.value);
  };
  const handleAddCastSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isCreating) void onAddCast();
  };

  return (
    <div className={`${shared.managementListPanel} ${styles.castPanelHeight}`}>
      <div className={shared.managementListPanel__search}>
        <Search size={14} className={shared.managementListPanel__searchIcon} />
        <input type="search" className={shared.managementListPanel__searchInput} placeholder={messages.common.searchPlaceholder} aria-label={messages.common.searchPlaceholder} value={searchQuery} maxLength={CAST_SEARCH_MAX_LENGTH} onChange={handleSearchQueryChange} />
      </div>

      <div className={`${shared.managementListPanel__items} ${shared.customScrollbar}`}>
        {filteredCasts.length === 0 ? (
          <div className={shared.managementListPanel__empty}>{messages.CastManagementPage.noCasts}</div>
        ) : (
          filteredCasts.map((cast) => (<CastListItem key={cast.id} cast={cast} isSelected={cast.id === selectedCastId} onSelect={onSelectCast} />))
        )}
      </div>

      <div className={shared.managementListPanel__add}>
        <form className={shared.managementListPanel__addRow} onSubmit={handleAddCastSubmit}>
          <input type="text" className={shared.managementListPanel__addInput} placeholder={messages.CastManagementPage.addCastPlaceholder} aria-label={messages.CastManagementPage.addCastPlaceholder} value={inputCastName} maxLength={CAST_NAME_MAX_LENGTH} onChange={handleInputCastNameChange} disabled={isCreating} />
          <button type="submit" className={`${shared.btnSuccess} ${shared.managementListPanel__addBtn}`} disabled={isCreating} aria-label={messages.CastManagementPage.addCastAriaLabel}><UserPlus size={14} /></button>
        </form>
      </div>
    </div>
  );
};
