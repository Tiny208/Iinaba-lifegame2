import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { InboxItem, Note, Task, TaskPriority } from '@/types/database';
import { extractUrls } from '@/lib/utils';
import {
  isAppOffline,
  isNetworkError,
  markSupabaseOffline,
  markSupabaseOnline,
  enqueueSyncOperation,
  generateLocalId,
} from '@/lib/offlineSync';

export function useInbox(options?: { showProcessed?: boolean }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const inboxQueryKey = ['inbox', user?.id, options?.showProcessed] as const;
  const countQueryKey = ['inbox_count', user?.id] as const;

  const patchInboxCaches = (updater: (prev: InboxItem[]) => InboxItem[]) => {
    if (!user) return;
    queryClient.setQueriesData<InboxItem[]>({ queryKey: ['inbox', user.id] }, (old) =>
      updater(Array.isArray(old) ? old : [])
    );
    const allItems =
      queryClient.getQueryData<InboxItem[]>(['inbox', user.id, false]) ||
      queryClient.getQueryData<InboxItem[]>(['inbox', user.id, undefined]) ||
      [];
    const unprocessed = allItems.filter((i) => !i.is_processed && !i.is_archived).length;
    queryClient.setQueryData<number>(countQueryKey, unprocessed);
  };

  const inboxQuery = useQuery({
    queryKey: inboxQueryKey,
    queryFn: async (): Promise<InboxItem[]> => {
      if (!user) return [];
      const cached = queryClient.getQueryData<InboxItem[]>(inboxQueryKey);
      if (isAppOffline()) return cached || [];

      try {
        let query = supabase
          .from('inbox_items')
          .select('*')
          .eq('user_id', user.id)
          .eq('is_archived', false)
          .order('created_at', { ascending: false });

        if (!options?.showProcessed) {
          query = query.eq('is_processed', false);
        }

        const { data, error } = await query;
        if (error) {
          if (isNetworkError(error)) {
            markSupabaseOffline();
            return cached || [];
          }
          throw error;
        }
        markSupabaseOnline();
        return (data || []) as InboxItem[];
      } catch (err) {
        if (isNetworkError(err)) {
          markSupabaseOffline();
          return cached || [];
        }
        throw err;
      }
    },
    enabled: !!user,
  });

  const countQuery = useQuery({
    queryKey: countQueryKey,
    queryFn: async (): Promise<number> => {
      if (!user) return 0;
      const cached = queryClient.getQueryData<number>(countQueryKey);
      if (isAppOffline()) return cached ?? 0;

      try {
        const { count, error } = await supabase
          .from('inbox_items')
          .select('*', { count: 'exact', head: true })
          .eq('user_id', user.id)
          .eq('is_processed', false)
          .eq('is_archived', false);

        if (error) {
          if (isNetworkError(error)) {
            markSupabaseOffline();
            return cached ?? 0;
          }
          throw error;
        }
        markSupabaseOnline();
        return count || 0;
      } catch (err) {
        if (isNetworkError(err)) {
          markSupabaseOffline();
          return cached ?? 0;
        }
        throw err;
      }
    },
    enabled: !!user,
  });

  const captureItem = useMutation({
    mutationFn: async ({ content, sourceUrl }: { content: string; sourceUrl?: string }) => {
      if (!user) throw new Error('Not authenticated');
      const id = generateLocalId();
      const nowIso = new Date().toISOString();
      const detectedUrls = extractUrls(content);
      const url = sourceUrl || (detectedUrls.length > 0 ? detectedUrls[0] : null);
      const payload = {
        id,
        user_id: user.id,
        content: content.trim(),
        source_url: url,
      };

      const handleOfflineCapture = async (): Promise<InboxItem> => {
        markSupabaseOffline();
        const localItem: InboxItem = {
          ...payload,
          is_processed: false,
          converted_to_type: null,
          converted_to_id: null,
          is_archived: false,
          created_at: nowIso,
          updated_at: nowIso,
        };
        await enqueueSyncOperation({
          table: 'inbox_items',
          action: 'insert',
          recordId: id,
          payload,
          userId: user.id,
        });
        patchInboxCaches((prev) => [localItem, ...prev.filter((i) => i.id !== id)]);
        return localItem;
      };

      if (isAppOffline()) return handleOfflineCapture();

      try {
        const { data, error } = await supabase
          .from('inbox_items')
          .insert(payload)
          .select()
          .single();

        if (error) {
          if (isNetworkError(error)) return handleOfflineCapture();
          throw error;
        }
        markSupabaseOnline();
        return data as InboxItem;
      } catch (err) {
        if (isNetworkError(err)) return handleOfflineCapture();
        throw err;
      }
    },
    onSuccess: () => {
      if (!isAppOffline()) {
        queryClient.invalidateQueries({ queryKey: ['inbox', user?.id] });
        queryClient.invalidateQueries({ queryKey: ['inbox_count', user?.id] });
      }
    },
  });

  const updateItem = useMutation({
    mutationFn: async ({ id, ...updates }: Partial<InboxItem> & { id: string }) => {
      if (!user) throw new Error('Not authenticated');

      const handleOfflineUpdate = async (): Promise<InboxItem> => {
        markSupabaseOffline();
        await enqueueSyncOperation({
          table: 'inbox_items',
          action: 'update',
          recordId: id,
          payload: updates,
          userId: user.id,
        });
        let updated: InboxItem | undefined;
        patchInboxCaches((prev) =>
          prev.map((item) => {
            if (item.id === id) {
              updated = { ...item, ...updates, updated_at: new Date().toISOString() };
              return updated;
            }
            return item;
          })
        );
        return updated as InboxItem;
      };

      if (isAppOffline()) return handleOfflineUpdate();

      try {
        const { data, error } = await supabase
          .from('inbox_items')
          .update(updates)
          .eq('id', id)
          .eq('user_id', user.id)
          .select()
          .single();

        if (error) {
          if (isNetworkError(error)) return handleOfflineUpdate();
          throw error;
        }
        markSupabaseOnline();
        return data as InboxItem;
      } catch (err) {
        if (isNetworkError(err)) return handleOfflineUpdate();
        throw err;
      }
    },
    onSuccess: () => {
      if (!isAppOffline()) {
        queryClient.invalidateQueries({ queryKey: ['inbox', user?.id] });
        queryClient.invalidateQueries({ queryKey: ['inbox_count', user?.id] });
      }
    },
  });

  const toggleProcessed = useMutation({
    mutationFn: async ({ id, isProcessed }: { id: string; isProcessed: boolean }) => {
      if (!user) throw new Error('Not authenticated');
      const nextVal = !isProcessed;

      const handleOfflineToggle = async (): Promise<InboxItem> => {
        markSupabaseOffline();
        await enqueueSyncOperation({
          table: 'inbox_items',
          action: 'update',
          recordId: id,
          payload: { is_processed: nextVal },
          userId: user.id,
        });
        let updated: InboxItem | undefined;
        patchInboxCaches((prev) =>
          prev.map((item) => {
            if (item.id === id) {
              updated = { ...item, is_processed: nextVal, updated_at: new Date().toISOString() };
              return updated;
            }
            return item;
          })
        );
        return updated as InboxItem;
      };

      if (isAppOffline()) return handleOfflineToggle();

      try {
        const { data, error } = await supabase
          .from('inbox_items')
          .update({ is_processed: nextVal })
          .eq('id', id)
          .eq('user_id', user.id)
          .select()
          .single();

        if (error) {
          if (isNetworkError(error)) return handleOfflineToggle();
          throw error;
        }
        markSupabaseOnline();
        return data as InboxItem;
      } catch (err) {
        if (isNetworkError(err)) return handleOfflineToggle();
        throw err;
      }
    },
    onSuccess: () => {
      if (!isAppOffline()) {
        queryClient.invalidateQueries({ queryKey: ['inbox', user?.id] });
        queryClient.invalidateQueries({ queryKey: ['inbox_count', user?.id] });
      }
    },
  });

  // Convert to Task (Preserves original Inbox item)
  const convertToTask = useMutation({
    mutationFn: async ({
      inboxItem,
      title,
      priority = 'medium',
      dueDate,
      projectId,
      areaId,
    }: {
      inboxItem: InboxItem;
      title: string;
      priority?: TaskPriority;
      dueDate?: string | null;
      projectId?: string | null;
      areaId?: string | null;
    }) => {
      if (!user) throw new Error('Not authenticated');
      const taskId = generateLocalId();
      const nowIso = new Date().toISOString();
      const taskPayload = {
        id: taskId,
        user_id: user.id,
        title: title.trim(),
        description: inboxItem.content,
        priority,
        due_date: dueDate || null,
        project_id: projectId || null,
        area_id: areaId || null,
      };
      const inboxUpdate = {
        is_processed: true,
        converted_to_type: 'task' as const,
        converted_to_id: taskId,
      };

      const handleOfflineConvert = async () => {
        markSupabaseOffline();
        await enqueueSyncOperation({
          table: 'tasks',
          action: 'insert',
          recordId: taskId,
          payload: { ...taskPayload, status: 'todo', is_today_priority: false, is_archived: false },
          userId: user.id,
        });
        await enqueueSyncOperation({
          table: 'inbox_items',
          action: 'update',
          recordId: inboxItem.id,
          payload: inboxUpdate,
          userId: user.id,
        });

        const localTask: Task = {
          ...taskPayload,
          status: 'todo',
          scheduled_date: null,
          is_today_priority: false,
          completed_at: null,
          archived_at: null,
          is_archived: false,
          created_at: nowIso,
          updated_at: nowIso,
        };
        const localInbox: InboxItem = { ...inboxItem, ...inboxUpdate, updated_at: nowIso };
        queryClient.setQueriesData<Task[]>({ queryKey: ['tasks', user.id] }, (old) => [
          localTask,
          ...(Array.isArray(old) ? old : []),
        ]);
        patchInboxCaches((prev) => prev.map((i) => (i.id === inboxItem.id ? localInbox : i)));
        return { task: localTask, inbox: localInbox };
      };

      if (isAppOffline()) return handleOfflineConvert();

      try {
        const { data: taskData, error: taskError } = await supabase
          .from('tasks')
          .insert(taskPayload)
          .select()
          .single();

        if (taskError) {
          if (isNetworkError(taskError)) return handleOfflineConvert();
          throw taskError;
        }

        const { data: updatedInbox, error: inboxError } = await supabase
          .from('inbox_items')
          .update({ ...inboxUpdate, converted_to_id: taskData.id })
          .eq('id', inboxItem.id)
          .eq('user_id', user.id)
          .select()
          .single();

        if (inboxError) {
          if (isNetworkError(inboxError)) return handleOfflineConvert();
          throw inboxError;
        }
        markSupabaseOnline();
        return { task: taskData, inbox: updatedInbox };
      } catch (err) {
        if (isNetworkError(err)) return handleOfflineConvert();
        throw err;
      }
    },
    onSuccess: () => {
      if (!isAppOffline()) {
        queryClient.invalidateQueries({ queryKey: ['inbox', user?.id] });
        queryClient.invalidateQueries({ queryKey: ['inbox_count', user?.id] });
        queryClient.invalidateQueries({ queryKey: ['tasks', user?.id] });
      }
    },
  });

  // Convert to Note (Preserves original Inbox item)
  const convertToNote = useMutation({
    mutationFn: async ({
      inboxItem,
      title,
      noteType = 'knowledge',
      projectId,
      areaId,
    }: {
      inboxItem: InboxItem;
      title: string;
      noteType?: 'knowledge' | 'idea' | 'reference' | 'principle';
      projectId?: string | null;
      areaId?: string | null;
    }) => {
      if (!user) throw new Error('Not authenticated');
      const noteId = generateLocalId();
      const nowIso = new Date().toISOString();
      const notePayload = {
        id: noteId,
        user_id: user.id,
        title: title.trim(),
        content: inboxItem.content + (inboxItem.source_url ? `\n\nSource: ${inboxItem.source_url}` : ''),
        note_type: noteType,
        project_id: projectId || null,
        area_id: areaId || null,
      };
      const inboxUpdate = {
        is_processed: true,
        converted_to_type: 'note' as const,
        converted_to_id: noteId,
      };

      const handleOfflineConvert = async () => {
        markSupabaseOffline();
        await enqueueSyncOperation({
          table: 'notes',
          action: 'insert',
          recordId: noteId,
          payload: { ...notePayload, tags: [], is_archived: false },
          userId: user.id,
        });
        await enqueueSyncOperation({
          table: 'inbox_items',
          action: 'update',
          recordId: inboxItem.id,
          payload: inboxUpdate,
          userId: user.id,
        });

        const localNote: Note = {
          ...notePayload,
          tags: [],
          is_archived: false,
          created_at: nowIso,
          updated_at: nowIso,
        };
        const localInbox: InboxItem = { ...inboxItem, ...inboxUpdate, updated_at: nowIso };
        queryClient.setQueriesData<Note[]>({ queryKey: ['notes', user.id] }, (old) => [
          localNote,
          ...(Array.isArray(old) ? old : []),
        ]);
        patchInboxCaches((prev) => prev.map((i) => (i.id === inboxItem.id ? localInbox : i)));
        return { note: localNote, inbox: localInbox };
      };

      if (isAppOffline()) return handleOfflineConvert();

      try {
        const { data: noteData, error: noteError } = await supabase
          .from('notes')
          .insert(notePayload)
          .select()
          .single();

        if (noteError) {
          if (isNetworkError(noteError)) return handleOfflineConvert();
          throw noteError;
        }

        const { data: updatedInbox, error: inboxError } = await supabase
          .from('inbox_items')
          .update({ ...inboxUpdate, converted_to_id: noteData.id })
          .eq('id', inboxItem.id)
          .eq('user_id', user.id)
          .select()
          .single();

        if (inboxError) {
          if (isNetworkError(inboxError)) return handleOfflineConvert();
          throw inboxError;
        }
        markSupabaseOnline();
        return { note: noteData, inbox: updatedInbox };
      } catch (err) {
        if (isNetworkError(err)) return handleOfflineConvert();
        throw err;
      }
    },
    onSuccess: () => {
      if (!isAppOffline()) {
        queryClient.invalidateQueries({ queryKey: ['inbox', user?.id] });
        queryClient.invalidateQueries({ queryKey: ['inbox_count', user?.id] });
        queryClient.invalidateQueries({ queryKey: ['notes', user?.id] });
      }
    },
  });

  const deleteItem = useMutation({
    mutationFn: async (id: string) => {
      if (!user) throw new Error('Not authenticated');

      const handleOfflineDelete = async (): Promise<string> => {
        markSupabaseOffline();
        await enqueueSyncOperation({
          table: 'inbox_items',
          action: 'delete',
          recordId: id,
          userId: user.id,
        });
        patchInboxCaches((prev) => prev.filter((i) => i.id !== id));
        return id;
      };

      if (isAppOffline()) return handleOfflineDelete();

      try {
        const { error } = await supabase
          .from('inbox_items')
          .delete()
          .eq('id', id)
          .eq('user_id', user.id);

        if (error) {
          if (isNetworkError(error)) return handleOfflineDelete();
          throw error;
        }
        markSupabaseOnline();
        return id;
      } catch (err) {
        if (isNetworkError(err)) return handleOfflineDelete();
        throw err;
      }
    },
    onSuccess: () => {
      if (!isAppOffline()) {
        queryClient.invalidateQueries({ queryKey: ['inbox', user?.id] });
        queryClient.invalidateQueries({ queryKey: ['inbox_count', user?.id] });
      }
    },
  });

  return {
    items: inboxQuery.data || [],
    unprocessedCount: countQuery.data || 0,
    isLoading: inboxQuery.isLoading,
    error: inboxQuery.error,
    captureItem,
    updateItem,
    toggleProcessed,
    convertToTask,
    convertToNote,
    deleteItem,
  };
}
