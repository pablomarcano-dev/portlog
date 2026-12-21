import { useRouterState, useNavigate } from '@tanstack/react-router';
import { Select, Title } from '@mantine/core';

interface TabDef {
  label: string;
  path: string;
}

/**
 * Tab strip for the master-data section.
 * Active tab is derived from the current route pathname so it stays in sync
 * with browser navigation.
 */
const TABS: TabDef[] = [
  { label: 'Ship Particulars', path: '/master-data/ship-particulars' },
  { label: 'Owners', path: '/master-data/owners' },
  { label: 'Flags', path: '/master-data/flags' },
  { label: 'Activities', path: '/master-data/activities' },
  { label: 'Cargoes', path: '/master-data/cargoes' },
  { label: 'Ports', path: '/master-data/ports' },
  { label: 'Crew', path: '/master-data/crew' },
  { label: 'Agents', path: '/master-data/agents' },
  { label: 'Contacts', path: '/master-data/contacts' },
  { label: 'Clients', path: '/master-data/clients' },
  { label: 'Sales Contacts', path: '/master-data/sales-contacts' },
  { label: 'Suppliers', path: '/master-data/suppliers' },
  { label: 'Services', path: '/master-data/services' },
  { label: 'Branches', path: '/master-data/branches' },
  { label: 'Email Groups', path: '/master-data/email-groups' },
];

export function MasterDataTabs() {
  const routerState = useRouterState();
  const navigate = useNavigate();
  const currentPath = routerState.location.pathname;

  return (
    <div className="directory-bar">
      <Title order={3}>Master Data</Title>
      <Select
        searchable
        aria-label="Record category"
        value={currentPath.replace(/\/$/, '')}
        allowDeselect={false}
        data={TABS.map((tab) => ({ value: tab.path, label: tab.label }))}
        onChange={(value) => {
          if (value) void navigate({ to: value as '/' });
        }}
      />
    </div>
  );
}
