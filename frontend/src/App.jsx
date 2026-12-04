import { Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom'
import './App.css'
import { useState, useEffect } from 'react'
import axios from 'axios'
import Home from './pages/Home'
import Register from './pages/Register'
import Login from './pages/Login'
import ArtistDashboard from './pages/artist/ArtistDashboard'
import UploadMusic from './pages/artist/UploadMusic'
import MusicPlayer from './pages/music/MusicPlayer'
import { SyncProvider } from './context/SyncProvider'
import { useSync } from './context/syncContext'
import { AUTH_API_BASE_URL } from './config/api'
import {
  DiscoverIcon,
  DashboardIcon,
  UploadIcon,
  LogoutIcon,
  MusicNoteIcon,
  SyncDevicesIcon
} from './components/Icons'

function AppShell({ user, setUser }) {
  const navigate = useNavigate()
  const location = useLocation()
  const { socketConnected, role, syncEnabled, devices, playbackState } = useSync()
  const [ logoutError, setLogoutError ] = useState('')
  const [ loggingOut, setLoggingOut ] = useState(false)

  async function handleLogout() {
    setLoggingOut(true)
    setLogoutError('')

    try {
      await axios.post(`${AUTH_API_BASE_URL}/api/auth/logout`, {}, { withCredentials: true })
      setUser(null)
      navigate('/login', { replace: true })
    } catch (error) {
      setLogoutError(error.response?.data?.message || 'Unable to sign out. Please try again.')
    } finally {
      setLoggingOut(false)
    }
  }

  const onlineDevicesCount = devices.filter(d => d.connectionStatus === 'online').length
  const effectiveRole = syncEnabled ? role : 'INDEPENDENT'
  const showActiveSyncShortcut = Boolean(
    playbackState?.songId && !location.pathname.startsWith('/music/')
  )

  return (
    <div className={user ? 'app-shell' : 'auth-shell'}>
      {user && (
        <aside className="sidebar">
          <button
            className="brand"
            type="button"
            onClick={() => navigate(user.role === 'artist' ? '/artist/dashboard' : '/')}
            aria-label="Piper home"
          >
            <span className="brand-mark">
              <MusicNoteIcon size={18} />
            </span>
            <span className="brand-copy">
              <strong>Piper</strong>
              <small>SyncPlay</small>
            </span>
          </button>

          <nav className="sidebar-nav" aria-label="Primary navigation">
            <span className="sidebar-section-label">Library</span>
            {user.role === 'artist' ? (
              <>
                <button
                  type="button"
                  className={location.pathname === '/artist/dashboard' ? 'active' : ''}
                  onClick={() => navigate('/artist/dashboard')}
                >
                  <DashboardIcon size={18} />
                  <span>Dashboard</span>
                </button>
                <button
                  type="button"
                  className={location.pathname === '/artist/dashboard/upload-music' ? 'active' : ''}
                  onClick={() => navigate('/artist/dashboard/upload-music')}
                >
                  <UploadIcon size={18} />
                  <span>Upload music</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                className={location.pathname === '/' ? 'active' : ''}
                onClick={() => navigate('/')}
              >
                <DiscoverIcon size={18} />
                <span>Discover</span>
              </button>
            )}
          </nav>

          {showActiveSyncShortcut && (
            <button
              type="button"
              className="sidebar-now-syncing"
              onClick={() => navigate(`/music/${playbackState.songId}`)}
            >
              <span className="eq-bars" aria-hidden="true">
                <i /><i /><i />
              </span>
              <span className="sidebar-now-copy">
                <strong>Session active</strong>
                <small>Return to player</small>
              </span>
            </button>
          )}

          <div className="sidebar-footer">
            <div className="sync-mini-card">
              <div className="sync-mini-row">
                <span className="inline">
                  <SyncDevicesIcon size={14} />
                  <span>{onlineDevicesCount || (socketConnected ? 1 : 0)} device{onlineDevicesCount === 1 ? '' : 's'}</span>
                </span>
                <span className={`pill ${
                  effectiveRole === 'LEADER'
                    ? 'pill-leader'
                    : effectiveRole === 'FOLLOWER'
                      ? 'pill-follower'
                      : 'pill-independent'
                }`}>
                  {effectiveRole}
                </span>
              </div>
            </div>

            <div className="account-badge">
              <span className="avatar">{(user.fullname?.firstName?.[0] || 'U').toUpperCase()}</span>
              <div>
                <strong>{user.fullname?.firstName || 'Listener'}</strong>
                <span className={socketConnected ? 'presence online' : 'presence'}>
                  <i className="presence-dot" />
                  {socketConnected ? 'Connected' : 'Connecting…'}
                </span>
              </div>
            </div>

            <button className="logout-button" type="button" onClick={handleLogout} disabled={loggingOut}>
              <LogoutIcon size={18} />
              <span>{loggingOut ? 'Signing out…' : 'Sign out'}</span>
            </button>
            {logoutError && <p className="app-logout-error" role="alert">{logoutError}</p>}
          </div>
        </aside>
      )}
      <main className={user ? 'app-content' : 'auth-content'}>
        <Routes>
          <Route path="/" element={user ? user.role === 'artist' ? <Navigate to="/artist/dashboard" replace /> : <Home /> : <Navigate to="/login" replace />} />
          <Route path="/register" element={user ? <Navigate to="/" replace /> : <Register onAuthenticated={setUser} />} />
          <Route path="/login" element={user ? <Navigate to="/" replace /> : <Login onAuthenticated={setUser} />} />
          <Route path="/artist/dashboard" element={user?.role === 'artist' ? <ArtistDashboard /> : <Navigate to={user ? '/' : '/login'} replace />} />
          <Route path="/artist/dashboard/upload-music" element={user?.role === 'artist' ? <UploadMusic /> : <Navigate to={user ? '/' : '/login'} replace />} />
          <Route path="/music/:id" element={user ? <MusicPlayer /> : <Navigate to="/login" replace />} />
          <Route path="*" element={<Navigate to={user ? '/' : '/login'} replace />} />
        </Routes>
      </main>
    </div>
  )
}

function App() {
  const [ user, setUser ] = useState(null)
  const [ authLoading, setAuthLoading ] = useState(true)

  useEffect(() => {
    axios.get(`${AUTH_API_BASE_URL}/api/auth/me`, { withCredentials: true })
      .then(response => setUser(response.data.user))
      .catch(() => setUser(null))
      .finally(() => setAuthLoading(false))
  }, [])

  if (authLoading) return null

  return (
    <SyncProvider user={user}>
      <AppShell user={user} setUser={setUser} />
    </SyncProvider>
  )
}

export default App
