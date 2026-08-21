import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { getStoredUsername, getToken, login as apiLogin, setSession } from '../api'

type AuthContextValue = {
  username: string | null
  /** Resolves on success, throws an ApiError with a message on failure. */
  login: (username: string, password: string) => Promise<void>
  logout: () => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  // A token without a username (or vice versa) is not a usable session.
  const [username, setUsername] = useState<string | null>(() =>
    getToken() ? getStoredUsername() : null,
  )

  const login = useCallback(async (user: string, password: string) => {
    const data = await apiLogin(user.trim(), password)
    setUsername(data.username)
  }, [])

  const logout = useCallback(() => {
    setSession(null, null)
    setUsername(null)
  }, [])

  const value = useMemo(() => ({ username, login, logout }), [username, login, logout])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components -- hook colocated with provider
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
