import React, { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import './ArtistDashboard.css'
import axios from 'axios'
import { PlayIcon, UploadIcon, MusicNoteIcon } from '../../components/Icons'
import { MUSIC_API_BASE_URL } from '../../config/api'

export default function ArtistDashboard() {

    const navigate = useNavigate();

    const [ musics, setMusics ] = useState([]);
    const [ loading, setLoading ] = useState(true)
    const [ dashboardError, setDashboardError ] = useState('')
    const [ playlists, setPlaylists ] = useState([])

    useEffect(() => {
        setLoading(true)
        Promise.all([
            axios.get(`${MUSIC_API_BASE_URL}/api/music/artist-musics`, { withCredentials: true }),
            axios.get(`${MUSIC_API_BASE_URL}/api/music/playlist/artist`, { withCredentials: true })
        ])
            .then(([musicResponse, playlistResponse]) => {
                setMusics(musicResponse.data.musics.map(m => ({
                    id: m._id,
                    title: m.title,
                    artist: m.artist,
                    coverImageUrl: m.coverImageUrl,
                    musicUrl: m.musicUrl,
                    plays: m.plays || 0,
                    duration: m.duration || '3:00',
                    released: m.released ? new Date(m.released).toISOString().split('T')[ 0 ] : '2024-01-01'
                })));
                setPlaylists(playlistResponse.data.playlists.map(p => ({
                    id: p._id,
                    title: p.title,
                    artist: p.artist,
                    followers: p.followers || 0,
                    updated: p.updated ? `${Math.floor((Date.now() - new Date(p.updated).getTime()) / (1000 * 60 * 60 * 24))}d ago` : 'N/A',
                    musics: p.musics || []
                })));
            })
            .catch(() => setDashboardError('Unable to load dashboard data.'))
            .finally(() => setLoading(false))

    },[])

    const musicMap = Object.fromEntries(musics.map(m => [ m.id, m ]))

    return (
        <div className="artist-dashboard stack" style={{ gap: 'var(--space-8)' }}>
            <header className="dashboard-header surface">
                <div>
                    <p className="eyebrow">Artist Studio</p>
                    <h1 className="dash-title">Artist Dashboard</h1>
                    <p className="text-muted dash-sub">Manage your published catalog, artwork, and playlists</p>
                </div>
                <div className="dashboard-actions inline">
                    <button type="button" className="btn btn-primary" onClick={() => navigate('/artist/dashboard/upload-music')}>
                        <UploadIcon size={16} />
                        <span>Upload Track</span>
                    </button>
                </div>
            </header>

            {dashboardError && <div className="dashboard-error" role="alert">{dashboardError}</div>}
            {loading && <div className="dashboard-loading surface">Loading studio catalog…</div>}

            <section className="data-panels">
                <div className="panel surface">
                    <h3 className="panel-title">Total Plays</h3>
                    <p className="metric">{musics.reduce((a, t) => a + (t.plays || 0), 0).toLocaleString()}</p>
                </div>
                <div className="panel surface">
                    <h3 className="panel-title">Published Tracks</h3>
                    <p className="metric">{musics.length}</p>
                </div>
                <div className="panel surface">
                    <h3 className="panel-title">Playlists</h3>
                    <p className="metric">{playlists.length}</p>
                </div>
                <div className="panel surface">
                    <h3 className="panel-title">Followers</h3>
                    <p className="metric">{playlists.reduce((a, p) => a + (p.followers || 0), 0).toLocaleString()}</p>
                </div>
            </section>

            <div className="grid-sections">
                <section className="tracks-section surface">
                    <div className="section-head">
                        <h2 className="section-title">Your Tracks</h2>
                        <span className="pill">{musics.length} total</span>
                    </div>
                    {musics.length === 0 && !loading ? (
                        <div className="dashboard-empty">
                            <MusicNoteIcon size={20} />
                            <span>No tracks uploaded yet. Publish your first release.</span>
                        </div>
                    ) : (
                        <div className="table-wrapper">
                            <table className="data-table">
                                <thead>
                                    <tr>
                                        <th style={{ width: '44%' }}>Title</th>
                                        <th>Artist</th>
                                        <th>Plays</th>
                                        <th>Duration</th>
                                        <th></th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {musics.map(m => (
                                        <tr key={m.id}>
                                            <td className="title-cell">
                                                <div className="music-cell">
                                                    <img src={m.coverImageUrl} alt="" className="music-cover" />
                                                    <div className="music-meta">
                                                        <span className="music-title">{m.title}</span>
                                                        <span className="music-artist text-muted">{m.artist}</span>
                                                    </div>
                                                </div>
                                            </td>
                                            <td>{m.artist}</td>
                                            <td>{m.plays.toLocaleString()}</td>
                                            <td>{m.duration}</td>
                                            <td>
                                                <button
                                                    type="button"
                                                    className="btn btn-small btn-secondary"
                                                    onClick={() => navigate(`/music/${m.id}`, { state: { userSelected: true } })}
                                                >
                                                    <PlayIcon size={12} />
                                                    <span>Play</span>
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </section>

                <section className="playlists-section surface">
                    <div className="section-head">
                        <h2 className="section-title">Playlists</h2>
                        <span className="pill">{playlists.length}</span>
                    </div>
                    {playlists.length === 0 && !loading ? (
                        <div className="dashboard-empty">
                            <MusicNoteIcon size={18} />
                            <span>No playlists created yet.</span>
                        </div>
                    ) : (
                        <ul className="playlist-list">
                            {playlists.map(p => {
                                const resolvedMusics = p.musics.map(id => musicMap[ id ]).filter(Boolean)
                                return (
                                    <li key={p.id} className="playlist-item">
                                        <div className="playlist-top">
                                            <div className="playlist-cover-collage" aria-hidden>
                                                {resolvedMusics.slice(0, 4).map(m => (
                                                    <img key={m.id} src={m.coverImageUrl} alt="" />
                                                ))}
                                            </div>
                                            <div className="playlist-meta">
                                                <span className="playlist-name">{p.title}</span>
                                                <span className="playlist-updated text-muted">Updated {p.updated}</span>
                                            </div>
                                        </div>
                                        <div className="playlist-stats">
                                            <span>{resolvedMusics.length} musics</span>
                                            <span>{p.followers.toLocaleString()} followers</span>
                                        </div>
                                        <div className="playlist-music-thumbs">
                                            {resolvedMusics.slice(0, 6).map(m => (
                                                <div key={m.id} className="music-thumb" title={m.title}>
                                                    <img src={m.coverImageUrl} alt="" />
                                                    <span className="music-thumb-title">{m.title}</span>
                                                </div>
                                            ))}
                                        </div>
                                    </li>
                                )
                            })}
                        </ul>
                    )}
                </section>
            </div>
        </div>
    )
}
