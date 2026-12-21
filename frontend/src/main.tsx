import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRouter, RouterProvider } from '@tanstack/react-router';
import { routeTree } from './routeTree.gen';
import { attemptSilentRefresh } from './lib/auth/queries';
import { accessTokenStore } from './lib/auth/accessTokenStore';
import './styles/globals.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Don't refetch every time the user alt-tabs or opens dev tools
      refetchOnWindowFocus: false,
      // 3 retries is the default but make it explicit; Zod parse errors are
      // non-retryable so cap at 1 for faster failure feedback
      retry: (failureCount, error) => {
        // Don't retry Zod / schema parse errors — they won't self-heal
        if (error instanceof Error && error.name === 'ZodError') return false;
        return failureCount < 2;
      },
    },
  },
});

const router = createRouter({ routeTree });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('Root element not found');

// If a valid token is already in localStorage (within the 5-minute window) skip
// the network round-trip. Otherwise attempt a silent refresh from the httpOnly
// refresh-token cookie before first render.
const boot = accessTokenStore.get() !== null ? Promise.resolve() : attemptSilentRefresh();
boot.finally(() => {
  createRoot(rootEl).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <MantineProvider
          theme={{
            defaultRadius: 'md',
            fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif',
            primaryShade: 7,
            colors: {
              blue: [
                '#edf6ff',
                '#dcedff',
                '#b5d7ff',
                '#88bfff',
                '#559ffc',
                '#3386ef',
                '#1d70dc',
                '#165cc1',
                '#144fa4',
                '#153f7c',
              ],
            },
            black: '#12283e',
            headings: { fontWeight: '650' },
          }}
        >
          <Notifications />
          <RouterProvider router={router} />
        </MantineProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
});
