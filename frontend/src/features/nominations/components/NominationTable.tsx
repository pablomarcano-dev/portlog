import { Icon } from '../../../components/Brand';
import { Table, Text, Skeleton, Stack, Center } from '@mantine/core';
import type { NominationListItem } from '@portlog/schemas';
import { useColumnResize } from '../../../components/table/useColumnResize';
import { ResizableTh } from '../../../components/table/ResizableTh';
import { NominationStatusBadge } from './NominationStatusBadge';

interface NominationTableProps {
  items: NominationListItem[];
  isLoading: boolean;
  onRowClick?: (id: string) => void;
}

const SKELETON_ROWS = 8;

type ColKey = 'sn' | 'voyage' | 'vessel' | 'opPort' | 'date' | 'status' | 'createdAt';

const INITIAL_WIDTHS: Record<ColKey, number> = {
  sn: 110,
  voyage: 100,
  vessel: 214,
  opPort: 120,
  date: 110,
  status: 125,
  createdAt: 110,
};

function formatUtcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function NominationTable({ items, isLoading, onRowClick }: NominationTableProps) {
  const { colWidths, startResize } = useColumnResize<ColKey>(INITIAL_WIDTHS);

  if (isLoading) {
    return (
      <Stack gap="xs">
        {Array.from({ length: SKELETON_ROWS }).map((_, i) => (
          <Skeleton key={i} height={40} radius="sm" />
        ))}
      </Stack>
    );
  }

  if (items.length === 0) {
    return (
      <Center py="xl">
        <Text c="dimmed" size="sm">
          No nominations match this view. Try another status or clear your filters.
        </Text>
      </Center>
    );
  }

  return (
    <Table
      className="nomination-table"
      highlightOnHover
      verticalSpacing="sm"
      withColumnBorders={false}
      style={{ tableLayout: 'fixed' }}
    >
      <Table.Thead>
        <Table.Tr>
          <ResizableTh width={colWidths.vessel} onResize={(e) => startResize('vessel', e)}>
            Vessel
          </ResizableTh>
          <ResizableTh width={colWidths.sn} onResize={(e) => startResize('sn', e)}>
            SN/OT
          </ResizableTh>
          <ResizableTh width={colWidths.voyage} onResize={(e) => startResize('voyage', e)}>
            Voyage
          </ResizableTh>

          <ResizableTh width={colWidths.opPort} onResize={(e) => startResize('opPort', e)}>
            Port
          </ResizableTh>
          <ResizableTh width={colWidths.date} onResize={(e) => startResize('date', e)}>
            Nominated
          </ResizableTh>
          <ResizableTh width={colWidths.status} onResize={(e) => startResize('status', e)}>
            Status
          </ResizableTh>
          <ResizableTh width={colWidths.createdAt} onResize={(e) => startResize('createdAt', e)}>
            Created
          </ResizableTh>
          <Table.Th w={35} />
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {items.map((item) => (
          <Table.Tr
            key={item.id}
            onClick={() => onRowClick?.(item.id)}
            style={{ cursor: onRowClick ? 'pointer' : undefined }}
            data-cy="nomination-row"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onRowClick?.(item.id);
            }}
          >
            <Table.Td style={{ width: colWidths.vessel }}>
              <div className="vessel-name">
                <Icon name="vessels" size={19} />
                <div>
                  <Text size="sm" fw={600}>
                    {item.shipParticular.name}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {item.shipParticular.callSign}
                  </Text>
                </div>
              </div>
            </Table.Td>
            <Table.Td style={{ width: colWidths.sn }}>
              <Text size="sm" ff="monospace">
                {item.snOt}
              </Text>
            </Table.Td>
            <Table.Td style={{ width: colWidths.voyage }}>
              <Text size="sm" fw={500}>
                {item.voyageNumber}
              </Text>
            </Table.Td>

            <Table.Td style={{ width: colWidths.opPort }}>
              <Text size="sm">
                {item.opPort ? (item.opPort.abbreviation ?? item.opPort.name) : '—'}
              </Text>
            </Table.Td>
            <Table.Td style={{ width: colWidths.date }}>
              <Text size="sm">{formatUtcDate(item.dateNominated)}</Text>
            </Table.Td>
            <Table.Td style={{ width: colWidths.status }}>
              <NominationStatusBadge status={item.status} />
            </Table.Td>
            <Table.Td style={{ width: colWidths.createdAt }}>
              <Text size="sm">{formatUtcDate(item.createdAt)}</Text>
            </Table.Td>
            <Table.Td>
              <Icon name="right" size={15} />
            </Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}
