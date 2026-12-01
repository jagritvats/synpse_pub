'use client';

import React, { createContext, useState, useContext, useEffect, ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { apiClient } from '@/lib/api-client';
import type { UserRole, UserStatus, UserPlan, PlanFeatures } from '@/lib/types';
import { storeAuthToken, clearStoredAuthToken } from '@/lib/offline-queue';
import { detectInferredLocation } from '@/lib/timezone';
import { GoogleOAuthProvider } from '@react-oauth/google';

interface ContextUser {
  id: string;
  username: string;
  name: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  plan: UserPlan;
  planFeatures?: PlanFeatures;
  authProvider?: 'local' | 'google';
  hasPassword?: boolean;
  emailVerified?: boolean;
  onboardingComplete?: boolean;
  globalPrompt?: string;
  createdAt?: string;
  updatedAt?: string;
}

interface AuthContextType {
  user: ContextUser | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  isAdmin: boolean;
  isApproved: boolean;
  isPending: boolean;
  isEmailVerified: boolean;
  login: (username: string, password: string) => Promise<void>;
  loginWithGoogle: (idToken: string) => Promise<void>;
  register: (username: string, name: string, email: string, password: string) => Promise<void>;
  logout: () => void;
  setUser: (user: ContextUser) => void;
  checkForExistingSession: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUser] = useState<ContextUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const router = useRouter();

  const isAdmin = user?.role === 'admin';
  const isApproved = user?.status === 'approved' || user?.role === 'admin';
  const isPending = user?.status === 'pending';
  const isEmailVerified = user?.emailVerified === true || user?.role === 'admin';

  /** Normalize _id → id for any backend response (safety fallback) */
  const normalizeUser = (raw: any): ContextUser => {
    const user = { ...raw };
    if (!user.id && user._id) {
      user.id = String(user._id);
      delete user._id;
    }
    delete user.password;
    return user as ContextUser;
  };

  const saveSession = (userData: any, authToken: string) => {
    const userToStore = normalizeUser(userData);

    localStorage.setItem('authToken', authToken);
    localStorage.setItem('userData', JSON.stringify(userToStore));
    document.cookie = `authToken=${authToken}; path=/; max-age=${24 * 60 * 60}; SameSite=Lax`;

    // Also store in IndexedDB for service worker access (Background Sync)
    storeAuthToken(authToken).catch(() => {});

    setUser(userToStore);
    setToken(authToken);
  };

  const clearSession = () => {
    localStorage.removeItem('authToken');
    localStorage.removeItem('userData');
    document.cookie = "authToken=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT";
    clearStoredAuthToken().catch(() => {});
    setUser(null);
    setToken(null);
  };

  const getRedirectPath = (userData: ContextUser): string => {
    // Admins bypass email verification
    if (userData.role !== 'admin' && !userData.emailVerified) {
      return '/verify';
    }
    if (userData.status === 'approved' || userData.role === 'admin') {
      // New users who haven't completed onboarding get the personality survey
      if (!userData.onboardingComplete) {
        return '/onboarding';
      }
      return '/chat';
    }
    // pending, rejected, suspended
    return '/pending-approval';
  };

  const checkForExistingSession = async () => {
    setIsLoading(true);
    try {
      const existingToken = localStorage.getItem('authToken');
      const storedUser = localStorage.getItem('userData');
      console.log('[Auth] checkForExistingSession: hasToken=', !!existingToken, 'hasUser=', !!storedUser);

      if (existingToken && storedUser) {
        const parsedUser = normalizeUser(JSON.parse(storedUser));
        setUser(parsedUser);
        setToken(existingToken);
        console.log('[Auth] Restored session from localStorage:', parsedUser.username, parsedUser.role, parsedUser.status);

        // Silently keep the backend's notion of the user's timezone fresh
        // (handles existing users and travel). Best-effort, non-blocking.
        apiClient('/user-state/inferred-location', {
          method: 'PUT',
          body: detectInferredLocation(),
        }).catch(() => {});

        // Verify with backend and refresh user data
        try {
          const verifiedUser = await apiClient<any>('/auth/me', { method: 'GET' });
          if (verifiedUser) {
            const fresh = normalizeUser(verifiedUser);
            setUser(fresh);
            localStorage.setItem('userData', JSON.stringify(fresh));
            console.log('[Auth] Verified with backend:', fresh.username, fresh.role, fresh.status);
          }
        } catch (verifyError: any) {
          console.error('[Auth] /auth/me verification failed:', verifyError.status, verifyError.message);
          // Only clear session on definitive auth failures (401)
          // Keep session on network errors or server errors so user isn't randomly logged out
          if (verifyError.status === 401) {
            clearSession();
          }
          // For other errors (network, 500, etc.), keep the localStorage session
        }
      } else {
        console.log('[Auth] No existing session found');
      }
    } catch (error) {
      console.error('[Auth] Error processing stored session:', error);
      clearSession();
    }

    setIsLoading(false);
  };

  useEffect(() => {
    checkForExistingSession();
  }, []);

  const login = async (username: string, password: string) => {
    setIsLoading(true);
    try {
        const data = await apiClient<{ user: ContextUser, accessToken: string }>('/auth/login', {
            method: 'POST',
            body: { username, password, clientType: 'web' },
            includeAuth: false,
        });

        if (!data || !data.user || !data.accessToken) {
            throw new Error('Invalid response from server');
        }

        saveSession(data.user, data.accessToken);
        toast.success('Login successful!');
        setIsLoading(false);
        router.push(getRedirectPath(data.user));
    } catch (error: any) {
        console.error("Login API call failed:", error);
        clearSession();
        toast.error(`Login failed: ${error.message || 'Please check credentials'}`);
        setIsLoading(false);
        throw error;
    }
  };

  const loginWithGoogle = async (token: string) => {
    setIsLoading(true);
    try {
      const data = await apiClient<{ user: ContextUser; accessToken: string }>('/auth/google', {
        method: 'POST',
        body: { token, clientType: 'web' },
        includeAuth: false,
      });

      if (!data || !data.user || !data.accessToken) {
        throw new Error('Invalid response from server');
      }

      saveSession(data.user, data.accessToken);
      toast.success('Signed in with Google!');
      setIsLoading(false);
      router.push(getRedirectPath(data.user));
    } catch (error: any) {
      console.error('Google sign-in failed:', error);
      clearSession();
      toast.error(`Google sign-in failed: ${error.message || 'Please try again'}`);
      setIsLoading(false);
      throw error;
    }
  };

  const register = async (username: string, name: string, email: string, password: string) => {
     setIsLoading(true);
     try {
         const data = await apiClient<{ user: ContextUser, accessToken: string }>('/auth/register', {
             method: 'POST',
             body: { username, name, email, password, clientType: 'web', inferredLocation: detectInferredLocation() },
             includeAuth: false,
         });

         if (!data || !data.user || !data.accessToken) {
            throw new Error('Invalid response from server');
         }

         saveSession(data.user, data.accessToken);

         if (data.user.status === 'approved' || data.user.role === 'admin') {
           toast.success('Registration successful!');
         } else {
           toast.success('Registration successful! Your account is pending admin approval.');
         }

         setIsLoading(false);
         router.push(getRedirectPath(data.user));
     } catch (error: any) {
         console.error("Register API call failed:", error);
         clearSession();
         toast.error(`Registration failed: ${error.message || 'Please try again'}`);
         setIsLoading(false);
         throw error;
     }
   };

  const updateUser = (updatedUser: ContextUser) => {
    setUser(updatedUser);
    localStorage.setItem('userData', JSON.stringify(updatedUser));
  };

  const logout = () => {
    apiClient('/auth/logout', {
      method: 'POST',
      body: { clientType: 'web' },
      includeAuth: false,
    }).catch(() => {}).finally(() => {
      clearSession();
      toast.info('You have been logged out.');
      router.push('/login');
    });
  };

  const googleClientId = process.env.NEXT_PUBLIC_GOOGLE_OAUTH_CLIENT_ID || '';

  const inner = (
    <AuthContext.Provider value={{
       user,
       token,
       isAuthenticated: !!user,
       isLoading,
       isAdmin,
       isApproved,
       isPending,
       isEmailVerified,
       login,
       loginWithGoogle,
       register,
       logout,
       setUser: updateUser,
       checkForExistingSession
       }}>
      {children}
    </AuthContext.Provider>
  );

  if (googleClientId) {
    return (
      <GoogleOAuthProvider clientId={googleClientId}>
        {inner}
      </GoogleOAuthProvider>
    );
  }

  return inner;
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
