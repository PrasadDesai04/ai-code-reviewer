import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  ApiClientError,
  fetchCurrentUser,
  loginAccount,
  registerAccount,
} from '../lib/api';
import { clearAccessToken, getAccessToken, setAccessToken } from '../lib/storage';
import type { User } from '../types/api';

interface AuthContextValue {
  user: User | null;
  isBootstrapping: boolean;
  sessionNotice: string | null;
  clearSessionNotice: () => void;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, name?: string) => Promise<void>;
  logout: (notice?: string) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isBootstrapping, setIsBootstrapping] = useState<boolean>(true);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  const logout = useCallback((notice?: string) => {
    clearAccessToken();
    setUser(null);
    if (notice) {
      setSessionNotice(notice);
    }
  }, []);

  useEffect(() => {
    let active = true;

    async function bootstrapSession(): Promise<void> {
      const token = getAccessToken();
      if (!token) {
        if (active) {
          setIsBootstrapping(false);
        }
        return;
      }

      try {
        const { user: currentUser } = await fetchCurrentUser();
        if (active) {
          setUser(currentUser);
        }
      } catch (error) {
        if (active) {
          if (error instanceof ApiClientError && error.status === 401) {
            clearAccessToken();
            setUser(null);
            setSessionNotice('Your session expired. Please sign in again.');
          } else {
            // Keep token if backend is temporarily unreachable; user can retry
            setUser(null);
          }
        }
      } finally {
        if (active) {
          setIsBootstrapping(false);
        }
      }
    }

    void bootstrapSession();

    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const result = await loginAccount({ email, password });
    setAccessToken(result.accessToken);
    setSessionNotice(null);
    setUser(result.user);
  }, []);

  const register = useCallback(async (email: string, password: string, name?: string) => {
    const trimmedName = name?.trim();
    const result = await registerAccount({
      email,
      password,
      ...(trimmedName ? { name: trimmedName } : {}),
    });
    setAccessToken(result.accessToken);
    setSessionNotice(null);
    setUser(result.user);
  }, []);

  const clearSessionNotice = useCallback(() => {
    setSessionNotice(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        isBootstrapping,
        sessionNotice,
        clearSessionNotice,
        login,
        register,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return ctx;
}
