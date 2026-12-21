import React, { createContext, useContext, useEffect, useState } from 'react';
import { User, Session } from '@supabase/supabase-js';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { Profile } from '@/types/database';
import {
  saveCachedAuth,
  loadCachedAuth,
  clearCachedAuth,
  isNetworkError,
  isAppOffline,
  markSupabaseOffline,
  markSupabaseOnline,
} from '@/lib/offlineSync';

interface AuthContextType {
  user: User | null;
  session: Session | null;
  profile: Profile | null;
  loading: boolean;
  isConfigured: boolean;
  signIn: (email: string, password: string) => Promise<{ error: Error | null }>;
  signUp: (email: string, password: string, fullName: string) => Promise<{ error: Error | null }>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initialCached = loadCachedAuth();
  const [user, setUser] = useState<User | null>(initialCached?.user ?? null);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(initialCached?.profile ?? null);
  const [loading, setLoading] = useState<boolean>(!initialCached);
  const isConfigured = isSupabaseConfigured();

  const fetchProfile = async (userId: string, activeUser?: User | null) => {
    if (isAppOffline()) return;
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .single();

      if (error && isNetworkError(error)) {
        markSupabaseOffline();
        return;
      }

      if (!error && data) {
        const fetchedProfile = data as Profile;
        setProfile(fetchedProfile);
        markSupabaseOnline();
        const u = activeUser || user;
        if (u) {
          saveCachedAuth(u, fetchedProfile);
        }
      }
    } catch (err) {
      if (isNetworkError(err)) {
        markSupabaseOffline();
      } else {
        console.error('Error fetching profile:', err);
      }
    }
  };

  const refreshProfile = async () => {
    if (user) {
      await fetchProfile(user.id, user);
    }
  };

  useEffect(() => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }

    // Check active session (with graceful offline fallback)
    supabase.auth
      .getSession()
      .then(({ data: { session }, error }) => {
        if (error && isNetworkError(error)) {
          markSupabaseOffline();
          setLoading(false);
          return;
        }

        if (session?.user) {
          setSession(session);
          setUser(session.user);
          saveCachedAuth(session.user, loadCachedAuth()?.profile ?? null);
          fetchProfile(session.user.id, session.user);
        } else if (!isAppOffline()) {
          // Only clear cached user if we're genuinely online and session is gone
          const cached = loadCachedAuth();
          if (!cached) {
            setSession(null);
            setUser(null);
          }
        }
        setLoading(false);
      })
      .catch((err) => {
        if (isNetworkError(err)) {
          markSupabaseOffline();
        }
        setLoading(false);
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (event === 'SIGNED_OUT') {
        clearCachedAuth();
        setSession(null);
        setUser(null);
        setProfile(null);
        setLoading(false);
        return;
      }

      if (session?.user) {
        setSession(session);
        setUser(session.user);
        saveCachedAuth(session.user, loadCachedAuth()?.profile ?? null);
        await fetchProfile(session.user.id, session.user);
      } else if (!isAppOffline()) {
        setSession(null);
        setUser(null);
        setProfile(null);
      }
      setLoading(false);
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [isConfigured]);

  const signIn = async (email: string, password: string) => {
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (!error && data.user) {
        markSupabaseOnline();
        saveCachedAuth(data.user, null);
      }
      return { error };
    } catch (err: any) {
      return { error: err };
    }
  };

  const signUp = async (email: string, password: string, fullName: string) => {
    try {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            full_name: fullName,
          },
        },
      });

      if (!error && data.user) {
        markSupabaseOnline();
        saveCachedAuth(data.user, null);
        // Seed initial default areas for new user
        try {
          await supabase.rpc('seed_initial_areas', { p_user_id: data.user.id });
        } catch (seedErr) {
          console.warn('Initial areas seed warning:', seedErr);
        }
      }

      return { error };
    } catch (err: any) {
      return { error: err };
    }
  };

  const signOut = async () => {
    clearCachedAuth();
    try {
      await supabase.auth.signOut();
    } catch {
      // Allow signing out cleanly even if offline
    }
    setUser(null);
    setSession(null);
    setProfile(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        profile,
        loading,
        isConfigured,
        signIn,
        signUp,
        signOut,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
