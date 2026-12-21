import { Group, Select, TextInput, Button, Stack } from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { useDebouncedCallback } from '@mantine/hooks';
import { useState, useEffect } from 'react';
import { EntityPicker } from '../../../components/master-data/EntityPicker';
import { usePortCountries } from '../../../lib/api/master-data/ports';
import { fromDateParam, toDateParam } from '../../../lib/format/datetime';
import { Icon } from '../../../components/Brand';
import type { NominationStatus } from '@portlog/schemas';

const STATUS_OPTIONS: Array<{ value: NominationStatus | 'all' | 'active'; label: string }> = [
  { value: 'active', label: 'Active' },
  { value: 'all', label: 'All statuses' },
  { value: 'NOMINATED', label: 'Nominated' },
  { value: 'IN_PORT', label: 'At Port' },
  { value: 'BERTHED', label: 'Berthed' },
  { value: 'FULL_AWAY', label: 'Full Away' },
  { value: 'CANCELLED', label: 'Cancelled' },
];

interface NominationFiltersProps {
  scope: 'active' | 'all' | undefined;
  status: NominationStatus | undefined;
  portId: string | undefined;
  country: string | undefined;
  shipParticularId: string | undefined;
  /** `YYYY-MM-DD`, not Date — see NominationListSearchSchema for why. */
  dateFrom: string | undefined;
  dateTo: string | undefined;
  search: string | undefined;
  onStatusChange: (val: NominationStatus | undefined, scope?: 'all' | 'active') => void;
  onPortChange: (val: string | undefined) => void;
  onCountryChange: (val: string | undefined) => void;
  onVesselChange: (val: string | undefined) => void;
  onDateFromChange: (val: string | undefined) => void;
  onDateToChange: (val: string | undefined) => void;
  onSearchChange: (val: string | undefined) => void;
  onClear: () => void;
}

export function NominationFilters({
  scope,
  status,
  portId,
  country,
  shipParticularId,
  dateFrom,
  dateTo,
  search,
  onStatusChange,
  onPortChange,
  onCountryChange,
  onVesselChange,
  onDateFromChange,
  onDateToChange,
  onSearchChange,
  onClear,
}: NominationFiltersProps) {
  const { data: countries } = usePortCountries();
  const countryOptions = [
    { value: '', label: 'All countries' },
    ...(countries ?? []).map((c) => ({ value: c, label: c })),
  ];
  // Local search state for debouncing
  const [localSearch, setLocalSearch] = useState(search ?? '');
  const count = [portId, country, shipParticularId, dateFrom, dateTo].filter(Boolean).length;
  const [expanded, setExpanded] = useState(count > 0);
  const updateSearch = useDebouncedCallback((value: string) => {
    if (value !== (search ?? '')) onSearchChange(value || undefined);
  }, 300);
  useEffect(() => setLocalSearch(search ?? ''), [search]);

  // EntityPicker search state
  const [portSearch, setPortSearch] = useState('');
  const [vesselSearch, setVesselSearch] = useState('');

  function handlePortChange(val: string | null) {
    onPortChange(val ?? undefined);
    if (!val) setPortSearch('');
  }

  function handleVesselChange(val: string | null) {
    onVesselChange(val ?? undefined);
    if (!val) setVesselSearch('');
  }

  return (
    <Stack gap={0}>
      <div className="status-tabs" role="group" aria-label="Nomination status">
        {STATUS_OPTIONS.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            aria-pressed={(status ?? scope ?? 'active') === value}
            onClick={() =>
              value === 'all' || value === 'active'
                ? onStatusChange(undefined, value)
                : onStatusChange(value)
            }
          >
            {label}
          </button>
        ))}
      </div>
      <Group className="toolbar" gap="sm">
        <TextInput
          aria-label="Search"
          maxLength={100}
          leftSection={<Icon name="search" />}
          placeholder="Search voyage, vessel or SN…"
          value={localSearch}
          onChange={(e) => {
            setLocalSearch(e.currentTarget.value);
            updateSearch(e.currentTarget.value);
          }}
        />
        <Button
          variant="default"
          leftSection={<Icon name="filters" />}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          Filters{count ? ' (' + count + ')' : ''}
        </Button>
        {(count > 0 || localSearch || status || scope === 'all') && (
          <Button
            variant="subtle"
            onClick={() => {
              setLocalSearch('');
              updateSearch(search ?? '');
              updateSearch.flush();
              setPortSearch('');
              setVesselSearch('');
              onClear();
            }}
          >
            Clear filters
          </Button>
        )}
      </Group>
      {expanded && (
        <Group className="advanced" align="flex-end" gap="sm">
          <EntityPicker
            endpoint="/master-data/ports"
            label="Port"
            value={portId ?? null}
            onChange={handlePortChange}
            searchValue={portSearch}
            onSearchChange={setPortSearch}
            placeholder="All ports"
          />
          <Select
            label="Country"
            value={country ?? ''}
            onChange={(val) => onCountryChange(val ? val : undefined)}
            data={countryOptions}
            w={160}
            searchable
            clearable={false}
          />
          <EntityPicker
            endpoint="/master-data/ship-particulars"
            label="Vessel"
            value={shipParticularId ?? null}
            onChange={handleVesselChange}
            searchValue={vesselSearch}
            onSearchChange={setVesselSearch}
            placeholder="All vessels"
          />
          <DatePickerInput
            label="Date from"
            value={fromDateParam(dateFrom)}
            onChange={(val) => onDateFromChange(val ? toDateParam(val) : undefined)}
            clearable
            placeholder="Any"
            w={150}
          />
          <DatePickerInput
            label="Date to"
            value={fromDateParam(dateTo)}
            onChange={(val) => onDateToChange(val ? toDateParam(val) : undefined)}
            clearable
            placeholder="Any"
            w={150}
          />
        </Group>
      )}
    </Stack>
  );
}
