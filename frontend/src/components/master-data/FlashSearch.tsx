import { CloseButton, Loader, TextInput } from '@mantine/core';
import { Icon } from '../Brand';
import type { DirectoryRecord } from './directoryRecords';

export type FlashSearchResult = DirectoryRecord;

export interface FlashSearchProps {
  value: string;
  onChange: (query: string) => void;
  placeholder: string;
  label?: string;
  loading?: boolean;
  onEnter?: () => void;
}

export function FlashSearch({
  value,
  onChange,
  placeholder,
  label = 'Flash Search',
  loading,
  onEnter,
}: FlashSearchProps) {
  return (
    <TextInput
      aria-label={label}
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (!e.nativeEvent.isComposing) onEnter?.();
        } else if (e.key === 'Escape') {
          onChange('');
        }
      }}
      leftSection={loading ? <Loader size="xs" /> : <Icon name="search" size={16} />}
      rightSection={
        value ? (
          <CloseButton
            type="button"
            size="sm"
            aria-label="Clear search"
            onClick={() => onChange('')}
          />
        ) : null
      }
    />
  );
}
