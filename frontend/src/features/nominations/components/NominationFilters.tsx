import { Group, Select, TextInput, Anchor, Stack } from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { useDebouncedValue } from '@mantine/hooks';
import { useState, useEffect } from 'react';
import { EntityPicker } from '../../../components/master-data/EntityPicker';
import { usePortCountries } from '../../../lib/api/master-data/ports';
import { fromDateParam, toDateParam } from '../../../lib/format/datetime';
import type { NominationStatus } from '@portlog/schemas';

const STATUS_OPTIONS: Array<{ value: NominationStatus | ''; label: string }> = [
  { value: '', label: 'All statuses' },
  { value: 'NOMINATED', label: 'Nominated' },
  { value: 'IN_PORT', label: 'At Port' },
  { value: 'BERTHED', label: 'Berthed' },
  { value: 'FULL_AWAY', label: 'Full Away' },
  { value: 'CANCELLED', label: 'Cancelled' },
];

interface NominationFiltersProps {
  status: NominationStatus | undefined;
  portId: string | undefined;
  country: string | undefined;
  shipParticularId: string | undefined;
  /** `YYYY-MM-DD`, not Date — see NominationListSearchSchema for why. */
  dateFrom: string | undefined;
  dateTo: string | undefined;
  search: string | undefined;
  onStatusChange: (val: NominationStatus | undefined) => void;
  onPortChange: (val: string | undefined) => void;
  onCountryChange: (val: string | undefined) => void;
  onVesselChange: (val: string | undefined) => void;
  onDateFromChange: (val: string | undefined) => void;
  onDateToChange: (val: string | undefined) => void;
  onSearchChange: (val: string | undefined) => void;
  onClear: () => void;
}

export function NominationFilters({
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
  const [debouncedSearch] = useDebouncedValue(localSearch, 300);

  // Propagate debounced search up
  useEffect(() => {
    onSearchChange(debouncedSearch !== '' ? debouncedSearch : undefined);
  }, [debouncedSearch, onSearchChange]);

  // Sync local search when parent clears filters
  useEffect(() => {
    setLocalSearch(search ?? '');
  }, [search]);

  // EntityPicker search state
  const [portSearch, setPortSearch] = useState('');
  const [vesselSearch, setVesselSearch] = useState('');

  function handleStatusChange(val: string | null) {
    if (!val) {
      onStatusChange(undefined);
    } else {
      onStatusChange(val as NominationStatus);
    }
  }

  function handlePortChange(val: string | null) {
    onPortChange(val ?? undefined);
    if (!val) setPortSearch('');
  }

  function handleVesselChange(val: string | null) {
    onVesselChange(val ?? undefined);
    if (!val) setVesselSearch('');
  }

  return (
    <Stack gap="xs">
      <Group align="flex-end" wrap="wrap" gap="sm">
        <Select
          label="Status"
          value={status ?? ''}
          onChange={handleStatusChange}
          data={STATUS_OPTIONS}
          w={160}
          clearable={false}
        />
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
        <TextInput
          label="Search"
          placeholder="Voyage, vessel, SN..."
          value={localSearch}
          onChange={(e) => setLocalSearch(e.currentTarget.value)}
          w={200}
        />
        <Anchor
          component="button"
          type="button"
          size="sm"
          c="dimmed"
          onClick={onClear}
          style={{ alignSelf: 'flex-end', paddingBottom: 6 }}
        >
          Clear filters
        </Anchor>
      </Group>
    </Stack>
  );
}
