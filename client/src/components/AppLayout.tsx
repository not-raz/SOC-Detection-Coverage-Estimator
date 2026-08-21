import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { ThemeToggle } from './ThemeToggle'

export function AppLayout() {
  const { username, logout } = useAuth()
  const navigate = useNavigate()

  const cls = ({ isActive }: { isActive: boolean }) =>
    isActive ? 'navlink is-active' : 'navlink'

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">CyRay</span>
          Detection Coverage
        </div>
        <div className="topbar-actions">
          {username ? (
            <>
              <NavLink className={cls} to="/quote">
                Assess
              </NavLink>
              <NavLink className={cls} to="/history">
                History
              </NavLink>
              <NavLink className={cls} to="/pricing/1">
                Rates
              </NavLink>
            </>
          ) : null}
          <ThemeToggle />
          {username ? (
            <>
              <span className="whoami">{username}</span>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  logout()
                  navigate('/login', { replace: true })
                }}
              >
                Log out
              </button>
            </>
          ) : null}
        </div>
      </header>
      <main className="main">
        <Outlet />
      </main>
    </div>
  )
}
