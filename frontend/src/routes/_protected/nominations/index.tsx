import { useCurrentUser, useSwitchBranch } from '../../../lib/auth/queries';
import { readNominationDraft } from '../../../features/nominations/nominationDraft';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { Stack, Group, Title, Button, Alert, Pagination, Text } from '@mantine/core';
import { Icon } from '../../../components/Brand';
import { NominationListSearchSchema, hasManagementAccess } from '@portlog/schemas';
import type { NominationListSearch } from '@portlog/schemas';
import { NominationFilters } from '../../../features/nominations/components/NominationFilters';
import { NominationTable } from '../../../features/nominations/components/NominationTable';
import { useNominationList } from '../../../features/nominations/hooks/useNominationList';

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

  const { data, isLoading, isError, refetch } = useNominationList({
    ...search,
    scope: search.status ? undefined : (search.scope ?? 'active'),
  });

  const totalPages = data ? Math.ceil(data.total / data.pageSize) : 1;

  function setSearch(updates: Partial<NominationListSearch>) {
    const next: NominationListSearch = { ...search, ...updates };
    void navigate({ to: '/nominations', search: next });
  }

  function handleClear() {
    void navigate({ to: '/nominations', search: { page: 1, pageSize: search.pageSize } });
  }

  return (
    <Stack className="work-page">
      <Group justify="space-between" align="center">
        <div>
          <Title order={2}>Nominated Vessels</Title>
          <Text c="dimmed" size="sm">
            Track port calls from nomination through departure.
          </Text>
        </div>
        {hasManagementAccess(user) && (
          <Button
            leftSection={<Icon name={hasPending ? 'right' : 'plus'} />}
            onClick={() => void navigate({ to: '/nominations/new' })}
          >
            {hasPending ? 'Continue pending nomination' : 'New Nomination'}
          </Button>
        )}
      </Group>

      {hasManagementAccess(user) && user?.branchId && (
        <div className="branch-notice">
          <Group justify="space-between" gap="sm">
            <Text size="sm">
              Showing {user.branchCode ?? 'the selected branch'} nominations only.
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
        </div>
      )}

      <section className="panel ledger">
        <NominationFilters
          scope={search.scope}
          status={search.status}
          portId={search.portId}
          country={search.country}
          shipParticularId={search.shipParticularId}
          dateFrom={search.dateFrom}
          dateTo={search.dateTo}
          search={search.search}
          onStatusChange={(status, scope) => setSearch({ status, scope, page: 1 })}
          onPortChange={(val) => setSearch({ portId: val, page: 1 })}
          onCountryChange={(val) => setSearch({ country: val, page: 1 })}
          onVesselChange={(val) => setSearch({ shipParticularId: val, page: 1 })}
          onDateFromChange={(val) => setSearch({ dateFrom: val, page: 1 })}
          onDateToChange={(val) => setSearch({ dateTo: val, page: 1 })}
          onSearchChange={(val) => setSearch({ search: val, page: 1 })}
          onClear={handleClear}
        />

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

        {!isError && (
          <div className="scroll-table">
            <NominationTable
              items={data?.items ?? []}
              isLoading={isLoading}
              onRowClick={(id) => void navigate({ to: '/nominations/$id', params: { id } })}
            />
          </div>
        )}

        {data && data.total > 0 && (
          <Group className="page-controls" justify="space-between" align="center">
            <Text size="sm" c="dimmed">
              {data.total} nomination{data.total !== 1 ? 's' : ''}
            </Text>
            <Pagination
              size="sm"
              siblings={0}
              total={totalPages}
              value={search.page}
              onChange={(page) => setSearch({ page })}
            />
          </Group>
        )}
      </section>
    </Stack>
  );
}
