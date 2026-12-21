import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { Task, TaskPriority, TaskStatus, TaskRecurrence } from '@/types/database';
import {
  addDays,
  addWeeks,
  addMonths,
  format,
  startOfDay,
  isBefore,
} from 'date-fns';
import {
  isAppOffline,
  isNetworkError,
  markSupabaseOffline,
  markSupabaseOnline,
  enqueueSyncOperation,
  generateLocalId,
} from '@/lib/offlineSync';

/**
 * Calculates the next scheduled date (YYYY-MM-DD) for a recurring task.
 * Ensures the next occurrence is always in the future relative to today.
 */
export function calculateNextScheduledDate(
  recurrence: TaskRecurrence,
  scheduledDate?: string | null
): string {
  const today = startOfDay(new Date());
  let baseDate: Date;
  if (scheduledDate) {
    const [y, m, d] = scheduledDate.split('-').map(Number);
    baseDate = new Date(y, m - 1, d);
  } else {
    baseDate = today;
  }

  let next: Date;
  if (recurrence === 'daily') {
    next = addDays(baseDate, 1);
    if (isBefore(startOfDay(next), addDays(today, 1))) {
      next = addDays(today, 1);
    }
  } else if (recurrence === 'weekly') {
    next = addWeeks(baseDate, 1);
    if (isBefore(startOfDay(next), today)) {
      next = addWeeks(today, 1);
    }
  } else if (recurrence === 'monthly') {
    next = addMonths(baseDate, 1);
    if (isBefore(startOfDay(next), today)) {
      next = addMonths(today, 1);
    }
  } else {
    next = addDays(today, 1);
  }

  return format(next, 'yyyy-MM-dd');
}

/**
 * Calculates the next due date (ISO string) for a recurring task, preserving time.
 */
export function calculateNextDueDate(
  recurrence: TaskRecurrence,
  dueDateStr?: string | null
): string | null {
  if (!dueDateStr) return null;
  const today = startOfDay(new Date());
  const baseDate = new Date(dueDateStr);
  if (isNaN(baseDate.getTime())) return null;

  let next: Date;
  if (recurrence === 'daily') {
    next = addDays(baseDate, 1);
    if (isBefore(startOfDay(next), addDays(today, 1))) {
      const timeMs = baseDate.getTime() - startOfDay(baseDate).getTime();
      next = new Date(addDays(today, 1).getTime() + timeMs);
    }
  } else if (recurrence === 'weekly') {
    next = addWeeks(baseDate, 1);
    if (isBefore(startOfDay(next), today)) {
      const timeMs = baseDate.getTime() - startOfDay(baseDate).getTime();
      next = new Date(addWeeks(today, 1).getTime() + timeMs);
    }
  } else if (recurrence === 'monthly') {
    next = addMonths(baseDate, 1);
    if (isBefore(startOfDay(next), today)) {
      const timeMs = baseDate.getTime() - startOfDay(baseDate).getTime();
      next = new Date(addMonths(today, 1).getTime() + timeMs);
    }
  } else {
    return null;
  }

  return next.toISOString();
}

export function useTasks(filters?: {
  status?: TaskStatus;
  projectId?: string;
  areaId?: string;
  isTodayPriority?: boolean;
}) {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const tasksQueryKey = ['tasks', user?.id, filters] as const;

  const patchTaskCaches = (updater: (prev: Task[]) => Task[]) => {
    if (!user) return;
    queryClient.setQueriesData<Task[]>({ queryKey: ['tasks', user.id] }, (old) =>
      updater(Array.isArray(old) ? old : [])
    );
    queryClient.setQueriesData<Task[]>({ queryKey: ['tasks_calendar', user.id] }, (old) => {
      const next = updater(Array.isArray(old) ? old : []);
      return next.filter(
        (t) => !t.is_archived && t.status !== 'completed' && (t.scheduled_date || t.due_date)
      );
    });
  };

  const tasksQuery = useQuery({
    queryKey: tasksQueryKey,
    queryFn: async (): Promise<Task[]> => {
      if (!user) return [];
      const cached = queryClient.getQueryData<Task[]>(tasksQueryKey);
      if (isAppOffline()) {
        return cached || [];
      }

      try {
        let query = supabase
          .from('tasks')
          .select('*, project:projects(*), area:areas(*)')
          .eq('user_id', user.id)
          .eq('is_archived', false)
          .order('created_at', { ascending: false });

        if (filters?.status) {
          query = query.eq('status', filters.status);
        }
        if (filters?.projectId) {
          query = query.eq('project_id', filters.projectId);
        }
        if (filters?.areaId) {
          query = query.eq('area_id', filters.areaId);
        }
        if (filters?.isTodayPriority !== undefined) {
          query = query.eq('is_today_priority', filters.isTodayPriority);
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
        return (data || []) as Task[];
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

  const createTask = useMutation({
    mutationFn: async (newTask: {
      title: string;
      description?: string | null;
      status?: TaskStatus;
      priority?: TaskPriority;
      recurrence?: TaskRecurrence | null;
      recurrence_start_date?: string | null;
      recurrence_end_date?: string | null;
      due_date?: string | null;
      scheduled_date?: string | null;
      project_id?: string | null;
      area_id?: string | null;
      is_today_priority?: boolean;
    }) => {
      if (!user) throw new Error('Not authenticated');
      const id = generateLocalId();
      const nowIso = new Date().toISOString();
      const payload: any = {
        id,
        user_id: user.id,
        title: newTask.title.trim(),
        description: newTask.description?.trim() || null,
        status: newTask.status || 'todo',
        priority: newTask.priority || 'medium',
        recurrence: newTask.recurrence || null,
        recurrence_start_date: newTask.recurrence ? (newTask.recurrence_start_date || null) : null,
        recurrence_end_date: newTask.recurrence ? (newTask.recurrence_end_date || null) : null,
        due_date: newTask.due_date || null,
        scheduled_date: newTask.scheduled_date || null,
        project_id: newTask.project_id || null,
        area_id: newTask.area_id || null,
        is_today_priority: newTask.is_today_priority || false,
      };

      const buildLocalTask = (): Task => ({
        ...payload,
        completed_at: payload.status === 'completed' ? nowIso : null,
        archived_at: null,
        is_archived: false,
        created_at: nowIso,
        updated_at: nowIso,
      });

      const handleOfflineCreate = async (): Promise<Task> => {
        markSupabaseOffline();
        const localTask = buildLocalTask();
        await enqueueSyncOperation({
          table: 'tasks',
          action: 'insert',
          recordId: id,
          payload,
          userId: user.id,
        });
        patchTaskCaches((prev) => [localTask, ...prev.filter((t) => t.id !== id)]);
        return localTask;
      };

      if (isAppOffline()) {
        return handleOfflineCreate();
      }

      try {
        let { data, error } = await supabase
          .from('tasks')
          .insert(payload)
          .select('*, project:projects(*), area:areas(*)')
          .single();

        if (error && (error.message?.includes('recurrence_start_date') || error.message?.includes('recurrence_end_date'))) {
          delete payload.recurrence_start_date;
          delete payload.recurrence_end_date;
          const retry = await supabase
            .from('tasks')
            .insert(payload)
            .select('*, project:projects(*), area:areas(*)')
            .single();
          data = retry.data;
          error = retry.error;
        }

        if (error) {
          if (isNetworkError(error)) return handleOfflineCreate();
          throw error;
        }
        markSupabaseOnline();
        return data as Task;
      } catch (err) {
        if (isNetworkError(err)) return handleOfflineCreate();
        throw err;
      }
    },
    onSuccess: () => {
      if (!isAppOffline()) {
        queryClient.invalidateQueries({ queryKey: ['tasks', user?.id] });
        queryClient.invalidateQueries({ queryKey: ['tasks_calendar', user?.id] });
      }
    },
  });

  const updateTask = useMutation({
    mutationFn: async ({ id, ...updates }: Partial<Task> & { id: string }) => {
      if (!user) throw new Error('Not authenticated');

      const payload: any = { ...updates };
      if (updates.status === 'completed') {
        payload.completed_at = new Date().toISOString();
      } else if (updates.status) {
        payload.completed_at = null;
      }

      const handleOfflineUpdate = async (): Promise<Task> => {
        markSupabaseOffline();
        const allCached = queryClient.getQueriesData<Task[]>({ queryKey: ['tasks', user.id] });
        const existing = allCached.flatMap(([, list]) => list || []).find((t) => t.id === id);
        const nowIso = new Date().toISOString();
        const updatedLocal: Task = {
          ...(existing || ({ id, user_id: user.id, title: '', description: null, status: 'todo', priority: 'medium', due_date: null, scheduled_date: null, project_id: null, area_id: null, is_today_priority: false, completed_at: null, archived_at: null, is_archived: false, created_at: nowIso } as Task)),
          ...payload,
          updated_at: nowIso,
        };

        await enqueueSyncOperation({
          table: 'tasks',
          action: 'update',
          recordId: id,
          payload,
          userId: user.id,
        });

        // Handle recurring task rollover offline as well
        if (updates.status === 'completed' && updatedLocal.recurrence) {
          await enqueueSyncOperation({
            table: 'tasks',
            action: 'update',
            recordId: id,
            payload: { is_archived: true, archived_at: nowIso },
            userId: user.id,
          });
          const nextScheduledDate = updatedLocal.scheduled_date
            ? calculateNextScheduledDate(updatedLocal.recurrence, updatedLocal.scheduled_date)
            : (!updatedLocal.due_date ? calculateNextScheduledDate(updatedLocal.recurrence, null) : null);
          const nextDueDate = calculateNextDueDate(updatedLocal.recurrence, updatedLocal.due_date);
          const targetNextDate = nextDueDate || nextScheduledDate;
          const isPastEnd = updatedLocal.recurrence_end_date && targetNextDate && targetNextDate > updatedLocal.recurrence_end_date;

          if (!isPastEnd) {
            const nextId = generateLocalId();
            const nextPayload: any = {
              id: nextId,
              user_id: user.id,
              title: updatedLocal.title,
              description: updatedLocal.description,
              status: 'todo',
              priority: updatedLocal.priority,
              project_id: updatedLocal.project_id,
              area_id: updatedLocal.area_id,
              recurrence: updatedLocal.recurrence,
              recurrence_start_date: updatedLocal.recurrence_start_date || null,
              recurrence_end_date: updatedLocal.recurrence_end_date || null,
              scheduled_date: nextScheduledDate,
              due_date: nextDueDate,
              is_today_priority: false,
              is_archived: false,
            };
            await enqueueSyncOperation({
              table: 'tasks',
              action: 'insert',
              recordId: nextId,
              payload: nextPayload,
              userId: user.id,
            });
            const nextLocalTask: Task = {
              ...nextPayload,
              completed_at: null,
              archived_at: null,
              created_at: nowIso,
              updated_at: nowIso,
              project: updatedLocal.project,
              area: updatedLocal.area,
            };
            patchTaskCaches((prev) => [nextLocalTask, ...prev.filter((t) => t.id !== id)]);
          } else {
            patchTaskCaches((prev) => prev.filter((t) => t.id !== id));
          }
        } else {
          patchTaskCaches((prev) => prev.map((t) => (t.id === id ? updatedLocal : t)));
        }

        return updatedLocal;
      };

      if (isAppOffline()) {
        return handleOfflineUpdate();
      }

      try {
        let { data, error } = await supabase
          .from('tasks')
          .update(payload)
          .eq('id', id)
          .eq('user_id', user.id)
          .select('*, project:projects(*), area:areas(*)')
          .single();

        if (error && (error.message?.includes('recurrence_start_date') || error.message?.includes('recurrence_end_date'))) {
          delete payload.recurrence_start_date;
          delete payload.recurrence_end_date;
          const retry = await supabase
            .from('tasks')
            .update(payload)
            .eq('id', id)
            .eq('user_id', user.id)
            .select('*, project:projects(*), area:areas(*)')
            .single();
          data = retry.data;
          error = retry.error;
        }

        if (error) {
          if (isNetworkError(error)) return handleOfflineUpdate();
          throw error;
        }
        markSupabaseOnline();
        const updatedTask = data as Task;

        // When a recurring task is completed via edit modal:
        // Archive old completed task and generate the next occurrence
        if (updates.status === 'completed' && updatedTask.recurrence) {
          await supabase
            .from('tasks')
            .update({
              is_archived: true,
              archived_at: new Date().toISOString(),
            })
            .eq('id', updatedTask.id)
            .eq('user_id', user.id);

          const nextScheduledDate = updatedTask.scheduled_date
            ? calculateNextScheduledDate(updatedTask.recurrence, updatedTask.scheduled_date)
            : (!updatedTask.due_date ? calculateNextScheduledDate(updatedTask.recurrence, null) : null);

          const nextDueDate = calculateNextDueDate(updatedTask.recurrence, updatedTask.due_date);

          // Check if next date exceeds recurrence_end_date
          const targetNextDate = nextDueDate || nextScheduledDate;
          const isPastEnd = updatedTask.recurrence_end_date && targetNextDate && targetNextDate > updatedTask.recurrence_end_date;

          if (!isPastEnd) {
            const nextTaskPayload: any = {
              user_id: user.id,
              title: updatedTask.title,
              description: updatedTask.description,
              status: 'todo',
              priority: updatedTask.priority,
              project_id: updatedTask.project_id,
              area_id: updatedTask.area_id,
              recurrence: updatedTask.recurrence,
              recurrence_start_date: updatedTask.recurrence_start_date || null,
              recurrence_end_date: updatedTask.recurrence_end_date || null,
              scheduled_date: nextScheduledDate,
              due_date: nextDueDate,
              is_today_priority: false,
              is_archived: false,
            };

            const insertRes = await supabase.from('tasks').insert(nextTaskPayload);
            if (insertRes.error && (insertRes.error.message?.includes('recurrence_start_date') || insertRes.error.message?.includes('recurrence_end_date'))) {
              delete nextTaskPayload.recurrence_start_date;
              delete nextTaskPayload.recurrence_end_date;
              await supabase.from('tasks').insert(nextTaskPayload);
            }
          }
        }

        return updatedTask;
      } catch (err) {
        if (isNetworkError(err)) return handleOfflineUpdate();
        throw err;
      }
    },
    onSuccess: () => {
      if (!isAppOffline()) {
        queryClient.invalidateQueries({ queryKey: ['tasks', user?.id] });
        queryClient.invalidateQueries({ queryKey: ['tasks_calendar', user?.id] });
      }
    },
  });

  const toggleTaskStatus = useMutation({
    mutationFn: async ({ id, currentStatus }: { id: string; currentStatus: TaskStatus }) => {
      if (!user) throw new Error('Not authenticated');
      const newStatus: TaskStatus = currentStatus === 'completed' ? 'todo' : 'completed';
      const completedAt = newStatus === 'completed' ? new Date().toISOString() : null;

      const handleOfflineToggle = async (): Promise<Task> => {
        markSupabaseOffline();
        const allCached = [
          ...queryClient.getQueriesData<Task[]>({ queryKey: ['tasks', user.id] }),
          ...queryClient.getQueriesData<Task[]>({ queryKey: ['tasks_calendar', user.id] }),
        ];
        const existing = allCached.flatMap(([, list]) => list || []).find((t) => t.id === id);
        const nowIso = new Date().toISOString();
        const updatedLocal: Task = {
          ...(existing || ({ id, user_id: user.id, title: '', description: null, status: newStatus, priority: 'medium', due_date: null, scheduled_date: null, project_id: null, area_id: null, is_today_priority: false, completed_at: completedAt, archived_at: null, is_archived: false, created_at: nowIso } as Task)),
          status: newStatus,
          completed_at: completedAt,
          updated_at: nowIso,
        };

        await enqueueSyncOperation({
          table: 'tasks',
          action: 'update',
          recordId: id,
          payload: { status: newStatus, completed_at: completedAt },
          userId: user.id,
        });

        if (newStatus === 'completed' && updatedLocal.recurrence) {
          await enqueueSyncOperation({
            table: 'tasks',
            action: 'update',
            recordId: id,
            payload: { is_archived: true, archived_at: nowIso },
            userId: user.id,
          });
          const nextScheduledDate = updatedLocal.scheduled_date
            ? calculateNextScheduledDate(updatedLocal.recurrence, updatedLocal.scheduled_date)
            : (!updatedLocal.due_date ? calculateNextScheduledDate(updatedLocal.recurrence, null) : null);
          const nextDueDate = calculateNextDueDate(updatedLocal.recurrence, updatedLocal.due_date);
          const targetNextDate = nextDueDate || nextScheduledDate;
          const isPastEnd = updatedLocal.recurrence_end_date && targetNextDate && targetNextDate > updatedLocal.recurrence_end_date;

          if (!isPastEnd) {
            const nextId = generateLocalId();
            const nextPayload: any = {
              id: nextId,
              user_id: user.id,
              title: updatedLocal.title,
              description: updatedLocal.description,
              status: 'todo',
              priority: updatedLocal.priority,
              project_id: updatedLocal.project_id,
              area_id: updatedLocal.area_id,
              recurrence: updatedLocal.recurrence,
              recurrence_start_date: updatedLocal.recurrence_start_date || null,
              recurrence_end_date: updatedLocal.recurrence_end_date || null,
              scheduled_date: nextScheduledDate,
              due_date: nextDueDate,
              is_today_priority: false,
              is_archived: false,
            };
            await enqueueSyncOperation({
              table: 'tasks',
              action: 'insert',
              recordId: nextId,
              payload: nextPayload,
              userId: user.id,
            });
            const nextLocalTask: Task = {
              ...nextPayload,
              completed_at: null,
              archived_at: null,
              created_at: nowIso,
              updated_at: nowIso,
              project: updatedLocal.project,
              area: updatedLocal.area,
            };
            patchTaskCaches((prev) => [nextLocalTask, ...prev.filter((t) => t.id !== id)]);
          } else {
            patchTaskCaches((prev) => prev.filter((t) => t.id !== id));
          }
        } else {
          patchTaskCaches((prev) => prev.map((t) => (t.id === id ? updatedLocal : t)));
        }

        return updatedLocal;
      };

      if (isAppOffline()) {
        return handleOfflineToggle();
      }

      try {
        // 1. Mark status
        const { data, error } = await supabase
          .from('tasks')
          .update({
            status: newStatus,
            completed_at: completedAt,
          })
          .eq('id', id)
          .eq('user_id', user.id)
          .select('*, project:projects(*), area:areas(*)')
          .single();

        if (error) {
          if (isNetworkError(error)) return handleOfflineToggle();
          throw error;
        }
        markSupabaseOnline();
        const updatedTask = data as Task;

        // 2. If completing a recurring task:
        if (newStatus === 'completed' && updatedTask.recurrence) {
          await supabase
            .from('tasks')
            .update({
              is_archived: true,
              archived_at: new Date().toISOString(),
            })
            .eq('id', updatedTask.id)
            .eq('user_id', user.id);

          const nextScheduledDate = updatedTask.scheduled_date
            ? calculateNextScheduledDate(updatedTask.recurrence, updatedTask.scheduled_date)
            : (!updatedTask.due_date ? calculateNextScheduledDate(updatedTask.recurrence, null) : null);

          const nextDueDate = calculateNextDueDate(updatedTask.recurrence, updatedTask.due_date);

          const targetNextDate = nextDueDate || nextScheduledDate;
          const isPastEnd = updatedTask.recurrence_end_date && targetNextDate && targetNextDate > updatedTask.recurrence_end_date;

          if (!isPastEnd) {
            const nextTaskPayload: any = {
              user_id: user.id,
              title: updatedTask.title,
              description: updatedTask.description,
              status: 'todo',
              priority: updatedTask.priority,
              project_id: updatedTask.project_id,
              area_id: updatedTask.area_id,
              recurrence: updatedTask.recurrence,
              recurrence_start_date: updatedTask.recurrence_start_date || null,
              recurrence_end_date: updatedTask.recurrence_end_date || null,
              scheduled_date: nextScheduledDate,
              due_date: nextDueDate,
              is_today_priority: false,
              is_archived: false,
            };

            const insertRes = await supabase.from('tasks').insert(nextTaskPayload);
            if (insertRes.error && (insertRes.error.message?.includes('recurrence_start_date') || insertRes.error.message?.includes('recurrence_end_date'))) {
              delete nextTaskPayload.recurrence_start_date;
              delete nextTaskPayload.recurrence_end_date;
              await supabase.from('tasks').insert(nextTaskPayload);
            }
          }
        }

        return updatedTask;
      } catch (err) {
        if (isNetworkError(err)) return handleOfflineToggle();
        throw err;
      }
    },
    onSuccess: () => {
      if (!isAppOffline()) {
        queryClient.invalidateQueries({ queryKey: ['tasks', user?.id] });
        queryClient.invalidateQueries({ queryKey: ['tasks_calendar', user?.id] });
      }
    },
  });

  const toggleTodayPriority = useMutation({
    mutationFn: async ({ id, currentFlag }: { id: string; currentFlag: boolean }) => {
      if (!user) throw new Error('Not authenticated');
      const nextFlag = !currentFlag;

      const handleOfflinePriority = async (): Promise<Task> => {
        markSupabaseOffline();
        await enqueueSyncOperation({
          table: 'tasks',
          action: 'update',
          recordId: id,
          payload: { is_today_priority: nextFlag },
          userId: user.id,
        });
        let updated: Task | undefined;
        patchTaskCaches((prev) =>
          prev.map((t) => {
            if (t.id === id) {
              updated = { ...t, is_today_priority: nextFlag };
              return updated;
            }
            return t;
          })
        );
        return updated as Task;
      };

      if (isAppOffline()) return handleOfflinePriority();

      try {
        const { data, error } = await supabase
          .from('tasks')
          .update({ is_today_priority: nextFlag })
          .eq('id', id)
          .eq('user_id', user.id)
          .select('*, project:projects(*), area:areas(*)')
          .single();

        if (error) {
          if (isNetworkError(error)) return handleOfflinePriority();
          throw error;
        }
        markSupabaseOnline();
        return data as Task;
      } catch (err) {
        if (isNetworkError(err)) return handleOfflinePriority();
        throw err;
      }
    },
    onSuccess: () => {
      if (!isAppOffline()) {
        queryClient.invalidateQueries({ queryKey: ['tasks', user?.id] });
      }
    },
  });

  const deleteTask = useMutation({
    mutationFn: async (id: string) => {
      if (!user) throw new Error('Not authenticated');

      const handleOfflineDelete = async (): Promise<string> => {
        markSupabaseOffline();
        await enqueueSyncOperation({
          table: 'tasks',
          action: 'delete',
          recordId: id,
          userId: user.id,
        });
        patchTaskCaches((prev) => prev.filter((t) => t.id !== id));
        return id;
      };

      if (isAppOffline()) return handleOfflineDelete();

      try {
        const { error } = await supabase
          .from('tasks')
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
        queryClient.invalidateQueries({ queryKey: ['tasks', user?.id] });
        queryClient.invalidateQueries({ queryKey: ['tasks_calendar', user?.id] });
      }
    },
  });

  return {
    tasks: tasksQuery.data || [],
    isLoading: tasksQuery.isLoading,
    error: tasksQuery.error,
    createTask,
    updateTask,
    toggleTaskStatus,
    toggleTodayPriority,
    deleteTask,
  };
}
