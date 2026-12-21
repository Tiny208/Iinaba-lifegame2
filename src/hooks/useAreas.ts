import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { Area } from '@/types/database';
import {
  isAppOffline,
  isNetworkError,
  markSupabaseOffline,
  markSupabaseOnline,
  enqueueSyncOperation,
  generateLocalId,
} from '@/lib/offlineSync';

export function useAreas() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const areasQueryKey = ['areas', user?.id] as const;

  const areasQuery = useQuery({
    queryKey: areasQueryKey,
    queryFn: async (): Promise<Area[]> => {
      if (!user) return [];
      const cached = queryClient.getQueryData<Area[]>(areasQueryKey);
      if (isAppOffline()) return cached || [];

      try {
        const { data, error } = await supabase
          .from('areas')
          .select('*')
          .eq('user_id', user.id)
          .eq('is_archived', false)
          .order('sort_order', { ascending: true })
          .order('created_at', { ascending: true });

        if (error) {
          if (isNetworkError(error)) {
            markSupabaseOffline();
            return cached || [];
          }
          throw error;
        }
        markSupabaseOnline();
        return (data || []) as Area[];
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

  const createArea = useMutation({
    mutationFn: async (newArea: { name: string; description?: string | null; color?: string }) => {
      if (!user) throw new Error('Not authenticated');
      const id = generateLocalId();
      const nowIso = new Date().toISOString();
      const sortOrder = (areasQuery.data?.length || 0) + 1;
      const payload = {
        id,
        user_id: user.id,
        name: newArea.name.trim(),
        description: newArea.description?.trim() || null,
        color: newArea.color || '#9B8963',
        sort_order: sortOrder,
      };

      const handleOfflineCreate = async (): Promise<Area> => {
        markSupabaseOffline();
        const localArea: Area = {
          ...payload,
          is_archived: false,
          created_at: nowIso,
          updated_at: nowIso,
        };
        await enqueueSyncOperation({
          table: 'areas',
          action: 'insert',
          recordId: id,
          payload,
          userId: user.id,
        });
        queryClient.setQueryData<Area[]>(areasQueryKey, (old) => [
          ...(Array.isArray(old) ? old : []),
          localArea,
        ]);
        return localArea;
      };

      if (isAppOffline()) return handleOfflineCreate();

      try {
        const { data, error } = await supabase
          .from('areas')
          .insert(payload)
          .select()
          .single();

        if (error) {
          if (isNetworkError(error)) return handleOfflineCreate();
          throw error;
        }
        markSupabaseOnline();
        return data as Area;
      } catch (err) {
        if (isNetworkError(err)) return handleOfflineCreate();
        throw err;
      }
    },
    onSuccess: () => {
      if (!isAppOffline()) {
        queryClient.invalidateQueries({ queryKey: ['areas', user?.id] });
      }
    },
  });

  const updateArea = useMutation({
    mutationFn: async ({ id, ...updates }: Partial<Area> & { id: string }) => {
      if (!user) throw new Error('Not authenticated');

      const handleOfflineUpdate = async (): Promise<Area> => {
        markSupabaseOffline();
        await enqueueSyncOperation({
          table: 'areas',
          action: 'update',
          recordId: id,
          payload: updates,
          userId: user.id,
        });
        let updated: Area | undefined;
        queryClient.setQueryData<Area[]>(areasQueryKey, (old) =>
          (Array.isArray(old) ? old : []).map((a) => {
            if (a.id === id) {
              updated = { ...a, ...updates, updated_at: new Date().toISOString() };
              return updated;
            }
            return a;
          })
        );
        return updated as Area;
      };

      if (isAppOffline()) return handleOfflineUpdate();

      try {
        const { data, error } = await supabase
          .from('areas')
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
        return data as Area;
      } catch (err) {
        if (isNetworkError(err)) return handleOfflineUpdate();
        throw err;
      }
    },
    onSuccess: () => {
      if (!isAppOffline()) {
        queryClient.invalidateQueries({ queryKey: ['areas', user?.id] });
      }
    },
  });

  const deleteArea = useMutation({
    mutationFn: async (id: string) => {
      if (!user) throw new Error('Not authenticated');

      const handleOfflineDelete = async (): Promise<string> => {
        markSupabaseOffline();
        await enqueueSyncOperation({
          table: 'areas',
          action: 'delete',
          recordId: id,
          userId: user.id,
        });
        queryClient.setQueryData<Area[]>(areasQueryKey, (old) =>
          (Array.isArray(old) ? old : []).filter((a) => a.id !== id)
        );
        return id;
      };

      if (isAppOffline()) return handleOfflineDelete();

      try {
        const { error } = await supabase
          .from('areas')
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
        queryClient.invalidateQueries({ queryKey: ['areas', user?.id] });
        queryClient.invalidateQueries({ queryKey: ['projects', user?.id] });
        queryClient.invalidateQueries({ queryKey: ['tasks', user?.id] });
      }
    },
  });

  return {
    areas: areasQuery.data || [],
    isLoading: areasQuery.isLoading,
    error: areasQuery.error,
    createArea,
    updateArea,
    deleteArea,
  };
}
