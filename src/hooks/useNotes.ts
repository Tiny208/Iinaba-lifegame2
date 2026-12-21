import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { Note, NoteType } from '@/types/database';
import {
  isAppOffline,
  isNetworkError,
  markSupabaseOffline,
  markSupabaseOnline,
  enqueueSyncOperation,
  generateLocalId,
} from '@/lib/offlineSync';

export function useNotes(filters?: {
  noteType?: NoteType;
  tag?: string;
  projectId?: string;
  areaId?: string;
}) {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const notesQueryKey = ['notes', user?.id, filters] as const;

  const patchNoteCaches = (updater: (prev: Note[]) => Note[]) => {
    if (!user) return;
    queryClient.setQueriesData<Note[]>({ queryKey: ['notes', user.id] }, (old) =>
      updater(Array.isArray(old) ? old : [])
    );
  };

  const notesQuery = useQuery({
    queryKey: notesQueryKey,
    queryFn: async (): Promise<Note[]> => {
      if (!user) return [];
      const cached = queryClient.getQueryData<Note[]>(notesQueryKey);
      if (isAppOffline()) return cached || [];

      try {
        let query = supabase
          .from('notes')
          .select('*, project:projects(*), area:areas(*)')
          .eq('user_id', user.id)
          .eq('is_archived', false)
          .order('updated_at', { ascending: false });

        if (filters?.noteType) {
          query = query.eq('note_type', filters.noteType);
        }
        if (filters?.projectId) {
          query = query.eq('project_id', filters.projectId);
        }
        if (filters?.areaId) {
          query = query.eq('area_id', filters.areaId);
        }
        if (filters?.tag) {
          query = query.contains('tags', [filters.tag]);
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
        return (data || []) as Note[];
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

  const createNote = useMutation({
    mutationFn: async (newNote: {
      title: string;
      content?: string;
      note_type?: NoteType;
      tags?: string[];
      project_id?: string | null;
      area_id?: string | null;
    }) => {
      if (!user) throw new Error('Not authenticated');
      const id = generateLocalId();
      const nowIso = new Date().toISOString();
      const payload = {
        id,
        user_id: user.id,
        title: newNote.title.trim() || 'Untitled Note',
        content: newNote.content || '',
        note_type: newNote.note_type || ('knowledge' as NoteType),
        tags: newNote.tags || [],
        project_id: newNote.project_id || null,
        area_id: newNote.area_id || null,
      };

      const handleOfflineCreate = async (): Promise<Note> => {
        markSupabaseOffline();
        const localNote: Note = {
          ...payload,
          is_archived: false,
          created_at: nowIso,
          updated_at: nowIso,
        };
        await enqueueSyncOperation({
          table: 'notes',
          action: 'insert',
          recordId: id,
          payload,
          userId: user.id,
        });
        patchNoteCaches((prev) => [localNote, ...prev.filter((n) => n.id !== id)]);
        queryClient.setQueryData(['note', user.id, id], localNote);
        return localNote;
      };

      if (isAppOffline()) return handleOfflineCreate();

      try {
        const { data, error } = await supabase
          .from('notes')
          .insert(payload)
          .select('*, project:projects(*), area:areas(*)')
          .single();

        if (error) {
          if (isNetworkError(error)) return handleOfflineCreate();
          throw error;
        }
        markSupabaseOnline();
        return data as Note;
      } catch (err) {
        if (isNetworkError(err)) return handleOfflineCreate();
        throw err;
      }
    },
    onSuccess: () => {
      if (!isAppOffline()) {
        queryClient.invalidateQueries({ queryKey: ['notes', user?.id] });
      }
    },
  });

  const updateNote = useMutation({
    mutationFn: async ({ id, ...updates }: Partial<Note> & { id: string }) => {
      if (!user) throw new Error('Not authenticated');

      const handleOfflineUpdate = async (): Promise<Note> => {
        markSupabaseOffline();
        await enqueueSyncOperation({
          table: 'notes',
          action: 'update',
          recordId: id,
          payload: updates,
          userId: user.id,
        });
        const nowIso = new Date().toISOString();
        let updated: Note | undefined;
        patchNoteCaches((prev) =>
          prev.map((n) => {
            if (n.id === id) {
              updated = { ...n, ...updates, updated_at: nowIso };
              return updated;
            }
            return n;
          })
        );
        if (updated) {
          queryClient.setQueryData(['note', user.id, id], updated);
        }
        return updated as Note;
      };

      if (isAppOffline()) return handleOfflineUpdate();

      try {
        const { data, error } = await supabase
          .from('notes')
          .update(updates)
          .eq('id', id)
          .eq('user_id', user.id)
          .select('*, project:projects(*), area:areas(*)')
          .single();

        if (error) {
          if (isNetworkError(error)) return handleOfflineUpdate();
          throw error;
        }
        markSupabaseOnline();
        return data as Note;
      } catch (err) {
        if (isNetworkError(err)) return handleOfflineUpdate();
        throw err;
      }
    },
    onSuccess: (data) => {
      if (!isAppOffline()) {
        queryClient.invalidateQueries({ queryKey: ['notes', user?.id] });
        if (data?.id) {
          queryClient.invalidateQueries({ queryKey: ['note', user?.id, data.id] });
        }
      }
    },
  });

  const deleteNote = useMutation({
    mutationFn: async (id: string) => {
      if (!user) throw new Error('Not authenticated');

      const handleOfflineDelete = async (): Promise<string> => {
        markSupabaseOffline();
        await enqueueSyncOperation({
          table: 'notes',
          action: 'delete',
          recordId: id,
          userId: user.id,
        });
        patchNoteCaches((prev) => prev.filter((n) => n.id !== id));
        return id;
      };

      if (isAppOffline()) return handleOfflineDelete();

      try {
        const { error } = await supabase
          .from('notes')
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
        queryClient.invalidateQueries({ queryKey: ['notes', user?.id] });
        queryClient.invalidateQueries({ queryKey: ['note_links', user?.id] });
      }
    },
  });

  return {
    notes: notesQuery.data || [],
    isLoading: notesQuery.isLoading,
    error: notesQuery.error,
    createNote,
    updateNote,
    deleteNote,
  };
}

export function useNote(noteId: string | undefined) {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const noteQueryKey = ['note', user?.id, noteId] as const;

  return useQuery({
    queryKey: noteQueryKey,
    queryFn: async (): Promise<Note | null> => {
      if (!user || !noteId) return null;
      const cached =
        queryClient.getQueryData<Note | null>(noteQueryKey) ||
        queryClient
          .getQueriesData<Note[]>({ queryKey: ['notes', user.id] })
          .flatMap(([, list]) => list || [])
          .find((n) => n.id === noteId) ||
        null;

      if (isAppOffline()) return cached;

      try {
        const { data, error } = await supabase
          .from('notes')
          .select('*, project:projects(*), area:areas(*)')
          .eq('id', noteId)
          .eq('user_id', user.id)
          .single();

        if (error) {
          if (isNetworkError(error)) {
            markSupabaseOffline();
            return cached;
          }
          throw error;
        }
        markSupabaseOnline();
        return data as Note;
      } catch (err) {
        if (isNetworkError(err)) {
          markSupabaseOffline();
          return cached;
        }
        throw err;
      }
    },
    enabled: !!user && !!noteId,
  });
}
