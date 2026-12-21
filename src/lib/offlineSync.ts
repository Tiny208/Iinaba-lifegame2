import { get, set } from 'idb-keyval';
import type { QueryClient } from '@tanstack/react-query';
import type { User } from '@supabase/supabase-js';
import type { Profile } from '@/types/database';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';

// ============================================================================
// Storage Keys
// ============================================================================
const QUERY_CACHE_KEY = 'inaba_query_cache_v1';
const SYNC_QUEUE_KEY = 'inaba_sync_queue_v1';
const CACHED_AUTH_KEY = 'inaba_cached_auth_v1';

// ============================================================================
// Types
// ============================================================================
export type SyncTable =
  | 'tasks'
  | 'calendar_events'
  | 'notes'
  | 'projects'
  | 'areas'
  | 'inbox_items'
  | 'reflections';

export interface OfflineOperation {
  opId: string;
  table: SyncTable;
  action: 'insert' | 'update' | 'delete';
  recordId: string;
  payload?: Record<string, any>;
  userId: string;
  createdAt: string;
}

interface PersistedQueryEntry {
  queryKey: readonly unknown[];
  data: unknown;
  dataUpdatedAt: number;
}

export interface CachedAuthState {
  user: User;
  profile: Profile | null;
  savedAt: number;
}

// ============================================================================
// Network & Connectivity State (Handles both offline & corporate firewall blocks)
// ============================================================================
let supabaseUnreachable = typeof navigator !== 'undefined' ? !navigator.onLine : false;
const connectivityListeners = new Set<(offline: boolean) => void>();
const queueListeners = new Set<(queue: OfflineOperation[]) => void>();

export function isAppOffline(): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  return supabaseUnreachable;
}

export function markSupabaseOffline(): void {
  if (!supabaseUnreachable) {
    supabaseUnreachable = true;
    connectivityListeners.forEach((cb) => cb(true));
  }
}

export function markSupabaseOnline(): void {
  if (supabaseUnreachable) {
    supabaseUnreachable = false;
    connectivityListeners.forEach((cb) => cb(false));
  }
}

export function subscribeConnectivity(cb: (offline: boolean) => void): () => void {
  connectivityListeners.add(cb);
  return () => connectivityListeners.delete(cb);
}

export function subscribeSyncQueue(cb: (queue: OfflineOperation[]) => void): () => void {
  queueListeners.add(cb);
  return () => queueListeners.delete(cb);
}

export function isNetworkError(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (!error) return false;

  const errObj = error as { name?: string; message?: string; status?: number; code?: string };
  const name = (errObj.name || '').toLowerCase();
  const msg = (errObj.message || String(error)).toLowerCase();

  if (name === 'aborterror' || name === 'typeerror') {
    if (
      msg.includes('fetch') ||
      msg.includes('network') ||
      msg.includes('abort') ||
      msg.includes('load failed') ||
      msg.includes('offline')
    ) {
      return true;
    }
  }

  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('the internet connection appears to be offline') ||
    msg.includes('err_internet_disconnected') ||
    msg.includes('err_name_not_resolved') ||
    msg.includes('err_connection_refused') ||
    msg.includes('err_connection_timed_out') ||
    msg.includes('err_tunnel_connection_failed') ||
    msg.includes('aborterror') ||
    msg.includes('signal is aborted') ||
    msg.includes('timed out') ||
    errObj.status === 0
  );
}

export function generateLocalId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // Fallback RFC4122 v4 UUID
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// ============================================================================
// Offline Auth Cache (localStorage for synchronous startup)
// ============================================================================
export function saveCachedAuth(user: User, profile: Profile | null): void {
  try {
    const payload: CachedAuthState = {
      user,
      profile,
      savedAt: Date.now(),
    };
    localStorage.setItem(CACHED_AUTH_KEY, JSON.stringify(payload));
  } catch (err) {
    console.warn('Failed to save cached auth:', err);
  }
}

export function loadCachedAuth(): CachedAuthState | null {
  try {
    const raw = localStorage.getItem(CACHED_AUTH_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedAuthState;
    if (parsed && parsed.user && parsed.user.id) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function clearCachedAuth(): void {
  try {
    localStorage.removeItem(CACHED_AUTH_KEY);
  } catch {
    // ignore
  }
}

// ============================================================================
// React Query IndexedDB Cache Persistence
// ============================================================================
const PERSISTABLE_QUERY_ROOTS = new Set([
  'tasks',
  'tasks_calendar',
  'calendar_events',
  'notes',
  'note',
  'projects',
  'areas',
  'inbox',
  'inbox_count',
  'reflections',
]);

export async function restoreQueryCache(queryClient: QueryClient): Promise<void> {
  try {
    const entries = (await get<PersistedQueryEntry[]>(QUERY_CACHE_KEY)) || [];
    for (const entry of entries) {
      if (entry && Array.isArray(entry.queryKey) && entry.data !== undefined) {
        queryClient.setQueryData(entry.queryKey, entry.data, {
          updatedAt: entry.dataUpdatedAt || Date.now(),
        });
      }
    }
  } catch (err) {
    console.warn('Failed to restore IndexedDB query cache:', err);
  }
}

export function subscribeQueryPersistence(queryClient: QueryClient): () => void {
  let saveTimer: ReturnType<typeof setTimeout> | null = null;

  const persistNow = () => {
    const queries = queryClient.getQueryCache().getAll();
    const entries: PersistedQueryEntry[] = [];

    for (const q of queries) {
      const root = q.queryKey[0];
      if (typeof root === 'string' && PERSISTABLE_QUERY_ROOTS.has(root)) {
        if (q.state.data !== undefined) {
          entries.push({
            queryKey: q.queryKey,
            data: q.state.data,
            dataUpdatedAt: q.state.dataUpdatedAt || Date.now(),
          });
        }
      }
    }

    set(QUERY_CACHE_KEY, entries).catch((err) => {
      console.warn('Failed to persist query cache to IndexedDB:', err);
    });
  };

  const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
    if (event.type === 'updated' && event.action.type === 'success') {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(persistNow, 300);
    } else if (event.type === 'updated' && event.action.type === 'setState') {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(persistNow, 300);
    }
  });

  return () => {
    if (saveTimer) clearTimeout(saveTimer);
    unsubscribe();
  };
}

// ============================================================================
// Offline Sync Queue (IndexedDB FIFO)
// ============================================================================
export async function getSyncQueue(): Promise<OfflineOperation[]> {
  try {
    const queue = await get<OfflineOperation[]>(SYNC_QUEUE_KEY);
    return Array.isArray(queue) ? queue : [];
  } catch {
    return [];
  }
}

async function saveSyncQueue(queue: OfflineOperation[]): Promise<void> {
  await set(SYNC_QUEUE_KEY, queue);
  queueListeners.forEach((cb) => cb(queue));
}

export async function enqueueSyncOperation(
  op: Omit<OfflineOperation, 'opId' | 'createdAt'>
): Promise<OfflineOperation[]> {
  const queue = await getSyncQueue();
  const nextOp: OfflineOperation = {
    ...op,
    opId: generateLocalId(),
    createdAt: new Date().toISOString(),
  };

  // Compact consecutive updates to the same record if no delete intervened
  if (nextOp.action === 'update' && queue.length > 0) {
    const last = queue[queue.length - 1];
    if (last.table === nextOp.table && last.recordId === nextOp.recordId) {
      if (last.action === 'insert' || last.action === 'update') {
        last.payload = { ...last.payload, ...nextOp.payload };
        await saveSyncQueue(queue);
        return queue;
      }
    }
  }

  // If deleting a record that was only inserted offline and never synced yet, drop both
  if (nextOp.action === 'delete') {
    const insertIdx = queue.findIndex(
      (item) => item.table === nextOp.table && item.recordId === nextOp.recordId && item.action === 'insert'
    );
    if (insertIdx !== -1) {
      const filtered = queue.filter(
        (item) => !(item.table === nextOp.table && item.recordId === nextOp.recordId)
      );
      await saveSyncQueue(filtered);
      return filtered;
    }
  }

  const nextQueue = [...queue, nextOp];
  await saveSyncQueue(nextQueue);
  return nextQueue;
}

export async function clearSyncQueue(): Promise<void> {
  await saveSyncQueue([]);
}

/**
 * Ping Supabase with a lightweight query to test real reachability
 * (works even when corporate firewall blocks supabase.co while Wi-Fi is online).
 */
export async function probeSupabaseReachability(userId: string): Promise<boolean> {
  if (!isSupabaseConfigured()) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    markSupabaseOffline();
    return false;
  }

  try {
    const { error } = await supabase
      .from('profiles')
      .select('id', { head: true, count: 'exact' })
      .eq('id', userId)
      .limit(1);

    if (error && isNetworkError(error)) {
      markSupabaseOffline();
      return false;
    }

    markSupabaseOnline();
    return true;
  } catch (err) {
    if (isNetworkError(err)) {
      markSupabaseOffline();
      return false;
    }
    return false;
  }
}

async function executeSyncOperation(op: OfflineOperation): Promise<void> {
  if (op.action === 'insert') {
    const payload: Record<string, any> = { ...op.payload, id: op.recordId, user_id: op.userId };
    let { error } = await supabase
      .from(op.table)
      .upsert(payload, { onConflict: 'id' });

    if (
      error &&
      (error.message?.includes('recurrence_start_date') ||
        error.message?.includes('recurrence_end_date'))
    ) {
      delete payload.recurrence_start_date;
      delete payload.recurrence_end_date;
      const retry = await supabase.from(op.table).upsert(payload, { onConflict: 'id' });
      error = retry.error;
    }

    if (error) throw error;
    return;
  }

  if (op.action === 'update') {
    const payload = { ...op.payload };
    delete payload.id;
    delete payload.user_id;
    delete payload.project;
    delete payload.area;

    let { error } = await supabase
      .from(op.table)
      .update(payload)
      .eq('id', op.recordId)
      .eq('user_id', op.userId);

    if (
      error &&
      (error.message?.includes('recurrence_start_date') ||
        error.message?.includes('recurrence_end_date'))
    ) {
      delete payload.recurrence_start_date;
      delete payload.recurrence_end_date;
      const retry = await supabase
        .from(op.table)
        .update(payload)
        .eq('id', op.recordId)
        .eq('user_id', op.userId);
      error = retry.error;
    }

    if (error) throw error;
    return;
  }

  if (op.action === 'delete') {
    const { error } = await supabase
      .from(op.table)
      .delete()
      .eq('id', op.recordId)
      .eq('user_id', op.userId);

    if (error) throw error;
  }
}

let isFlushing = false;

export async function flushSyncQueue(userId: string): Promise<{
  synced: number;
  remaining: number;
  hitNetworkError: boolean;
}> {
  if (isFlushing || !isSupabaseConfigured()) {
    const q = await getSyncQueue();
    return { synced: 0, remaining: q.length, hitNetworkError: false };
  }

  isFlushing = true;
  let synced = 0;
  let hitNetworkError = false;

  try {
    let queue = await getSyncQueue();
    const userOps = queue.filter((op) => op.userId === userId);
    if (userOps.length === 0) {
      return { synced: 0, remaining: queue.length, hitNetworkError: false };
    }

    // Attempt to refresh auth session silently if expired while offline
    try {
      await supabase.auth.getSession();
    } catch {
      // ignore; executeSyncOperation will detect network errors
    }

    for (const op of userOps) {
      try {
        await executeSyncOperation(op);
        queue = queue.filter((item) => item.opId !== op.opId);
        await saveSyncQueue(queue);
        synced += 1;
      } catch (err) {
        if (isNetworkError(err)) {
          markSupabaseOffline();
          hitNetworkError = true;
          break;
        }
        // Non-network DB error (e.g., item already deleted on server): drop to avoid blocking queue
        console.warn(`Dropping failed sync op (${op.table}:${op.action}:${op.recordId}):`, err);
        queue = queue.filter((item) => item.opId !== op.opId);
        await saveSyncQueue(queue);
      }
    }

    if (!hitNetworkError) {
      markSupabaseOnline();
    }

    return { synced, remaining: queue.length, hitNetworkError };
  } finally {
    isFlushing = false;
  }
}
