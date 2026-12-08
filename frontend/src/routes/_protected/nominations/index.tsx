import { useCurrentUser, useSwitchBranch } from '../../../lib/auth/queries';
import { readNominationDraft } from '../../../features/nominations/nominationDraft';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { Stack, Group, Title, Button, Alert, Pagination, Text, Switch } from '@mantine/core';
import { useState } from 'react';
import { NominationListSearchSchema, hasManagementAccess } from '@portlog/schemas';
import type { NominationListItem, NominationListSearch, NominationStatus } from '@portlog/schemas';
import { NominationFilters } from '../../../features/nominations/components/NominationFilters';
import { NominationTable } from '../../../features/nominations/components/NominationTable';
import { useNominationList } from '../../../features/nominations/hooks/useNominationList';

// Statuses considered "active" — nominations the OPS team is actively working on
// (not yet departed and not cancelled).
const ACTIVE_STATUSES: NominationStatus[] = ['NOMINATED', 'IN_PORT', 'BERTHED'];

export const Route = createFileRoute('/_protected/nominations/')({
  validateSearch: (search) => NominationListSearchSchema.parse(search),
  component: NominationListPage,
});

function NominationListPage() {
  const navigate = useNavigate();
  const { data: user } = useCurrentUser();
  const switchBranch = useSwitchBranch();
  let hasPending = false;
  try {
    hasPending = !!user && readNominationDraft(localStorage, user.id) !== null;
  } catch {
    /* Storage is optional. */
  }
  const search = Route.useSearch();

  // Default to showing active nominations only; user can toggle to see all
  const [activeOnly, setActiveOnly] = useState(true);

  const { data, isLoading, isError, refetch } = useNominationList(search);

  // Client-side active filter — applied on top of any server-side status filter
  const filteredItems: NominationListItem[] = (() => {
    const items = data?.items ?? [];
    if (!activeOnly) return items;
    return items.filter((item) => ACTIVE_STATUSES.includes(item.status));
  })();

  const totalPages = data ? Math.ceil(data.total / data.pageSize) : 1;

  function setSearch(updates: Partial<NominationListSearch>) {
    const next: NominationListSearch = { ...search, ...updates };
    void navigate({ to: '/nominations', search: next });
  }

  function handleClear() {
    void navigate({ to: '/nominations', search: { page: 1, pageSize: search.pageSize } });
  }

  return (
    <Stack p="xl" gap="md">
      <Group justify="space-between" align="center">
        <Title order={2}>Nominated Vessels</Title>
        {hasManagementAccess(user) && (
          <Button onClick={() => void navigate({ to: '/nominations/new' })}>
            {hasPending ? 'Continue pending nomination' : 'New Nomination'}
          </Button>
        )}
      </Group>

      {hasManagementAccess(user) && user?.branchId && (
        <Alert color="blue" title="Branch filter is active">
          <Group justify="space-between" gap="sm">
            <Text size="sm">
              Showing {user.branchCode ?? 'the selected branch'} nominations only. Nominations from
              other branches are hidden from this list.
            </Text>
            <Button
              variant="light"
              size="xs"
              loading={switchBranch.isPending}
              onClick={() => {
                void switchBranch
                  .mutateAsync(null)
                  .then(() =>
                    navigate({
                      to: '/nominations',
                      search: { page: 1, pageSize: search.pageSize },
                    }),
                  )
                  .catch(() => {
                    /* The error below keeps the current branch visible. */
                  });
              }}
            >
              Show all branches
            </Button>
          </Group>
          {switchBranch.isError && (
            <Text size="sm" c="red" mt="xs">
              Could not change branch. Please try again.
            </Text>
          )}
        </Alert>
      )}

      <NominationFilters
        status={search.status}
        portId={search.portId}
        country={search.country}
        shipParticularId={search.shipParticularId}
        dateFrom={search.dateFrom}
        dateTo={search.dateTo}
        search={search.search}
        onStatusChange={(val) => setSearch({ status: val, page: 1 })}
        onPortChange={(val) => setSearch({ portId: val, page: 1 })}
        onCountryChange={(val) => setSearch({ country: val, page: 1 })}
        onVesselChange={(val) => setSearch({ shipParticularId: val, page: 1 })}
        onDateFromChange={(val) => setSearch({ dateFrom: val, page: 1 })}
        onDateToChange={(val) => setSearch({ dateTo: val, page: 1 })}
        onSearchChange={(val) => setSearch({ search: val, page: 1 })}
        onClear={handleClear}
      />

      <Group justify="flex-end">
        <Switch
          label="Active nominations only (Nominated + At Port + Berthed)"
          checked={activeOnly}
          onChange={(e) => setActiveOnly(e.currentTarget.checked)}
          size="sm"
        />
      </Group>

      {isError && (
        <Alert color="red" title="Failed to load nominations" withCloseButton={false}>
          <Group gap="sm">
            <Text size="sm">Something went wrong. Please try again.</Text>
            <Button variant="subtle" size="xs" color="red" onClick={() => void refetch()}>
              Retry
            </Button>
          </Group>
        </Alert>
      )}

      <NominationTable
        items={filteredItems}
        isLoading={isLoading}
        onRowClick={(id) => void navigate({ to: '/nominations/$id', params: { id } })}
      />

      {data && data.total > 0 && (
        <Group justify="space-between" align="center">
          <Text size="sm" c="dimmed">
            {activeOnly
              ? `${filteredItems.length} active nomination${filteredItems.length !== 1 ? 's' : ''} (of ${data.total} total)`
              : `${data.total} nomination${data.total !== 1 ? 's' : ''} found`}
          </Text>
          <Pagination
            total={totalPages}
            value={search.page}
            onChange={(page) => setSearch({ page })}
          />
        </Group>
      )}
    </Stack>
  );
}
