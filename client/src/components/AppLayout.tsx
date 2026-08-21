import { Link, Outlet, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

export function AppLayout() {
  const { username, logout } = useAuth()
  const navigate = useNavigate()

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">Detection coverage estimator</div>
        {username ? (
          <div className="topbar-actions">
            <Link className="btn btn-ghost" to="/quote">
              Assess
            </Link>
            <Link className="btn btn-ghost" to="/history">
              History
            </Link>
            <Link className="btn btn-ghost" to="/pricing/1">
              Rates
            </Link>
            <span className="muted small">Signed in as {username}</span>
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
          </div>
        ) : null}
      </header>
      <main className="main">
        <Outlet />
      </main>
    </div>
  )
}
