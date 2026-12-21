import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { Project, ProjectStatus } from '@/types/database';
import {
  isAppOffline,
  isNetworkError,
  markSupabaseOffline,
  markSupabaseOnline,
  enqueueSyncOperation,
  generateLocalId,
} from '@/lib/offlineSync';

export function useProjects(statusFilter?: ProjectStatus) {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const projectsQueryKey = ['projects', user?.id, statusFilter] as const;

  const patchProjectCaches = (updater: (prev: Project[]) => Project[]) => {
    if (!user) return;
    queryClient.setQueriesData<Project[]>({ queryKey: ['projects', user.id] }, (old) =>
      updater(Array.isArray(old) ? old : [])
    );
  };

  const projectsQuery = useQuery({
    queryKey: projectsQueryKey,
    queryFn: async (): Promise<Project[]> => {
      if (!user) return [];
      const cached = queryClient.getQueryData<Project[]>(projectsQueryKey);
      if (isAppOffline()) return cached || [];

      try {
        let query = supabase
          .from('projects')
          .select('*, area:areas(*)')
          .eq('user_id', user.id)
          .eq('is_archived', false)
          .order('created_at', { ascending: false });

        if (statusFilter) {
          query = query.eq('status', statusFilter);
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
        return (data || []) as Project[];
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

  const createProject = useMutation({
    mutationFn: async (newProject: {
      name: string;
      description?: string | null;
      goal?: string | null;
      area_id?: string | null;
      status?: ProjectStatus;
      start_date?: string | null;
      target_date?: string | null;
    }) => {
      if (!user) throw new Error('Not authenticated');
      const id = generateLocalId();
      const nowIso = new Date().toISOString();
      const payload = {
        id,
        user_id: user.id,
        name: newProject.name.trim(),
        description: newProject.description?.trim() || null,
        goal: newProject.goal?.trim() || null,
        area_id: newProject.area_id || null,
        status: newProject.status || ('active' as ProjectStatus),
        start_date: newProject.start_date || null,
        target_date: newProject.target_date || null,
      };

      const handleOfflineCreate = async (): Promise<Project> => {
        markSupabaseOffline();
        const localProject: Project = {
          ...payload,
          is_archived: false,
          created_at: nowIso,
          updated_at: nowIso,
        };
        await enqueueSyncOperation({
          table: 'projects',
          action: 'insert',
          recordId: id,
          payload,
          userId: user.id,
        });
        patchProjectCaches((prev) => [localProject, ...prev.filter((p) => p.id !== id)]);
        return localProject;
      };

      if (isAppOffline()) return handleOfflineCreate();

      try {
        const { data, error } = await supabase
          .from('projects')
          .insert(payload)
          .select('*, area:areas(*)')
          .single();

        if (error) {
          if (isNetworkError(error)) return handleOfflineCreate();
          throw error;
        }
        markSupabaseOnline();
        return data as Project;
      } catch (err) {
        if (isNetworkError(err)) return handleOfflineCreate();
        throw err;
      }
    },
    onSuccess: () => {
      if (!isAppOffline()) {
        queryClient.invalidateQueries({ queryKey: ['projects', user?.id] });
      }
    },
  });

  const updateProject = useMutation({
    mutationFn: async ({ id, ...updates }: Partial<Project> & { id: string }) => {
      if (!user) throw new Error('Not authenticated');

      const handleOfflineUpdate = async (): Promise<Project> => {
        markSupabaseOffline();
        await enqueueSyncOperation({
          table: 'projects',
          action: 'update',
          recordId: id,
          payload: updates,
          userId: user.id,
        });
        let updated: Project | undefined;
        patchProjectCaches((prev) =>
          prev.map((p) => {
            if (p.id === id) {
              updated = { ...p, ...updates, updated_at: new Date().toISOString() };
              return updated;
            }
            return p;
          })
        );
        return updated as Project;
      };

      if (isAppOffline()) return handleOfflineUpdate();

      try {
        const { data, error } = await supabase
          .from('projects')
          .update(updates)
          .eq('id', id)
          .eq('user_id', user.id)
          .select('*, area:areas(*)')
          .single();

        if (error) {
          if (isNetworkError(error)) return handleOfflineUpdate();
          throw error;
        }
        markSupabaseOnline();
        return data as Project;
      } catch (err) {
        if (isNetworkError(err)) return handleOfflineUpdate();
        throw err;
      }
    },
    onSuccess: () => {
      if (!isAppOffline()) {
        queryClient.invalidateQueries({ queryKey: ['projects', user?.id] });
      }
    },
  });

  const deleteProject = useMutation({
    mutationFn: async (id: string) => {
      if (!user) throw new Error('Not authenticated');

      const handleOfflineDelete = async (): Promise<string> => {
        markSupabaseOffline();
        await enqueueSyncOperation({
          table: 'projects',
          action: 'delete',
          recordId: id,
          userId: user.id,
        });
        patchProjectCaches((prev) => prev.filter((p) => p.id !== id));
        return id;
      };

      if (isAppOffline()) return handleOfflineDelete();

      try {
        const { error } = await supabase
          .from('projects')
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
        queryClient.invalidateQueries({ queryKey: ['projects', user?.id] });
        queryClient.invalidateQueries({ queryKey: ['tasks', user?.id] });
        queryClient.invalidateQueries({ queryKey: ['notes', user?.id] });
      }
    },
  });

  return {
    projects: projectsQuery.data || [],
    isLoading: projectsQuery.isLoading,
    error: projectsQuery.error,
    createProject,
    updateProject,
    deleteProject,
  };
}
