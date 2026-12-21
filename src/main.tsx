import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@/context/ThemeContext';
import { AuthProvider } from '@/context/AuthContext';
import { SyncProvider } from '@/context/SyncContext';
import { restoreQueryCache, subscribeQueryPersistence } from '@/lib/offlineSync';
import { App } from './App';
import './index.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60, // 1 minute
      gcTime: 1000 * 60 * 60 * 24 * 7, // Keep cached data in memory up to 7 days
      retry: false, // Fail fast to offline fallback instead of retrying against corporate firewall
      networkMode: 'always', // Allow queryFn to run offline and return IndexedDB cached data
      refetchOnWindowFocus: false, // Calm user experience, prevent disruptive background flashes
    },
    mutations: {
      networkMode: 'always', // Allow mutations to run offline and enqueue into Sync Queue
    },
  },
});

// Persist successful query updates & optimistic offline changes to IndexedDB
subscribeQueryPersistence(queryClient);

// Hydrate cached queries from IndexedDB before rendering so offline boot is instant
restoreQueryCache(queryClient).finally(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <AuthProvider>
            <SyncProvider>
              <App />
            </SyncProvider>
          </AuthProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </React.StrictMode>
  );
});
