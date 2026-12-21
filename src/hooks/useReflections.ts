import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { Reflection, ReflectionType } from '@/types/database';
import {
  isAppOffline,
  isNetworkError,
  markSupabaseOffline,
  markSupabaseOnline,
  enqueueSyncOperation,
  generateLocalId,
} from '@/lib/offlineSync';

export function useReflections(type?: ReflectionType, entryDate?: string) {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const reflectionsQueryKey = ['reflections', user?.id, type, entryDate] as const;

  const patchReflectionCaches = (updater: (prev: Reflection[]) => Reflection[]) => {
    if (!user) return;
    queryClient.setQueriesData<Reflection[]>({ queryKey: ['reflections', user.id] }, (old) =>
      updater(Array.isArray(old) ? old : [])
    );
  };

  const reflectionsQuery = useQuery({
    queryKey: reflectionsQueryKey,
    queryFn: async (): Promise<Reflection[]> => {
      if (!user) return [];
      const cached = queryClient.getQueryData<Reflection[]>(reflectionsQueryKey);
      if (isAppOffline()) return cached || [];

      try {
        let query = supabase
          .from('reflections')
          .select('*')
          .eq('user_id', user.id)
          .order('entry_date', { ascending: false })
          .order('created_at', { ascending: false });

        if (type) {
          query = query.eq('reflection_type', type);
        }
        if (entryDate) {
          query = query.eq('entry_date', entryDate);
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
        return (data || []) as Reflection[];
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

  const saveReflection = useMutation({
    mutationFn: async ({
      id,
      reflection_type,
      title,
      content,
      entry_date = new Date().toISOString().split('T')[0],
    }: {
      id?: string;
      reflection_type: ReflectionType;
      title?: string | null;
      content: any;
      entry_date?: string;
    }) => {
      if (!user) throw new Error('Not authenticated');
      const nowIso = new Date().toISOString();

      const handleOfflineSave = async (): Promise<Reflection> => {
        markSupabaseOffline();
        if (id) {
          const updatePayload = {
            title: title || null,
            content,
            entry_date,
          };
          await enqueueSyncOperation({
            table: 'reflections',
            action: 'update',
            recordId: id,
            payload: updatePayload,
            userId: user.id,
          });
          let updated: Reflection | undefined;
          patchReflectionCaches((prev) =>
            prev.map((r) => {
              if (r.id === id) {
                updated = { ...r, ...updatePayload, updated_at: nowIso };
                return updated;
              }
              return r;
            })
          );
          return (
            updated || {
              id,
              user_id: user.id,
              reflection_type,
              title: title || null,
              content,
              entry_date,
              created_at: nowIso,
              updated_at: nowIso,
            }
          );
        } else {
          const newId = generateLocalId();
          const insertPayload = {
            id: newId,
            user_id: user.id,
            reflection_type,
            title: title || null,
            content,
            entry_date,
          };
          await enqueueSyncOperation({
            table: 'reflections',
            action: 'insert',
            recordId: newId,
            payload: insertPayload,
            userId: user.id,
          });
          const localReflection: Reflection = {
            ...insertPayload,
            created_at: nowIso,
            updated_at: nowIso,
          };
          patchReflectionCaches((prev) => [localReflection, ...prev.filter((r) => r.id !== newId)]);
          return localReflection;
        }
      };

      if (isAppOffline()) return handleOfflineSave();

      try {
        if (id) {
          const { data, error } = await supabase
            .from('reflections')
            .update({
              title: title || null,
              content,
              entry_date,
            })
            .eq('id', id)
            .eq('user_id', user.id)
            .select()
            .single();

          if (error) {
            if (isNetworkError(error)) return handleOfflineSave();
            throw error;
          }
          markSupabaseOnline();
          return data as Reflection;
        } else {
          const newId = generateLocalId();
          const { data, error } = await supabase
            .from('reflections')
            .insert({
              id: newId,
              user_id: user.id,
              reflection_type,
              title: title || null,
              content,
              entry_date,
            })
            .select()
            .single();

          if (error) {
            if (isNetworkError(error)) return handleOfflineSave();
            throw error;
          }
          markSupabaseOnline();
          return data as Reflection;
        }
      } catch (err) {
        if (isNetworkError(err)) return handleOfflineSave();
        throw err;
      }
    },
    onSuccess: () => {
      if (!isAppOffline()) {
        queryClient.invalidateQueries({ queryKey: ['reflections', user?.id] });
      }
    },
  });

  const deleteReflection = useMutation({
    mutationFn: async (id: string) => {
      if (!user) throw new Error('Not authenticated');

      const handleOfflineDelete = async (): Promise<string> => {
        markSupabaseOffline();
        await enqueueSyncOperation({
          table: 'reflections',
          action: 'delete',
          recordId: id,
          userId: user.id,
        });
        patchReflectionCaches((prev) => prev.filter((r) => r.id !== id));
        return id;
      };

      if (isAppOffline()) return handleOfflineDelete();

      try {
        const { error } = await supabase
          .from('reflections')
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
        queryClient.invalidateQueries({ queryKey: ['reflections', user?.id] });
      }
    },
  });

  return {
    reflections: reflectionsQuery.data || [],
    isLoading: reflectionsQuery.isLoading,
    error: reflectionsQuery.error,
    saveReflection,
    deleteReflection,
  };
}
