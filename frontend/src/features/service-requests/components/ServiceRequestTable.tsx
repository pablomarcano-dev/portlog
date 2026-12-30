import { Badge, Loader, Stack, Table, Text } from '@mantine/core';
import {
  SERVICE_LOCATION_LABELS,
  SERVICE_REQUEST_STATUS_LABELS,
  SERVICE_REQUEST_TYPE_LABELS,
  type ServiceRequestListItem,
  type ServiceRequestStatus,
} from '@portlog/schemas';
import { formatDateTime } from '../../../lib/format/datetime';
import styles from './ServiceRequestTable.module.css';

const STATUS_COLORS: Record<ServiceRequestStatus, string> = {
  DRAFT: 'gray',
  SENT: 'blue',
  COMPLETED: 'green',
  CANCELLED: 'red',
};

interface Props {
  items: ServiceRequestListItem[];
  isLoading: boolean;
  onRowClick: (id: string) => void;
}

export function ServiceRequestTable({ items, isLoading, onRowClick }: Props) {
  if (isLoading) {
    return (
      <Stack align="center" py="xl">
        <Loader size="sm" />
      </Stack>
    );
  }

  if (items.length === 0) {
    return (
      <Text size="sm" c="dimmed" p="xl" ta="center">
        No service requests match the current filter.
      </Text>
    );
  }

  return (
    <div className={styles.scroller} role="region" aria-label="Service requests" tabIndex={0}>
      <Table className={styles.table} verticalSpacing="sm" highlightOnHover>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Control No.</Table.Th>
            <Table.Th>Type</Table.Th>
            <Table.Th>Vessel</Table.Th>
            <Table.Th>Service</Table.Th>
            <Table.Th>Provider</Table.Th>
            <Table.Th>Location</Table.Th>
            <Table.Th>Scheduled</Table.Th>
            <Table.Th>Voucher</Table.Th>
            <Table.Th ta="right">Cost</Table.Th>
            <Table.Th>Status</Table.Th>
            <Table.Th>Requested by</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {items.map((item) => (
            <Table.Tr
              key={item.id}
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onRowClick(item.id);
              }}
              onClick={() => onRowClick(item.id)}
              style={{ cursor: 'pointer' }}
            >
              <Table.Td className={styles.control}>{item.controlNumber}</Table.Td>
              <Table.Td data-label="Type">{SERVICE_REQUEST_TYPE_LABELS[item.type].en}</Table.Td>
              <Table.Td data-label="Vessel" fw={700}>
                {item.vesselName ?? 'Administration'}
              </Table.Td>
              <Table.Td data-label="Service" className={styles.service}>
                {item.serviceLabel}
              </Table.Td>
              <Table.Td data-label="Provider" className={styles.provider}>
                {item.supplierName ?? '—'}
              </Table.Td>
              <Table.Td data-label="Location">
                {item.location ? SERVICE_LOCATION_LABELS[item.location].en : '—'}
              </Table.Td>
              <Table.Td data-label="Scheduled" className={styles.scheduled}>
                {formatDateTime(item.scheduledAt)}
              </Table.Td>
              <Table.Td data-label="Voucher">{item.physicalVoucherNo ?? '—'}</Table.Td>
              <Table.Td data-label="Cost" className={styles.cost}>
                {item.actualCost == null ? '—' : `${item.actualCost.toFixed(2)} ${item.currency}`}
              </Table.Td>
              <Table.Td className={styles.status}>
                <Badge
                  className="status-label"
                  color={STATUS_COLORS[item.status]}
                  variant="light"
                  maw="none"
                  fw={700}
                >
                  {SERVICE_REQUEST_STATUS_LABELS[item.status].en}
                </Badge>
              </Table.Td>
              <Table.Td data-label="Requested by">{item.requestedBy}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </div>
  );
}
