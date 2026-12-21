import type { ReactNode } from 'react';
import { hasManagementAccess } from '@portlog/schemas';
import { AppShell as Shell, Menu, Center, Loader, UnstyledButton } from '@mantine/core';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { useCurrentUser, useLogout } from '../lib/auth/queries';
import { BranchSelector } from './BranchSelector';
import { Brand, Icon } from './Brand';

const sections = [
  ['Nominations', '/nominations', 'nominations'],
  ['Vessels', '/vessels', 'vessels'],
  ['Service Requests', '/service-requests', 'requests'],
  ['Master Data', '/master-data/flags', 'data'],
] as const;

export function AppShell({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const { data: user, isPending } = useCurrentUser();
  const logout = useLogout();
  const manager = hasManagementAccess(user);
  const name = user?.displayName?.trim() || user?.username || user?.email;
  const links = sections.filter(([, , icon]) => icon !== 'data' || manager);
  if (isPending)
    return (
      <Center h="100vh">
        <Loader />
      </Center>
    );
  return (
    <Shell header={{ height: 64 }}>
      <Shell.Header className="topbar">
        <Menu position="bottom-start">
          <Menu.Target>
            <UnstyledButton className="mobile-menu" aria-label="Main navigation">
              <Icon name="menu" size={22} />
            </UnstyledButton>
          </Menu.Target>
          <Menu.Dropdown>
            {links.map(([label, to, icon]) => (
              <Menu.Item
                key={to}
                leftSection={<Icon name={icon} />}
                onClick={() => void navigate({ to })}
              >
                {label}
              </Menu.Item>
            ))}
          </Menu.Dropdown>
        </Menu>
        <Brand />
        <nav aria-label="Main navigation">
          {links.map(([label, to, icon]) => (
            <UnstyledButton
              key={to}
              aria-current={path.split('/')[1] === to.split('/')[1] ? 'page' : undefined}
              onClick={() => void navigate({ to })}
            >
              <Icon name={icon} />
              {label}
            </UnstyledButton>
          ))}
        </nav>
        <div className="branch">{user && <BranchSelector user={user} />}</div>
        <Menu position="bottom-end" width={220}>
          <Menu.Target>
            <UnstyledButton aria-label="Account menu" className="account">
              <span>{name?.slice(0, 2).toUpperCase()}</span>
              <div className="identity">
                {name}
                <small>{user?.role}</small>
              </div>
              <Icon name="down" size={15} />
            </UnstyledButton>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Label style={{ overflowWrap: 'anywhere' }}>
              {name} · {user?.role}
            </Menu.Label>
            <Menu.Item onClick={() => void navigate({ to: '/security' })}>
              Account security
            </Menu.Item>
            {user?.role === 'ADM' && (
              <Menu.Item onClick={() => void navigate({ to: '/admin/users' })}>
                Admin · Users
              </Menu.Item>
            )}
            {manager && (
              <Menu.Item onClick={() => void navigate({ to: '/changelog' })}>Changelog</Menu.Item>
            )}
            <Menu.Divider />
            <Menu.Item
              color="red"
              disabled={logout.isPending}
              onClick={() => void logout.mutateAsync().then(() => navigate({ to: '/login' }))}
            >
              Logout
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </Shell.Header>
      <Shell.Main key={user?.branchId ?? 'national'}>{children}</Shell.Main>
    </Shell>
  );
}
