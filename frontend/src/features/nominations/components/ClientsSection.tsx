import { useRef, useState } from 'react';
import { Box, Button, Group, Loader, Select, Table, Text, TextInput, Title } from '@mantine/core';
import type { NominationClient, NominationClientUpdate } from '@portlog/schemas';
import { useColumnResize } from '../../../components/table/useColumnResize';
import { ResizableTh } from '../../../components/table/ResizableTh';
import {
  useNominationClients,
  useAddClient,
  useUpdateClient,
  useRemoveClient,
} from '../hooks/useNominationClients';
import { ClientNamePicker } from '../../../components/master-data/ClientNamePicker';

type ClientColKey = 'type' | 'name' | 'voyageRef' | 'refNo' | 'messageOrder' | 'actions';

interface ClientRowProps {
  client: NominationClient;
  nominationId: string;
  isUpdating: boolean;
  isRemoving: boolean;
  colWidths: Record<ClientColKey, number>;
  onUpdate: (clientId: string, patch: NominationClientUpdate) => void;
  onRemove: (clientId: string) => void;
}

function ClientRow({
  client,
  isUpdating,
  isRemoving,
  colWidths,
  onUpdate,
  onRemove,
}: ClientRowProps) {
  const rowId = client.id ?? '';
  const isBusy = isUpdating || isRemoving;
  // Type and Name are controlled locally so the Name suggestions can react to
  // the Type as it is edited; both still persist on blur.
  const [type, setType] = useState(client.type);
  const [name, setName] = useState(client.name);
  // Held alongside the name so both persist together. Refs are deliberate:
  // choosing an autocomplete option can fire blur before React renders state.
  // `name` remains editable, while a selected suggestion also retains its
  // durable master-data association.
  const directoryIds = useRef<{ clientId: string | null; ownerId: string | null }>({
    clientId: client.clientId ?? null,
    ownerId: client.ownerId ?? null,
  });
  const selectionSaved = useRef(false);

  return (
    <Table.Tr>
      <Table.Td style={{ width: colWidths.type }}>
        <TextInput
          size="xs"
          value={type}
          disabled={isBusy}
          onChange={(e) => setType(e.currentTarget.value)}
          onBlur={() => {
            const val = type.trim();
            if (val === client.type) return;
            onUpdate(rowId, { type: val });
          }}
        />
      </Table.Td>
      <Table.Td style={{ width: colWidths.name }}>
        <ClientNamePicker
          size="xs"
          value={name}
          onChange={(val, entityId, directory) => {
            setName(val);
            directoryIds.current = {
              clientId: directory === 'client' ? (entityId ?? null) : null,
              ownerId: directory === 'owner' ? (entityId ?? null) : null,
            };
            selectionSaved.current = Boolean(entityId);
            if (entityId) onUpdate(rowId, { name: val.trim(), ...directoryIds.current });
          }}
          disabled={isBusy}
          onBlur={() => {
            if (selectionSaved.current) {
              selectionSaved.current = false;
              return;
            }
            const val = name.trim();
            if (
              val === client.name &&
              directoryIds.current.clientId === (client.clientId ?? null) &&
              directoryIds.current.ownerId === (client.ownerId ?? null)
            )
              return;
            onUpdate(rowId, { name: val, ...directoryIds.current });
          }}
        />
      </Table.Td>
      <Table.Td style={{ width: colWidths.voyageRef }}>
        <TextInput
          size="xs"
          defaultValue={client.voyageRef ?? ''}
          disabled={isBusy}
          onBlur={(e) => {
            const val = e.currentTarget.value.trim();
            if (val !== (client.voyageRef ?? '')) {
              onUpdate(rowId, { voyageRef: val });
            }
          }}
        />
      </Table.Td>
      <Table.Td style={{ width: colWidths.refNo }}>
        <TextInput
          size="xs"
          defaultValue={client.referenceNo ?? ''}
          disabled={isBusy}
          onBlur={(e) => {
            const val = e.currentTarget.value.trim();
            if (val !== (client.referenceNo ?? '')) {
              onUpdate(rowId, { referenceNo: val });
            }
          }}
        />
      </Table.Td>
      <Table.Td style={{ width: colWidths.messageOrder }}>
        <Select
          aria-label={`Message order for ${client.name || 'client'}`}
          size="xs"
          data={[
            { value: '1', label: '1st message' },
            { value: '2', label: '2nd message' },
            { value: '3', label: '3rd message' },
          ]}
          value={client.messageOrder == null ? null : String(client.messageOrder)}
          placeholder="Not assigned"
          clearable
          disabled={isBusy}
          onChange={(value) =>
            onUpdate(rowId, { messageOrder: value == null ? null : Number(value) })
          }
        />
      </Table.Td>
      <Table.Td style={{ width: colWidths.actions }}>
        <Button
          size="compact-xs"
          color="red"
          variant="subtle"
          loading={isRemoving}
          disabled={isBusy}
          onClick={() => onRemove(rowId)}
          aria-label="Remove client row"
        >
          x
        </Button>
      </Table.Td>
    </Table.Tr>
  );
}

interface ClientsSectionProps {
  nominationId: string;
}

export function ClientsSection({ nominationId }: ClientsSectionProps) {
  const { data: clients, isLoading } = useNominationClients(nominationId);
  const addClient = useAddClient(nominationId);
  const updateClient = useUpdateClient(nominationId);
  const removeClient = useRemoveClient(nominationId);

  const removingId = useRef<string | null>(null);
  const updatingId = useRef<string | null>(null);
  const [, setTick] = useState(0);

  const INITIAL_WIDTHS: Record<ClientColKey, number> = {
    type: 100,
    name: 180,
    voyageRef: 130,
    refNo: 120,
    messageOrder: 145,
    actions: 60,
  };
  const { colWidths, startResize } = useColumnResize<ClientColKey>(INITIAL_WIDTHS);

  function handleUpdate(clientId: string, patch: NominationClientUpdate) {
    updatingId.current = clientId;
    setTick((t) => t + 1);
    updateClient.mutate(
      { clientId, data: patch },
      {
        onSettled: () => {
          updatingId.current = null;
          setTick((t) => t + 1);
        },
      },
    );
  }

  function handleRemove(clientId: string) {
    removingId.current = clientId;
    setTick((t) => t + 1);
    removeClient.mutate(clientId, {
      onSettled: () => {
        removingId.current = null;
        setTick((t) => t + 1);
      },
    });
  }

  function handleAddRow() {
    addClient.mutate({ type: '', name: '', sortOrder: clients?.length ?? 0 });
  }

  return (
    <Box>
      <Group justify="space-between" mb="xs">
        <Group gap="xs">
          <Title order={5}>Client List &amp; Message Routing</Title>
          {isLoading && <Loader size="xs" />}
        </Group>
        <Button
          variant="light"
          size="xs"
          loading={addClient.isPending}
          disabled={isLoading}
          onClick={handleAddRow}
        >
          + Add row
        </Button>
      </Group>

      <Text size="xs" c="dimmed" mb="xs">
        Assign clients to 1st, 2nd or 3rd message for this nomination’s instructions. Each
        assignment uses that client’s matching email group. Leave all unassigned to use the
        instruction client’s standing groups.
      </Text>

      {!isLoading && (clients == null || clients.length === 0) && (
        <Text size="sm" c="dimmed" mb="xs">
          No clients added yet.
        </Text>
      )}

      {clients != null && clients.length > 0 && (
        <Box style={{ overflowX: 'auto' }}>
          <Table striped withTableBorder withColumnBorders mb="xs" style={{ tableLayout: 'fixed' }}>
            <Table.Thead>
              <Table.Tr>
                <ResizableTh width={colWidths.type} onResize={(e) => startResize('type', e)}>
                  Type
                </ResizableTh>
                <ResizableTh width={colWidths.name} onResize={(e) => startResize('name', e)}>
                  Name
                </ResizableTh>
                <ResizableTh
                  width={colWidths.voyageRef}
                  onResize={(e) => startResize('voyageRef', e)}
                >
                  Voy.
                </ResizableTh>
                <ResizableTh width={colWidths.refNo} onResize={(e) => startResize('refNo', e)}>
                  Ref. No.
                </ResizableTh>
                <ResizableTh
                  width={colWidths.messageOrder}
                  onResize={(e) => startResize('messageOrder', e)}
                >
                  Message
                </ResizableTh>
                <ResizableTh
                  width={colWidths.actions}
                  onResize={(e) => startResize('actions', e)}
                />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {clients.map((client) => {
                const clientId = client.id ?? '';
                return (
                  <ClientRow
                    key={clientId}
                    client={client}
                    nominationId={nominationId}
                    isUpdating={updatingId.current === clientId}
                    isRemoving={removingId.current === clientId}
                    colWidths={colWidths}
                    onUpdate={handleUpdate}
                    onRemove={handleRemove}
                  />
                );
              })}
            </Table.Tbody>
          </Table>
        </Box>
      )}
    </Box>
  );
}
