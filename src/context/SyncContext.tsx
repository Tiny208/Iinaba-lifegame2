import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/context/AuthContext';
import {
  isAppOffline,
  subscribeConnectivity,
  subscribeSyncQueue,
  getSyncQueue,
  flushSyncQueue,
  probeSupabaseReachability,
  markSupabaseOffline,
  markSupabaseOnline,
} from '@/lib/offlineSync';

interface SyncContextType {
  isOffline: boolean;
  isSyncing: boolean;
  pendingCount: number;
  lastSyncedAt: Date | null;
  syncNow: () => Promise<void>;
}

const SyncContext = createContext<SyncContextType | undefined>(undefined);

export const SyncProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [isOffline, setIsOffline] = useState<boolean>(isAppOffline());
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [pendingCount, setPendingCount] = useState<number>(0);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const syncingRef = useRef(false);

  // Load initial queue count
  useEffect(() => {
    getSyncQueue().then((q) => setPendingCount(q.length));
    const unsubQueue = subscribeSyncQueue((q) => setPendingCount(q.length));
    const unsubConn = subscribeConnectivity((offline) => setIsOffline(offline));

    return () => {
      unsubQueue();
      unsubConn();
    };
  }, []);

  const syncNow = useCallback(async () => {
    if (!user || syncingRef.current) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      markSupabaseOffline();
      return;
    }

    syncingRef.current = true;
    setIsSyncing(true);

    try {
      const queue = await getSyncQueue();
      if (queue.length > 0) {
        const result = await flushSyncQueue(user.id);
        setPendingCount(result.remaining);
        if (!result.hitNetworkError) {
          setLastSyncedAt(new Date());
          if (result.synced > 0) {
            await queryClient.invalidateQueries();
          }
        }
      } else {
        // No pending ops: check if we're back online when currently offline
        const reachable = await probeSupabaseReachability(user.id);
        if (reachable) {
          setLastSyncedAt(new Date());
          await queryClient.invalidateQueries();
        }
      }
    } finally {
      syncingRef.current = false;
      setIsSyncing(false);
    }
  }, [user, queryClient]);

  // Listen to browser online/offline & tab focus events
  useEffect(() => {
    const handleOnline = () => {
      markSupabaseOnline();
      syncNow();
    };
    const handleOffline = () => {
      markSupabaseOffline();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && user) {
        if (isAppOffline() || pendingCount > 0) {
          syncNow();
        }
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [user, pendingCount, syncNow]);

  // Periodic background retry every 30s when offline or when there are pending changes
  useEffect(() => {
    if (!user) return;
    if (!isOffline && pendingCount === 0) return;

    const timer = setInterval(() => {
      if (typeof navigator !== 'undefined' && navigator.onLine !== false) {
        syncNow();
      }
    }, 30000);

    return () => clearInterval(timer);
  }, [user, isOffline, pendingCount, syncNow]);

  // Sync once on mount if there are queued items from a previous offline session
  useEffect(() => {
    if (user && pendingCount > 0 && typeof navigator !== 'undefined' && navigator.onLine !== false) {
      syncNow();
    }
  }, [user, pendingCount, syncNow]);

  return (
    <SyncContext.Provider
      value={{
        isOffline,
        isSyncing,
        pendingCount,
        lastSyncedAt,
        syncNow,
      }}
    >
      {children}
    </SyncContext.Provider>
  );
};

export const useSync = (): SyncContextType => {
  const context = useContext(SyncContext);
  if (!context) {
    throw new Error('useSync must be used within a SyncProvider');
  }
  return context;
};
