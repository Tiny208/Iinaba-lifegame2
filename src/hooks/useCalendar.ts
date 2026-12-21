import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { CalendarEvent, Task, EventRecurrence } from '@/types/database';
import {
  subMonths,
  addMonths,
  addWeeks,
  addDays,
  getDaysInMonth,
  startOfDay,
  endOfDay,
  format,
} from 'date-fns';
import {
  isAppOffline,
  isNetworkError,
  markSupabaseOffline,
  markSupabaseOnline,
  enqueueSyncOperation,
  generateLocalId,
} from '@/lib/offlineSync';

export interface CalendarItem {
  id: string;
  type: 'event' | 'task_scheduled' | 'task_deadline';
  title: string;
  description?: string | null;
  date: string; // YYYY-MM-DD
  time?: string; // HH:mm (only for events)
  allDay?: boolean;
  rawEvent?: CalendarEvent;
  rawTask?: Task;
}

export function useCalendar(startDate?: string, endDate?: string) {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const eventsQueryKey = ['calendar_events', user?.id, startDate, endDate] as const;
  const tasksCalendarQueryKey = ['tasks_calendar', user?.id, startDate, endDate] as const;

  const patchEventCaches = (updater: (prev: CalendarEvent[]) => CalendarEvent[]) => {
    if (!user) return;
    queryClient.setQueriesData<CalendarEvent[]>({ queryKey: ['calendar_events', user.id] }, (old) =>
      updater(Array.isArray(old) ? old : [])
    );
  };

  // Fetch independent calendar events
  const eventsQuery = useQuery({
    queryKey: eventsQueryKey,
    queryFn: async (): Promise<CalendarEvent[]> => {
      if (!user) return [];
      const cached = queryClient.getQueryData<CalendarEvent[]>(eventsQueryKey);
      if (isAppOffline()) return cached || [];

      try {
        let query = supabase
          .from('calendar_events')
          .select('*')
          .eq('user_id', user.id)
          .order('start_time', { ascending: true });

        if (startDate) {
          query = query.gte('start_time', startDate);
        }
        if (endDate) {
          query = query.lte('end_time', endDate);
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
        return (data || []) as CalendarEvent[];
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

  // Fetch tasks with scheduled_date or due_date
  const tasksCalendarQuery = useQuery({
    queryKey: tasksCalendarQueryKey,
    queryFn: async (): Promise<Task[]> => {
      if (!user) return [];
      const cached = queryClient.getQueryData<Task[]>(tasksCalendarQueryKey);
      if (isAppOffline()) return cached || [];

      try {
        const { data, error } = await supabase
          .from('tasks')
          .select('*, project:projects(*), area:areas(*)')
          .eq('user_id', user.id)
          .eq('is_archived', false)
          .neq('status', 'completed')
          .or('scheduled_date.not.is.null,due_date.not.is.null');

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

  const createEvent = useMutation({
    mutationFn: async (newEvent: {
      title: string;
      description?: string;
      start_time: string;
      end_time: string;
      is_all_day?: boolean;
      location?: string;
      recurrence?: EventRecurrence | null;
      recurrence_start_date?: string | null;
      recurrence_end_date?: string | null;
    }) => {
      if (!user) throw new Error('Not authenticated');
      const id = generateLocalId();
      const nowIso = new Date().toISOString();
      const payload: any = {
        id,
        user_id: user.id,
        title: newEvent.title.trim(),
        description: newEvent.description?.trim() || null,
        start_time: newEvent.start_time,
        end_time: newEvent.end_time,
        is_all_day: newEvent.is_all_day || false,
        location: newEvent.location?.trim() || null,
        recurrence: newEvent.recurrence || null,
        recurrence_start_date: newEvent.recurrence ? (newEvent.recurrence_start_date || null) : null,
        recurrence_end_date: newEvent.recurrence ? (newEvent.recurrence_end_date || null) : null,
      };

      const handleOfflineCreate = async (): Promise<CalendarEvent> => {
        markSupabaseOffline();
        const localEvent: CalendarEvent = {
          ...payload,
          created_at: nowIso,
          updated_at: nowIso,
        };
        await enqueueSyncOperation({
          table: 'calendar_events',
          action: 'insert',
          recordId: id,
          payload,
          userId: user.id,
        });
        patchEventCaches((prev) => [...prev.filter((e) => e.id !== id), localEvent]);
        return localEvent;
      };

      if (isAppOffline()) return handleOfflineCreate();

      try {
        let { data, error } = await supabase
          .from('calendar_events')
          .insert(payload)
          .select()
          .single();

        if (error && (error.message?.includes('recurrence_start_date') || error.message?.includes('recurrence_end_date'))) {
          delete payload.recurrence_start_date;
          delete payload.recurrence_end_date;
          const retry = await supabase.from('calendar_events').insert(payload).select().single();
          data = retry.data;
          error = retry.error;
        }

        if (error) {
          if (isNetworkError(error)) return handleOfflineCreate();
          throw error;
        }
        markSupabaseOnline();
        return data as CalendarEvent;
      } catch (err) {
        if (isNetworkError(err)) return handleOfflineCreate();
        throw err;
      }
    },
    onSuccess: () => {
      if (!isAppOffline()) {
        queryClient.invalidateQueries({ queryKey: ['calendar_events', user?.id] });
      }
    },
  });

  const updateEvent = useMutation({
    mutationFn: async ({ id, ...updates }: Partial<CalendarEvent> & { id: string }) => {
      if (!user) throw new Error('Not authenticated');
      const payload: any = { ...updates };

      const handleOfflineUpdate = async (): Promise<CalendarEvent> => {
        markSupabaseOffline();
        await enqueueSyncOperation({
          table: 'calendar_events',
          action: 'update',
          recordId: id,
          payload,
          userId: user.id,
        });
        let updated: CalendarEvent | undefined;
        patchEventCaches((prev) =>
          prev.map((ev) => {
            if (ev.id === id) {
              const nextEv: CalendarEvent = { ...ev, ...payload, updated_at: new Date().toISOString() };
              updated = nextEv;
              return nextEv;
            }
            return ev;
          })
        );
        return updated as CalendarEvent;
      };

      if (isAppOffline()) return handleOfflineUpdate();

      try {
        let { data, error } = await supabase
          .from('calendar_events')
          .update(payload)
          .eq('id', id)
          .eq('user_id', user.id)
          .select()
          .single();

        if (error && (error.message?.includes('recurrence_start_date') || error.message?.includes('recurrence_end_date'))) {
          delete payload.recurrence_start_date;
          delete payload.recurrence_end_date;
          const retry = await supabase
            .from('calendar_events')
            .update(payload)
            .eq('id', id)
            .eq('user_id', user.id)
            .select()
            .single();
          data = retry.data;
          error = retry.error;
        }

        if (error) {
          if (isNetworkError(error)) return handleOfflineUpdate();
          throw error;
        }
        markSupabaseOnline();
        return data as CalendarEvent;
      } catch (err) {
        if (isNetworkError(err)) return handleOfflineUpdate();
        throw err;
      }
    },
    onSuccess: () => {
      if (!isAppOffline()) {
        queryClient.invalidateQueries({ queryKey: ['calendar_events', user?.id] });
      }
    },
  });

  const deleteEvent = useMutation({
    mutationFn: async (id: string) => {
      if (!user) throw new Error('Not authenticated');

      const handleOfflineDelete = async (): Promise<string> => {
        markSupabaseOffline();
        await enqueueSyncOperation({
          table: 'calendar_events',
          action: 'delete',
          recordId: id,
          userId: user.id,
        });
        patchEventCaches((prev) => prev.filter((ev) => ev.id !== id));
        return id;
      };

      if (isAppOffline()) return handleOfflineDelete();

      try {
        const { error } = await supabase
          .from('calendar_events')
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
        queryClient.invalidateQueries({ queryKey: ['calendar_events', user?.id] });
      }
    },
  });

  // Combine independent events + task scheduled dates + task deadlines into a unified view
  const unifiedItems: CalendarItem[] = [];

  // Active horizon for recurring events expansion: -6 months to +18 months
  const now = new Date();
  const windowStart = subMonths(now, 6);
  const windowEnd = addMonths(now, 18);

  (eventsQuery.data || []).forEach((ev) => {
    const timePart = !ev.is_all_day && ev.start_time.includes('T')
      ? ev.start_time.split('T')[1].substring(0, 5)
      : undefined;

    if (!ev.recurrence) {
      // Single one-time event
      const datePart = ev.start_time.split('T')[0];
      unifiedItems.push({
        id: `event-${ev.id}`,
        type: 'event',
        title: ev.title,
        description: ev.description,
        date: datePart,
        time: timePart,
        allDay: ev.is_all_day,
        rawEvent: ev,
      });
      return;
    }

    // Recurring events: Expand across active window
    const [origYear, origMonth, origDay] = ev.start_time.split('T')[0].split('-').map(Number);
    const origDate = new Date(origYear, origMonth - 1, origDay);

    const recurStart = ev.recurrence_start_date
      ? startOfDay(new Date(ev.recurrence_start_date))
      : startOfDay(origDate);
    const recurEnd = ev.recurrence_end_date ? endOfDay(new Date(ev.recurrence_end_date)) : null;

    if (ev.recurrence === 'yearly') {
      // Perfect for birthdays and anniversaries
      const startY = windowStart.getFullYear();
      const endY = windowEnd.getFullYear();
      for (let y = startY; y <= endY; y++) {
        const maxDays = getDaysInMonth(new Date(y, origMonth - 1, 1));
        const clampedDay = Math.min(origDay, maxDays);
        const occDate = new Date(y, origMonth - 1, clampedDay);
        if (
          occDate >= startOfDay(windowStart) &&
          occDate <= endOfDay(windowEnd) &&
          occDate >= recurStart &&
          (!recurEnd || occDate <= recurEnd)
        ) {
          unifiedItems.push({
            id: `event-${ev.id}-${y}`,
            type: 'event',
            title: ev.title,
            description: ev.description,
            date: format(occDate, 'yyyy-MM-dd'),
            time: timePart,
            allDay: ev.is_all_day,
            rawEvent: ev,
          });
        }
      }
    } else if (ev.recurrence === 'monthly') {
      let curr = new Date(windowStart.getFullYear(), windowStart.getMonth(), 1);
      const end = new Date(windowEnd.getFullYear(), windowEnd.getMonth(), 1);
      while (curr <= end) {
        const y = curr.getFullYear();
        const m = curr.getMonth();
        const maxDays = getDaysInMonth(new Date(y, m, 1));
        const clampedDay = Math.min(origDay, maxDays);
        const occDate = new Date(y, m, clampedDay);
        if (
          occDate >= startOfDay(windowStart) &&
          occDate <= endOfDay(windowEnd) &&
          occDate >= recurStart &&
          (!recurEnd || occDate <= recurEnd)
        ) {
          unifiedItems.push({
            id: `event-${ev.id}-${format(occDate, 'yyyy-MM')}`,
            type: 'event',
            title: ev.title,
            description: ev.description,
            date: format(occDate, 'yyyy-MM-dd'),
            time: timePart,
            allDay: ev.is_all_day,
            rawEvent: ev,
          });
        }
        curr = addMonths(curr, 1);
      }
    } else if (ev.recurrence === 'weekly') {
      let curr = origDate < recurStart ? recurStart : origDate;
      while (curr < startOfDay(windowStart)) {
        curr = addWeeks(curr, 1);
      }
      while (curr <= endOfDay(windowEnd)) {
        if (recurEnd && curr > recurEnd) break;
        if (curr >= recurStart) {
          unifiedItems.push({
            id: `event-${ev.id}-${format(curr, 'yyyy-MM-dd')}`,
            type: 'event',
            title: ev.title,
            description: ev.description,
            date: format(curr, 'yyyy-MM-dd'),
            time: timePart,
            allDay: ev.is_all_day,
            rawEvent: ev,
          });
        }
        curr = addWeeks(curr, 1);
      }
    } else if (ev.recurrence === 'daily') {
      const effectiveStart = origDate < recurStart ? recurStart : origDate;
      let curr = effectiveStart < startOfDay(windowStart) ? startOfDay(windowStart) : effectiveStart;
      while (curr <= endOfDay(windowEnd)) {
        if (recurEnd && curr > recurEnd) break;
        if (curr >= recurStart) {
          unifiedItems.push({
            id: `event-${ev.id}-${format(curr, 'yyyy-MM-dd')}`,
            type: 'event',
            title: ev.title,
            description: ev.description,
            date: format(curr, 'yyyy-MM-dd'),
            time: timePart,
            allDay: ev.is_all_day,
            rawEvent: ev,
          });
        }
        curr = addDays(curr, 1);
      }
    }
  });

  (tasksCalendarQuery.data || []).forEach((task) => {
    if (task.status === 'completed' || task.is_archived) return;

    if (task.scheduled_date) {
      unifiedItems.push({
        id: `task-sched-${task.id}`,
        type: 'task_scheduled',
        title: `Plan: ${task.title}`,
        description: task.description,
        date: task.scheduled_date,
        allDay: true,
        // Tasks NEVER have time in Calendar
        time: undefined,
        rawTask: task,
      });
    }

    if (task.due_date) {
      const datePart = task.due_date.split('T')[0];
      unifiedItems.push({
        id: `task-due-${task.id}`,
        type: 'task_deadline',
        title: `Due: ${task.title}`,
        description: task.description,
        date: datePart,
        allDay: true,
        // Tasks NEVER have time in Calendar
        time: undefined,
        rawTask: task,
      });
    }
  });

  return {
    events: eventsQuery.data || [],
    calendarTasks: tasksCalendarQuery.data || [],
    unifiedItems,
    isLoading: eventsQuery.isLoading || tasksCalendarQuery.isLoading,
    createEvent,
    updateEvent,
    deleteEvent,
  };
}
