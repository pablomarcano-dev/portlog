import { BranchSelector } from './BranchSelector';
import type { ReactNode } from 'react';
import { hasManagementAccess } from '@portlog/schemas';
import {
  AppShell as MantineAppShell,
  Group,
  Text,
  Badge,
  Button,
  Loader,
  Center,
  UnstyledButton,
} from '@mantine/core';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { useCurrentUser, useLogout } from '../lib/auth/queries';

const NAV_LINKS = [
  { label: 'Security', to: '/security' },
  { label: 'Nominations', to: '/nominations' },
  { label: 'Vessels', to: '/vessels' },
  { label: 'Service Requests', to: '/service-requests' },
  { label: 'Master Data', to: '/master-data/flags' },
  { label: 'Changelog', to: '/changelog' },
] as const;

const ADMIN_NAV_LINKS = [{ label: 'Admin', to: '/admin/users' }] as const;

interface AppShellProps {
  children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const navigate = useNavigate();
  const routerState = useRouterState();
  const currentPath = routerState.location.pathname;
  const { data: currentUser, isPending } = useCurrentUser();
  const logout = useLogout();

  async function handleLogout() {
    await logout.mutateAsync();
    await navigate({ to: '/login' });
  }

  if (isPending) {
    return (
      <Center h="100vh">
        <Loader />
      </Center>
    );
  }

  return (
    <MantineAppShell header={{ height: 56 }}>
      <MantineAppShell.Header>
        <Group h="100%" px="md" justify="space-between" wrap="nowrap">
          <Text fw={600} visibleFrom="md">
            Portlog
          </Text>
          <Group
            component="nav"
            aria-label="Main navigation"
            gap="lg"
            wrap="nowrap"
            style={{ flex: 1, minWidth: 0, overflowX: 'auto' }}
          >
            {[
              ...NAV_LINKS.filter(
                (link) =>
                  hasManagementAccess(currentUser) ||
                  !['Master Data', 'Changelog'].includes(link.label),
              ),
              ...(currentUser?.role === 'ADM' ? ADMIN_NAV_LINKS : []),
            ].map((link) => {
              const isActive = currentPath.startsWith(link.to.split('/').slice(0, 2).join('/'));
              return (
                <UnstyledButton
                  key={link.to}
                  onClick={() => void navigate({ to: link.to })}
                  style={{
                    color: isActive ? 'var(--mantine-color-blue-7)' : 'var(--mantine-color-gray-7)',
                    fontWeight: isActive ? 600 : 400,
                    fontSize: 'var(--mantine-font-size-sm)',
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                    borderBottom: isActive
                      ? '2px solid var(--mantine-color-blue-6)'
                      : '2px solid transparent',
                    paddingBottom: 2,
                  }}
                  aria-current={isActive ? 'page' : undefined}
                >
                  {link.label}
                </UnstyledButton>
              );
            })}
          </Group>
          <Group gap="sm" wrap="nowrap">
            {currentUser !== undefined && (
              <>
                <BranchSelector user={currentUser} />
                <Text
                  size="sm"
                  style={{ maxWidth: 200 }}
                  truncate
                  title={
                    currentUser.displayName?.trim() || currentUser.username || currentUser.email
                  }
                >
                  {currentUser.displayName?.trim() || currentUser.username || currentUser.email}
                </Text>
                <Badge variant="light" visibleFrom="sm">
                  {currentUser.role}
                </Badge>
              </>
            )}
            <Button
              variant="subtle"
              size="sm"
              loading={logout.isPending}
              onClick={() => void handleLogout()}
            >
              Logout
            </Button>
          </Group>
        </Group>
      </MantineAppShell.Header>
      <MantineAppShell.Main key={currentUser?.branchId ?? 'national'}>
        {children}
      </MantineAppShell.Main>
    </MantineAppShell>
  );
}
