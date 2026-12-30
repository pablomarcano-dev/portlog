import { useRouterState, useNavigate } from '@tanstack/react-router';
import { Button, Group, Select, Title } from '@mantine/core';
import { Icon } from '../Brand';
import styles from './Directory.module.css';

interface TabDef {
  label: string;
  path: string;
  singular: string;
}

/**
 * Category selector and top-level actions for the master-data section.
 * Active tab is derived from the current route pathname so it stays in sync
 * with browser navigation.
 */
const TABS: TabDef[] = [
  { label: 'Ship Particulars', singular: 'Vessel', path: '/master-data/ship-particulars' },
  { label: 'Owners', singular: 'Owner', path: '/master-data/owners' },
  { label: 'Flags', singular: 'Flag', path: '/master-data/flags' },
  { label: 'Activities', singular: 'Activity', path: '/master-data/activities' },
  { label: 'Cargoes', singular: 'Cargo', path: '/master-data/cargoes' },
  { label: 'Ports', singular: 'Port', path: '/master-data/ports' },
  { label: 'Crew', singular: 'Crew Member', path: '/master-data/crew' },
  { label: 'Agents', singular: 'Agent', path: '/master-data/agents' },
  { label: 'Contacts', singular: 'Contact', path: '/master-data/contacts' },
  { label: 'Clients', singular: 'Client', path: '/master-data/clients' },
  { label: 'Sales Contacts', singular: 'Sales Contact', path: '/master-data/sales-contacts' },
  { label: 'Suppliers', singular: 'Supplier', path: '/master-data/suppliers' },
  { label: 'Services', singular: 'Service', path: '/master-data/services' },
  { label: 'Branches', singular: 'Branch', path: '/master-data/branches' },
  { label: 'Email Groups', singular: 'Email Group', path: '/master-data/email-groups' },
];

export function MasterDataTabs({
  onNew,
  onPrint = () => window.print(),
  canPrint,
  isSubmitting,
}: {
  onNew: () => void;
  onPrint?: () => void;
  canPrint: boolean;
  isSubmitting: boolean;
}) {
  const routerState = useRouterState();
  const navigate = useNavigate();
  const currentPath = routerState.location.pathname.replace(/\/$/, '');

  const current = TABS.find((tab) => tab.path === currentPath);
  return (
    <div className={styles.categoryBar}>
      <Title order={2}>Master Data</Title>
      <Select
        searchable
        disabled={isSubmitting}
        aria-label="Record category"
        value={currentPath}
        allowDeselect={false}
        data={TABS.map((tab) => ({ value: tab.path, label: tab.label }))}
        onChange={(value) => {
          if (value) void navigate({ to: value as '/' });
        }}
        size="sm"
      />
      <Group gap={8} className={styles.actions}>
        <Button
          type="button"
          size="xs"
          variant="default"
          onClick={onPrint}
          disabled={!canPrint || isSubmitting}
          title="Print"
        >
          Print
        </Button>
        <Button
          type="button"
          size="xs"
          leftSection={<Icon name="plus" size={16} />}
          onClick={onNew}
          disabled={isSubmitting}
          title="New record"
        >
          New {current?.singular ?? 'Record'}
        </Button>
      </Group>
    </div>
  );
}
