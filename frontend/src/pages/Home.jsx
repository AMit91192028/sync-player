import React, { useEffect, useState } from 'react'
import './Home.css'
import { useNavigate } from 'react-router-dom'
import axios from 'axios'
import { useSync } from '../context/syncContext'
import FollowerChoiceModal from '../components/FollowerChoiceModal'
import { PlayIcon, SearchIcon, SyncDevicesIcon, MusicNoteIcon } from '../components/Icons'

const MUSIC_API_BASE = import.meta.env.VITE_MUSIC_URL || 'http://localhost:3002'

export default function Home() {
  const navigate = useNavigate();
  const {
    deviceId,
    syncEnabled,
    role,
    devices,
    playbackState,
    updateSyncPreference,
    requestLeadership
  } = useSync();

  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [pendingTrack, setPendingTrack] = useState(null)
  const [choiceBusy, setChoiceBusy] = useState(false)

  const [ musics, setMusics ] = useState([])
  const [ playlists, setPlaylists ] = useState([])

  useEffect(() => {
    setLoading(true)
    Promise.all([
      axios.get(`${MUSIC_API_BASE}/api/music`, { withCredentials: true }),
      axios.get(`${MUSIC_API_BASE}/api/music/playlist`, { withCredentials: true })
    ])
      .then(([musicResponse, playlistResponse]) => {
        setMusics(musicResponse.data.musics.map(m => ({
          id: m._id,
          title: m.title,
          artist: m.artist,
          coverImageUrl: m.coverImageUrl,
          musicUrl: m.musicUrl,
        })))
        setPlaylists(playlistResponse.data.playlists.map(p => ({
          id: p._id,
          title: p.title,
          count: p.musics.length
        })))
      })
      .catch(() => setError('We couldn’t load your music. Please try again.'))
      .finally(() => setLoading(false))

  }, [])

  const visibleMusics = musics.filter(m =>
    `${m.title} ${m.artist}`.toLowerCase().includes(search.toLowerCase())
  )

  const onlineDevicesCount = devices.filter(d => d.connectionStatus === 'online').length
  const effectiveRole = syncEnabled ? role : 'INDEPENDENT'

  function openTrack(track) {
    const hasOtherLeader = Boolean(
      syncEnabled
      && role === 'FOLLOWER'
      && playbackState?.leaderDeviceId
      && playbackState.leaderDeviceId !== deviceId
    )
    if (hasOtherLeader) {
      setPendingTrack(track)
      return
    }
    navigate(`/music/${track.id}`, {
      state: { userSelected: true, queue: visibleMusics.map(item => item.id) }
    })
  }

  async function handleListenIndependently() {
    if (!pendingTrack) return
    setChoiceBusy(true)
    await updateSyncPreference(false)
    const target = pendingTrack
    setPendingTrack(null)
    setChoiceBusy(false)
    navigate(`/music/${target.id}`, {
      state: { userSelected: true, queue: visibleMusics.map(item => item.id) }
    })
  }

  async function handleBecomeLeader() {
    if (!pendingTrack) return
    setChoiceBusy(true)
    const res = await requestLeadership()
    setChoiceBusy(false)
    if (res?.ok) {
      const target = pendingTrack
      setPendingTrack(null)
      navigate(`/music/${target.id}`, {
        state: { userSelected: true, queue: visibleMusics.map(item => item.id) }
      })
    }
  }

  return (
    <div className="home-page stack" style={{ gap: 'var(--space-8)' }}>
      <header className="home-hero">
        <div className="home-hero-copy">
          <div className="home-hero-badges">
            <span className="eyebrow">Your daily soundtrack</span>
            <span className="hero-sync-chip">
              <SyncDevicesIcon size={14} />
              <span>{onlineDevicesCount || 1} online · {effectiveRole}</span>
            </span>
          </div>
          <h1 className="home-title">Discover music</h1>
          <p className="home-tag">Stream crystal-clear audio and keep every connected device effortlessly in sync.</p>
        </div>

        <div className="home-hero-actions">
          <label className="search-box">
            <SearchIcon size={17} />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search songs or artists"
              aria-label="Search songs or artists"
            />
          </label>
          {playbackState?.songId && (
            <button
              type="button"
              className="btn btn-primary btn-small"
              onClick={() => navigate(`/music/${playbackState.songId}`)}
            >
              <PlayIcon size={14} />
              <span>Resume Session</span>
            </button>
          )}
        </div>
      </header>

      {error && <div className="error-banner" role="alert">{error}</div>}
      {loading && <div className="loading-state surface">Loading your library…</div>}

      <section className="home-section">
        <div className="section-head">
          <div>
            <h2 className="section-title">Playlists</h2>
            <p className="text-muted section-sub">Curated collections from independent artists</p>
          </div>
        </div>
        {playlists.length === 0 && !loading ? (
          <div className="empty-state surface">
            <MusicNoteIcon size={20} />
            <span>No playlists published yet.</span>
          </div>
        ) : (
          <div className="playlist-grid">
            {playlists.map((p, idx) => (
              <div key={p.id} className="playlist-card surface" tabIndex={0}>
                <div className={`playlist-art playlist-art-${idx % 4}`} aria-hidden="true">
                  <MusicNoteIcon size={24} />
                </div>
                <div className="playlist-info">
                  <h3 className="playlist-title" title={p.title}>{p.title}</h3>
                  <p className="playlist-meta text-muted">{p.count} {p.count === 1 ? 'track' : 'tracks'}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="home-section">
        <div className="section-head">
          <div>
            <h2 className="section-title">Tracks</h2>
            <p className="text-muted section-sub">{visibleMusics.length} {visibleMusics.length === 1 ? 'song' : 'songs'} ready to stream</p>
          </div>
        </div>
        {visibleMusics.length === 0 && !loading ? (
          <div className="empty-state surface">
            <SearchIcon size={18} />
            <span>No matching tracks found{search ? ` for "${search}"` : ''}.</span>
          </div>
        ) : (
          <div className="music-grid">
            {visibleMusics.map(m => {
              const isActive = playbackState?.songId === m.id
              return (
                <button
                  type="button"
                  onClick={() => openTrack(m)}
                  key={m.id}
                  className={`music-card ${isActive ? 'is-active' : ''}`}
                >
                  <div className="music-cover-wrap">
                    <img src={m.coverImageUrl} alt="" className="music-cover" />
                    <div className="music-cover-overlay" />
                    {isActive && playbackState?.status === 'PLAYING' ? (
                      <span className="play-badge active" aria-label="Playing">
                        <span className="eq-bars" aria-hidden="true"><i /><i /><i /></span>
                      </span>
                    ) : (
                      <span className="play-badge" aria-hidden="true">
                        <PlayIcon size={18} />
                      </span>
                    )}
                  </div>
                  <div className="music-info">
                    <h3 className="music-title" title={m.title}>{m.title}</h3>
                    <p className="music-artist text-muted" title={m.artist}>{m.artist}</p>
                  </div>
                </button>
              )
            })}
          </div>
        )}
      </section>

      <FollowerChoiceModal
        open={Boolean(pendingTrack)}
        actionLabel={pendingTrack ? `play "${pendingTrack.title}"` : 'play another song'}
        busy={choiceBusy}
        onListenIndependently={handleListenIndependently}
        onBecomeLeader={handleBecomeLeader}
        onCancel={() => setPendingTrack(null)}
      />
    </div>
  )
}
