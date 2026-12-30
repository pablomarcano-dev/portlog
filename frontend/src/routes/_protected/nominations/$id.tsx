import { hasManagementAccess } from '@portlog/schemas';
import { useCurrentUser } from '../../../lib/auth/queries';
import { AgentNominationEditor } from '../../../features/nominations/components/AgentNominationEditor';
import { createFileRoute } from '@tanstack/react-router';
import { Alert, Box, Button, Container, Group, Loader, Tabs, Title } from '@mantine/core';
import { NominationStatusBadge } from '../../../features/nominations/components/NominationStatusBadge';
import { useNominationMessages } from '../../../features/nominations/api/useNominationMessages';
import { useNominationClients } from '../../../features/nominations/hooks/useNominationClients';
import classes from '../../../features/nominations/components/CallDetail.module.css';
import { useState } from 'react';
import { NominationForm } from '../../../features/nominations/components/NominationForm';
import { CancelNominationButton } from '../../../features/nominations/components/CancelNominationButton';
import { StatusHistoryTimeline } from '../../../features/nominations/components/StatusHistoryTimeline';
import { MessagesPanel } from '../../../features/nominations/components/MessagesPanel';
import { BranchDocumentsPanel } from '../../../features/branch-documents';
import { EmailActionsPanel } from '../../../features/nominations/components/EmailActionsPanel';
import { ClientsSection } from '../../../features/nominations/components/ClientsSection';
import { NominationInstructionsAction } from '../../../features/nominations/components/NominationInstructionsAction';
import { useNomination } from '../../../features/nominations/hooks/useNomination';
import { useUpdateNomination } from '../../../features/nominations/hooks/useUpdateNomination';
import { usePedrByNomination } from '../../../features/nominations/api/usePedrByNomination';
import type { NominationCreateInput, NominationParcel } from '@portlog/schemas';

export const Route = createFileRoute('/_protected/nominations/$id')({
  component: NominationDetailPage,
});

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

function ClientTab({ id }: { id: string }) {
  const { data } = useNominationClients(id);
  return <Tabs.Tab value="clients">Clients &amp; Routing{data && ` (${data.length})`}</Tabs.Tab>;
}

function MessagesTab({ id }: { id: string }) {
  const { data } = useNominationMessages(id);
  return <Tabs.Tab value="messages">Messages{data && ` (${data.items.length})`}</Tabs.Tab>;
}

function NominationDetailPage() {
  const { id } = Route.useParams();
  // Reset local sections and form drafts only when navigating to another call.
  // Query refreshes and saves keep the current page mounted and its edits intact.
  return <NominationDetail key={id} id={id} />;
}

function NominationDetail({ id }: { id: string }) {
  const { data: user } = useCurrentUser();
  const canManage = hasManagementAccess(user);
  const { data: nomination, isLoading, isError, error } = useNomination(id);
  const updateNomination = useUpdateNomination(id);
  const { data: pedr } = usePedrByNomination(id);
  const [tab, setTab] = useState<string | null>('details');

  if (isLoading) {
    return (
      <Container py="xl">
        <Loader />
      </Container>
    );
  }

  if (isError || nomination === undefined) {
    return (
      <Container py="xl">
        <Alert color="red" title="Failed to load nomination">
          {error instanceof Error ? error.message : 'An unexpected error occurred.'}
        </Alert>
      </Container>
    );
  }

  const isReadOnly = nomination.status === 'CANCELLED';
  const businessReference = nomination.administrativeSnOt?.trim() || nomination.snOt;

  const defaultValues: Partial<NominationCreateInput> = {
    shipParticularId: nomination.shipParticularId,
    branchId: nomination.branchId ?? undefined,
    chartererId: nomination.chartererId,
    nomReply: nomination.nomReply ?? undefined,
    mobileOnBoard: nomination.mobileOnBoard ?? undefined,
    referenceNo: nomination.referenceNo ?? undefined,
    vesselVoyageNumber: nomination.vesselVoyageNumber ?? '',
    administrativeSnOt: nomination.administrativeSnOt,
    sdwt: nomination.sdwt ?? nomination.shipParticular.dwt ?? undefined,
    grt: nomination.grt ?? nomination.shipParticular.grt ?? undefined,
    loa: nomination.loa ?? nomination.shipParticular.loa ?? undefined,
    contactBlackBerry: nomination.contactBlackBerry ?? undefined,
    blindCopy: nomination.blindCopy ?? undefined,
    emailTo: nomination.emailTo ?? [],
    emailCc: nomination.emailCc ?? [],
    emailBcc: nomination.emailBcc ?? [],
    opPortId: nomination.opPortId ?? undefined,
    pierId: nomination.pierId ?? undefined,
    lastPortId: nomination.lastPortId ?? undefined,
    nextPortId: nomination.nextPortId ?? undefined,
    disPortId: nomination.disPortId ?? undefined,
    dateNominated: nomination.dateNominated,
    layDaysFirst: nomination.layDaysFirst ?? undefined,
    layDaysLast: nomination.layDaysLast ?? undefined,
    etaDate: nomination.etaDate ?? undefined,
    nominatedById: nomination.nominatedById ?? undefined,
    masterContactId: nomination.masterContactId,
    firstMessageGroupId: nomination.firstMessageGroupId,
    secondMessageGroupId: nomination.secondMessageGroupId,
    thirdMessageGroupId: nomination.thirdMessageGroupId,
    alwaysCopyGroupId: nomination.alwaysCopyGroupId,
    master: nomination.master ?? undefined,
    mic: nomination.mic ?? undefined,
    broker: nomination.broker ?? undefined,
    boardingClerk: nomination.boardingClerk ?? undefined,
    inspector: nomination.inspector ?? undefined,
    nominationType: nomination.nominationType,
    kind: nomination.kind,
    subject: nomination.subject ?? undefined,
    parcels: (nomination.parcels ?? []).filter(
      (f): f is NominationParcel =>
        typeof f.quantity === 'number' && typeof f.operation === 'string',
    ),
  };

  const handleUpdate = (vals: NominationCreateInput) => {
    updateNomination.mutate(vals);
  };

  const activeTab =
    (tab === 'clients' && !canManage) || (tab === 'documents' && !nomination.branchId)
      ? 'details'
      : tab;
  const layDays = [nomination.layDaysFirst, nomination.layDaysLast]
    .map((date) => date && dateFormat.format(date))
    .filter(Boolean)
    .join(' – ');
  const particulars = [
    ['SDWT', defaultValues.sdwt],
    ['GRT', defaultValues.grt],
    ['LOA', defaultValues.loa],
  ]
    .flatMap(([name, value]) =>
      typeof value === 'number'
        ? [`${name} ${value.toLocaleString('en-US')}${name === 'LOA' ? ' m' : ''}`]
        : [],
    )
    .join(' · ');

  return (
    <div className={classes.page}>
      <header className={classes.header}>
        <Group justify="space-between" gap="sm">
          <Group gap="sm" className={classes.identity}>
            <Title order={1}>{nomination.shipParticular.name}</Title>
            <span className={classes.reference}>{businessReference}</span>
            <NominationStatusBadge status={nomination.status} />
          </Group>
          {canManage && !isReadOnly && (
            <Group gap="xs" className={classes.controls}>
              <CancelNominationButton
                nominationId={nomination.id}
                currentStatus={nomination.status}
              />
              <Button
                form="nomination-form"
                type="submit"
                loading={updateNomination.isPending}
                leftSection={<span aria-hidden="true">✓</span>}
                onClick={() => setTab('details')}
              >
                Save Changes
              </Button>
            </Group>
          )}
        </Group>
        <div className={classes.summary}>
          <span>
            Op. Port: <strong>{nomination.opPort?.name || '—'}</strong>
          </span>
          <span>
            Lay Days: <strong>{layDays || '—'}</strong>
          </span>
          <span>
            Particulars: <strong>{particulars || '—'}</strong>
          </span>
          <span>
            Master: <strong>{nomination.master || '—'}</strong>
          </span>
        </div>
      </header>

      {pedr && (
        <EmailActionsPanel
          nominationId={nomination.id}
          opPortId={nomination.opPortId}
          pedrId={pedr.id}
          vesselName={nomination.shipParticular.name}
          parcels={nomination.parcels as NominationParcel[]}
        />
      )}

      {updateNomination.isError && (
        <Alert color="red" title="Error saving nomination" mb="md">
          {updateNomination.error instanceof Error
            ? updateNomination.error.message
            : 'An unexpected error occurred.'}
        </Alert>
      )}
      <div className={classes.layout}>
        <Tabs value={activeTab} onChange={setTab} keepMounted className={classes.tabs}>
          <Tabs.List aria-label="Nomination sections" className={classes.tabList}>
            <Tabs.Tab value="details">Nomination Details</Tabs.Tab>
            {canManage && <ClientTab id={id} />}
            {nomination.branchId && <Tabs.Tab value="documents">Branch Documents</Tabs.Tab>}
            <MessagesTab id={id} />
          </Tabs.List>
          <Tabs.Panel value="details" className={classes.details}>
            {!canManage && !isReadOnly && (
              <AgentNominationEditor
                nomination={nomination}
                onSubmit={(values) => updateNomination.mutate(values)}
                isSubmitting={updateNomination.isPending}
              />
            )}
            <Box component={canManage ? 'div' : 'details'}>
              <summary hidden={canManage}>View voyage details</summary>
              <div inert={!canManage || undefined}>
                <NominationForm
                  nominationId={id}
                  mode="edit"
                  defaultValues={defaultValues}
                  onSubmit={handleUpdate}
                  isSubmitting={updateNomination.isPending}
                  isReadOnly={isReadOnly || !canManage}
                  correlative={nomination.correlative}
                  businessReference={nomination.businessReference}
                  masterContactOption={
                    nomination.masterContact
                      ? {
                          value: nomination.masterContact.id,
                          label: nomination.masterContact.name,
                        }
                      : null
                  }
                  routingOptions={{
                    firstMessageGroupId: nomination.firstMessageGroup
                      ? {
                          value: nomination.firstMessageGroup.id,
                          label: nomination.firstMessageGroup.name,
                        }
                      : null,
                    secondMessageGroupId: nomination.secondMessageGroup
                      ? {
                          value: nomination.secondMessageGroup.id,
                          label: nomination.secondMessageGroup.name,
                        }
                      : null,
                    thirdMessageGroupId: nomination.thirdMessageGroup
                      ? {
                          value: nomination.thirdMessageGroup.id,
                          label: nomination.thirdMessageGroup.name,
                        }
                      : null,
                    alwaysCopyGroupId: nomination.alwaysCopyGroup
                      ? {
                          value: nomination.alwaysCopyGroup.id,
                          label: nomination.alwaysCopyGroup.name,
                        }
                      : null,
                  }}
                  chartererOption={
                    nomination.charterer
                      ? { value: nomination.charterer.id, label: nomination.charterer.name }
                      : null
                  }
                  opPortOption={
                    nomination.opPort
                      ? { value: nomination.opPort.id, label: nomination.opPort.name }
                      : null
                  }
                  pierOption={
                    nomination.pier
                      ? { value: nomination.pier.id, label: nomination.pier.name }
                      : null
                  }
                  lastPortOption={
                    nomination.lastPort
                      ? { value: nomination.lastPort.id, label: nomination.lastPort.name }
                      : null
                  }
                  nextPortOption={
                    nomination.nextPort
                      ? { value: nomination.nextPort.id, label: nomination.nextPort.name }
                      : null
                  }
                />
              </div>
            </Box>
          </Tabs.Panel>
          {canManage && (
            <Tabs.Panel value="clients" className={classes.card}>
              <ClientsSection nominationId={id} />
            </Tabs.Panel>
          )}
          {nomination.branchId && (
            <Tabs.Panel value="documents" className={classes.card}>
              <BranchDocumentsPanel nomination={nomination} />
            </Tabs.Panel>
          )}
          <Tabs.Panel value="messages" className={classes.card}>
            <MessagesPanel nominationId={id} />
          </Tabs.Panel>
        </Tabs>
        <aside className={classes.side} aria-label="Nomination history and instructions">
          {canManage && (
            <section className={classes.card}>
              <h2>Status History</h2>
              <p className={classes.code}>Audit trail</p>
              <StatusHistoryTimeline history={nomination.statusHistory} />
            </section>
          )}
          <NominationInstructionsAction
            nominationId={nomination.id}
            reference={nomination.administrativeSnOt ?? nomination.snOt}
            nominationSavePending={updateNomination.isPending}
            client={nomination.client ?? nomination.charterer}
            disabled={isReadOnly}
          />
        </aside>
      </div>
    </div>
  );
}
