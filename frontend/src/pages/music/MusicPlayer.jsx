import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react'
import { useParams, useNavigate, useLocation } from 'react-router-dom'
import './MusicPlayer.css'
import axios from 'axios'
import { useSync } from '../../context/syncContext'
import FollowerChoiceModal from '../../components/FollowerChoiceModal'
import {
  ArrowLeftIcon,
  PlayIcon,
  PauseIcon,
  PrevIcon,
  NextIcon,
  Rewind10Icon,
  Forward10Icon,
  VolumeIcon,
  SyncDevicesIcon,
  CrownIcon,
  MusicNoteIcon
} from '../../components/Icons'

const MUSIC_API_BASE = import.meta.env.VITE_MUSIC_URL || 'http://localhost:3002'
const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2]

export default function MusicPlayer() {
  const { id } = useParams()
  const navigate = useNavigate()
  const location = useLocation()

  const {
    deviceId,
    syncEnabled,
    role,
    syncStatus,
    setSyncStatus,
    devices,
    playbackState,
    leaderLostInfo,
    getEstimatedServerNow,
    sendCommand,
    updateSyncPreference,
    requestLeadership,
    sendSyncAck
  } = useSync()

  const [track, setTrack] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [isPlaying, setIsPlaying] = useState(false)
  const [isBuffering, setIsBuffering] = useState(false)
  const [autoplayBlocked, setAutoplayBlocked] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [volume, setVolume] = useState(0.9)
  const [lastNonZeroVolume, setLastNonZeroVolume] = useState(0.9)
  const [playbackRate, setPlaybackRate] = useState(1)
  const [catalogQueue, setCatalogQueue] = useState(() => location.state?.queue || [])
  const [catalogTracks, setCatalogTracks] = useState([])
  const [pendingAction, setPendingAction] = useState(null)
  const [choiceBusy, setChoiceBusy] = useState(false)

  const audioRef = useRef(null)
  const progressRef = useRef(null)
  const animationRef = useRef(null)
  const scheduledTimerRef = useRef(null)
  const urlRetriedRef = useRef(false)
  const userIntentTrackRef = useRef(location.state?.userSelected ? id : null)
  const pendingQueueRef = useRef(location.state?.queue || null)

  useEffect(() => {
    if (location.state?.userSelected) {
      userIntentTrackRef.current = id
      if (Array.isArray(location.state?.queue) && location.state.queue.length > 0) {
        pendingQueueRef.current = location.state.queue
        setCatalogQueue(location.state.queue)
      }
      navigate(location.pathname, { replace: true, state: null })
    }
  }, [id, location.pathname, location.state, navigate])

  const formatTime = useCallback((s) => {
    if (!Number.isFinite(s) || s < 0) return '0:00'
    const mins = Math.floor(s / 60)
    const secs = Math.floor(s % 60).toString().padStart(2, '0')
    return `${mins}:${secs}`
  }, [])

  const whilePlaying = useCallback(() => {
    if (!audioRef.current) return
    setCurrentTime(audioRef.current.currentTime)
    if (!audioRef.current.paused) {
      animationRef.current = requestAnimationFrame(whilePlaying)
    }
  }, [])

  const computeExpectedPositionSec = useCallback((state) => {
    if (!state) return 0
    if (state.status !== 'PLAYING') {
      return Math.max(0, (state.positionMs || 0) / 1000)
    }
    const serverNow = getEstimatedServerNow()
    const anchor = state.scheduledStartTime && state.scheduledStartTime > state.serverTimestamp
      ? state.scheduledStartTime
      : state.serverTimestamp
    const elapsedMs = serverNow > anchor ? serverNow - anchor : 0
    return Math.max(0, ((state.positionMs || 0) + elapsedMs) / 1000)
  }, [getEstimatedServerNow])

  const safePlayAudio = useCallback(() => {
    const audio = audioRef.current
    if (!audio) return
    audio.play()
      .then(() => {
        setAutoplayBlocked(false)
        setIsPlaying(true)
        cancelAnimationFrame(animationRef.current)
        animationRef.current = requestAnimationFrame(whilePlaying)
      })
      .catch(() => {
        setAutoplayBlocked(true)
        setIsPlaying(false)
        setSyncStatus('Waiting for audio permission')
        sendSyncAck('AUTOPLAY_BLOCKED', 0)
      })
  }, [sendSyncAck, setSyncStatus, whilePlaying])

  const applyPlaybackToAudio = useCallback((state) => {
    const audio = audioRef.current
    if (!audio || !state || !syncEnabled) return
    if (state.songId && state.songId !== id) return

    clearTimeout(scheduledTimerRef.current)

    const targetSec = computeExpectedPositionSec(state)
    const driftThreshold = role === 'LEADER' ? 1.2 : 0.35
    if (Number.isFinite(targetSec) && Math.abs(audio.currentTime - targetSec) > driftThreshold) {
      audio.currentTime = targetSec
      setCurrentTime(targetSec)
    }

    if (state.status === 'PLAYING') {
      const serverNow = getEstimatedServerNow()
      const delayMs = state.scheduledStartTime ? state.scheduledStartTime - serverNow : 0
      if (delayMs > 25 && delayMs < 3000 && role === 'FOLLOWER') {
        audio.pause()
        setIsPlaying(false)
        scheduledTimerRef.current = setTimeout(() => {
          if (!audioRef.current) return
          const startPos = computeExpectedPositionSec(state)
          if (Math.abs(audioRef.current.currentTime - startPos) > 0.25) {
            audioRef.current.currentTime = startPos
          }
          safePlayAudio()
        }, delayMs)
      } else {
        safePlayAudio()
      }
      sendSyncAck('PLAYING', (audio.currentTime - targetSec) * 1000)
    } else {
      audio.pause()
      setIsPlaying(false)
      cancelAnimationFrame(animationRef.current)
      sendSyncAck('PAUSED', 0)
    }
  }, [computeExpectedPositionSec, getEstimatedServerNow, id, role, safePlayAudio, sendSyncAck, syncEnabled])

  const fetchTrackDetails = useCallback(async () => {
    try {
      setLoadError('')
      const res = await axios.get(`${MUSIC_API_BASE}/api/music/get-details/${id}`, { withCredentials: true })
      setTrack(res.data.music)
    } catch (err) {
      const message = err.response?.data?.message || 'Unable to load track.'
      setLoadError(message)
      sendSyncAck('ERROR', 0)
    }
  }, [id, sendSyncAck])

  useEffect(() => {
    setTrack(null)
    setCurrentTime(0)
    setDuration(0)
    setAutoplayBlocked(false)
    urlRetriedRef.current = false
    fetchTrackDetails()
  }, [fetchTrackDetails])

  useEffect(() => {
    axios.get(`${MUSIC_API_BASE}/api/music?limit=50`, { withCredentials: true })
      .then((res) => {
        const list = res.data?.musics || []
        setCatalogTracks(list)
        if (catalogQueue.length === 0 && list.length > 0) {
          setCatalogQueue(list.map((m) => m._id))
        }
      })
      .catch(() => {})
  }, [catalogQueue.length])

  const activeQueue = useMemo(() => {
    return playbackState?.queue?.length > 0 ? playbackState.queue : catalogQueue
  }, [playbackState?.queue, catalogQueue])

  const trackLookup = useMemo(() => {
    const map = new Map()
    for (const item of catalogTracks) {
      map.set(item._id, item)
    }
    if (track?._id) {
      map.set(track._id, track)
    }
    return map
  }, [catalogTracks, track])

  async function handleLoadedMetadata() {
    const audio = audioRef.current
    if (!audio) return
    if (audio.duration) setDuration(audio.duration)
    audio.volume = volume
    audio.playbackRate = playbackRate

    const isUserSelected = userIntentTrackRef.current === id
    userIntentTrackRef.current = null

    if (isUserSelected) {
      if (!syncEnabled) {
        safePlayAudio()
        return
      }
      if (role === 'LEADER' || !playbackState?.leaderDeviceId) {
        const queueToSend = pendingQueueRef.current || activeQueue
        pendingQueueRef.current = null
        if (Array.isArray(queueToSend) && queueToSend.length > 0) {
          await sendCommand('QUEUE_UPDATE', { queue: queueToSend })
        }
        await sendCommand('PLAY', { songId: id, musicId: id, positionMs: 0 })
        safePlayAudio()
        return
      }
    }

    if (syncEnabled && playbackState && playbackState.songId === id) {
      applyPlaybackToAudio(playbackState)
    } else if (!syncEnabled) {
      safePlayAudio()
    }
  }

  useEffect(() => {
    if (!track || !syncEnabled || !playbackState) return
    if (playbackState.songId && playbackState.songId !== id) return
    applyPlaybackToAudio(playbackState)
  }, [track, syncEnabled, playbackState, id, applyPlaybackToAudio])

  useEffect(() => {
    const audioEl = audioRef.current
    if (!syncEnabled || role !== 'FOLLOWER' || playbackState?.status !== 'PLAYING' || playbackState?.songId !== id) {
      if (audioEl) audioEl.playbackRate = playbackRate
      return
    }

    const driftInterval = setInterval(() => {
      const audio = audioRef.current
      if (!audio || audio.paused || !track) return
      const expectedSec = computeExpectedPositionSec(playbackState)
      const driftMs = (audio.currentTime - expectedSec) * 1000
      const absDrift = Math.abs(driftMs)

      if (absDrift <= 80) {
        if (audio.playbackRate !== playbackRate) audio.playbackRate = playbackRate
      } else if (absDrift <= 500) {
        audio.playbackRate = driftMs > 0 ? Math.max(0.5, playbackRate * 0.96) : Math.min(2, playbackRate * 1.04)
      } else {
        audio.playbackRate = playbackRate
        audio.currentTime = expectedSec
      }
      sendSyncAck('PLAYING', driftMs)
    }, 1000)

    return () => {
      clearInterval(driftInterval)
      if (audioEl) audioEl.playbackRate = playbackRate
    }
  }, [syncEnabled, role, playbackState, id, track, playbackRate, computeExpectedPositionSec, sendSyncAck])

  useEffect(() => {
    return () => {
      cancelAnimationFrame(animationRef.current)
      clearTimeout(scheduledTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume
  }, [volume])

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = playbackRate
  }, [playbackRate])

  function guardFollowerAction(actionLabel, executeFn) {
    if (syncEnabled && role === 'FOLLOWER' && playbackState?.leaderDeviceId && playbackState.leaderDeviceId !== deviceId) {
      setPendingAction({ label: actionLabel, execute: executeFn })
      return true
    }
    return false
  }

  async function executeTogglePlay() {
    const audio = audioRef.current
    if (!audio) return
    if (isPlaying) {
      audio.pause()
      setIsPlaying(false)
      cancelAnimationFrame(animationRef.current)
      if (syncEnabled) {
        await sendCommand('PAUSE', { positionMs: Math.round(audio.currentTime * 1000) })
      }
    } else {
      safePlayAudio()
      if (syncEnabled) {
        await sendCommand('RESUME', { songId: id, positionMs: Math.round(audio.currentTime * 1000) })
      }
    }
  }

  function togglePlay() {
    if (guardFollowerAction(isPlaying ? 'pause playback' : 'resume playback', executeTogglePlay)) return
    executeTogglePlay()
  }

  async function executeSeek(targetSec) {
    const audio = audioRef.current
    if (!audio) return
    const clamped = Math.min(Math.max(0, targetSec), duration || targetSec)
    audio.currentTime = clamped
    setCurrentTime(clamped)
    if (syncEnabled) {
      await sendCommand('SEEK', { positionMs: Math.round(clamped * 1000) })
    }
  }

  function handleProgressChange(e) {
    const val = Number(e.target.value)
    if (guardFollowerAction('seek playback', () => executeSeek(val))) return
    executeSeek(val)
  }

  function skip(delta) {
    if (!audioRef.current) return
    const targetSec = audioRef.current.currentTime + delta
    if (guardFollowerAction('skip playback', () => executeSeek(targetSec))) return
    executeSeek(targetSec)
  }

  async function executeSelectTrack(songId) {
    if (!songId || songId === id) return
    if (syncEnabled) {
      await sendCommand('PLAY', { songId, musicId: songId, positionMs: 0 })
      navigate(`/music/${songId}`, { replace: true })
    } else {
      navigate(`/music/${songId}`, { replace: true, state: { userSelected: true, queue: activeQueue } })
    }
  }

  function handleSelectQueueTrack(songId) {
    if (songId === id) return
    const qTrack = trackLookup.get(songId)
    const label = qTrack ? `play "${qTrack.title}"` : 'switch tracks'
    if (guardFollowerAction(label, () => executeSelectTrack(songId))) return
    executeSelectTrack(songId)
  }

  async function executeNeighborTrack(direction) {
    if (!activeQueue.length) return
    const currentIndex = activeQueue.indexOf(id)
    const offset = direction === 'NEXT' ? 1 : -1
    const nextIndex = currentIndex === -1 ? 0 : (currentIndex + offset + activeQueue.length) % activeQueue.length
    const nextSongId = activeQueue[nextIndex]
    if (!nextSongId) return

    if (syncEnabled) {
      await sendCommand(direction, { songId: nextSongId, status: 'PLAYING' })
      navigate(`/music/${nextSongId}`, { replace: true })
    } else {
      navigate(`/music/${nextSongId}`, { replace: true, state: { userSelected: true, queue: activeQueue } })
    }
  }

  function handleNext() {
    if (guardFollowerAction('skip to the next track', () => executeNeighborTrack('NEXT'))) return
    executeNeighborTrack('NEXT')
  }

  function handlePrevious() {
    if (guardFollowerAction('go to the previous track', () => executeNeighborTrack('PREVIOUS'))) return
    executeNeighborTrack('PREVIOUS')
  }

  async function handleModalIndependent() {
    if (!pendingAction) return
    setChoiceBusy(true)
    await updateSyncPreference(false)
    const action = pendingAction
    setPendingAction(null)
    setChoiceBusy(false)
    await action.execute()
  }

  async function handleModalLeader() {
    if (!pendingAction) return
    setChoiceBusy(true)
    const res = await requestLeadership()
    setChoiceBusy(false)
    if (res?.ok) {
      const action = pendingAction
      setPendingAction(null)
      await action.execute()
    }
  }

  async function handleAudioError() {
    if (!urlRetriedRef.current) {
      urlRetriedRef.current = true
      await fetchTrackDetails()
      return
    }
    setLoadError('Audio playback failed or signed URL expired.')
    setIsPlaying(false)
    sendSyncAck('ERROR', 0)
  }

  function handleVolumeChange(e) {
    const val = Number(e.target.value)
    setVolume(val)
    if (val > 0) setLastNonZeroVolume(val)
    if (audioRef.current) audioRef.current.volume = val
  }

  function toggleMute() {
    const next = volume > 0 ? 0 : (lastNonZeroVolume || 0.8)
    setVolume(next)
    if (audioRef.current) audioRef.current.volume = next
  }

  function handleRateChange(nextRate) {
    setPlaybackRate(nextRate)
    if (audioRef.current) audioRef.current.playbackRate = nextRate
  }

  function handleUnlockAutoplay() {
    if (!audioRef.current) return
    if (syncEnabled && playbackState?.songId === id) {
      const expectedSec = computeExpectedPositionSec(playbackState)
      audioRef.current.currentTime = expectedSec
    }
    safePlayAudio()
    setSyncStatus('Synced')
  }

  if (loadError) {
    return (
      <div className="music-player-page stack" style={{ gap: 'var(--space-6)' }}>
        <header className="player-header">
          <button type="button" className="btn btn-small" onClick={() => navigate('/')}>
            <ArrowLeftIcon size={15} />
            <span>Discover</span>
          </button>
          <h1 className="player-title">Playback unavailable</h1>
        </header>
        <div className="error-banner" role="alert">{loadError}</div>
      </div>
    )
  }

  if (!track) {
    return (
      <div className="loading-state surface">
        <span className="eq-bars" aria-hidden="true"><i /><i /><i /></span>
        <span>Loading studio player…</span>
      </div>
    )
  }

  const progressPct = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0
  const volumePct = Math.round(volume * 100)
  const effectiveRole = syncEnabled ? role : 'INDEPENDENT'

  return (
    <div className="music-player-page stack" style={{ gap: 'var(--space-6)' }}>
      <header className="player-header">
        <button type="button" className="btn btn-small" onClick={() => navigate('/')}>
          <ArrowLeftIcon size={15} />
          <span>Back</span>
        </button>
        <div className="player-header-status">
          <span className={`pill ${
            effectiveRole === 'LEADER'
              ? 'pill-leader'
              : effectiveRole === 'FOLLOWER'
                ? 'pill-follower'
                : 'pill-independent'
          }`}>
            {effectiveRole === 'LEADER' && <CrownIcon size={12} />}
            <span>{effectiveRole}</span>
          </span>
          <span className="text-muted player-status-text">{syncStatus}</span>
        </div>
      </header>

      {autoplayBlocked && (
        <div className="sync-alert-banner" role="alert">
          <span>Browser blocked autoplay. Allow audio to join synchronized playback.</span>
          <button type="button" className="btn btn-small btn-primary" onClick={handleUnlockAutoplay}>
            Allow Synced Audio
          </button>
        </div>
      )}

      {leaderLostInfo && syncEnabled && (
        <div className="sync-alert-banner warning" role="status">
          <span>Leader device disconnected. Waiting for reconnection or automatic failover…</span>
        </div>
      )}

      <div className="player-stage surface">
        <div
          className="player-ambient-bg"
          style={{ backgroundImage: `url(${track.coverImageUrl})` }}
          aria-hidden="true"
        />
        <div className="player-layout">
          <div className="cover-pane">
            <div className={`cover-frame ${isPlaying ? 'is-playing' : ''}`}>
              <img src={track.coverImageUrl} alt={track.title} className="player-cover" />
              {isPlaying && (
                <div className="cover-live-badge">
                  <span className="eq-bars" aria-hidden="true"><i /><i /><i /></span>
                  <span>Live</span>
                </div>
              )}
            </div>
          </div>

          <div className="controls-pane">
            <div className="track-meta">
              <span className="track-kicker">Now Playing</span>
              <h1 className="track-name">{track.title}</h1>
              <p className="track-artist">
                {track.artist}
                {isBuffering ? ' · Buffering…' : ''}
              </p>
            </div>

            <audio
              ref={audioRef}
              src={track.musicUrl}
              preload="auto"
              onLoadedMetadata={handleLoadedMetadata}
              onWaiting={() => {
                setIsBuffering(true)
                sendSyncAck('BUFFERING', 0)
              }}
              onPlaying={() => {
                setIsBuffering(false)
                setAutoplayBlocked(false)
                setIsPlaying(true)
                cancelAnimationFrame(animationRef.current)
                animationRef.current = requestAnimationFrame(whilePlaying)
              }}
              onPause={() => {
                setIsPlaying(false)
                cancelAnimationFrame(animationRef.current)
              }}
              onError={handleAudioError}
              onEnded={() => {
                setIsPlaying(false)
                if ((!syncEnabled || role === 'LEADER') && activeQueue.length > 1) {
                  executeNeighborTrack('NEXT')
                }
              }}
            />

            <div className="transport">
              <div className="progress-wrap">
                <input
                  ref={progressRef}
                  type="range"
                  min={0}
                  max={duration || 0}
                  step={0.1}
                  value={currentTime}
                  onChange={handleProgressChange}
                  className="styled-range progress-bar"
                  style={{ '--range-progress': `${progressPct}%` }}
                  aria-label="Seek track position"
                />
                <div className="time-row">
                  <span className="time-current">{formatTime(currentTime)}</span>
                  <span className="time-total">{formatTime(duration)}</span>
                </div>
              </div>

              <div className="buttons-row">
                <button
                  type="button"
                  className="transport-icon-btn"
                  onClick={handlePrevious}
                  disabled={activeQueue.length <= 1}
                  aria-label="Previous track"
                  title="Previous track"
                >
                  <PrevIcon size={20} />
                </button>
                <button
                  type="button"
                  className="transport-icon-btn"
                  onClick={() => skip(-10)}
                  aria-label="Rewind 10 seconds"
                  title="Rewind 10s"
                >
                  <Rewind10Icon size={20} />
                </button>
                <button
                  type="button"
                  className="play-hero-btn"
                  onClick={togglePlay}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                >
                  {isPlaying ? <PauseIcon size={24} /> : <PlayIcon size={24} />}
                </button>
                <button
                  type="button"
                  className="transport-icon-btn"
                  onClick={() => skip(10)}
                  aria-label="Forward 10 seconds"
                  title="Forward 10s"
                >
                  <Forward10Icon size={20} />
                </button>
                <button
                  type="button"
                  className="transport-icon-btn"
                  onClick={handleNext}
                  disabled={activeQueue.length <= 1}
                  aria-label="Next track"
                  title="Next track"
                >
                  <NextIcon size={20} />
                </button>
              </div>
            </div>

            <div className="player-utilities">
              <div className="volume-control">
                <button
                  type="button"
                  className="btn-ghost btn-icon-sm"
                  onClick={toggleMute}
                  aria-label={volume === 0 ? 'Unmute' : 'Mute'}
                >
                  <VolumeIcon size={18} muted={volume === 0} />
                </button>
                <input
                  id="volume"
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={volume}
                  onChange={handleVolumeChange}
                  className="styled-range volume-slider"
                  style={{ '--range-progress': `${volumePct}%` }}
                  aria-label="Volume"
                />
                <span className="volume-pct">{volumePct}%</span>
              </div>

              <div className="speed-pills" role="group" aria-label="Playback speed">
                {SPEED_OPTIONS.map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    className={`speed-pill ${playbackRate === rate ? 'active' : ''}`}
                    onClick={() => handleRateChange(rate)}
                  >
                    {rate}x
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="player-lower-grid">
        <section className="sync-panel surface" aria-label="Connected devices">
          <div className="sync-panel-head">
            <div className="sync-panel-title-wrap">
              <span className="sync-panel-icon">
                <SyncDevicesIcon size={18} />
              </span>
              <div>
                <strong>Connected devices</strong>
                <p className="text-muted sync-status">{syncStatus} · {effectiveRole}</p>
              </div>
            </div>
            <button
              type="button"
              className={`btn btn-small ${syncEnabled ? 'btn-secondary' : 'btn-primary'}`}
              onClick={() => updateSyncPreference(!syncEnabled)}
            >
              {syncEnabled ? 'Disable Sync' : 'Enable Sync'}
            </button>
          </div>
          {devices.length === 0 ? (
            <p className="text-muted">No devices reported yet.</p>
          ) : (
            <div className="device-list">
              {devices.map((device) => {
                const isSelf = device.deviceId === deviceId
                const isOnline = device.connectionStatus === 'online'
                const roleClass = device.role === 'LEADER'
                  ? 'pill-leader'
                  : device.role === 'FOLLOWER'
                    ? 'pill-follower'
                    : 'pill-independent'
                return (
                  <div className={`device-row ${isSelf ? 'is-self' : ''}`} key={device.deviceId}>
                    <div className="device-info">
                      <div className="device-title-line">
                        <span className={`device-dot ${isOnline ? 'online' : ''}`} />
                        <strong>{device.deviceName}</strong>
                        {isSelf && <span className="self-tag">You</span>}
                        {device.tabCount > 1 && <span className="tab-tag">{device.tabCount} tabs</span>}
                      </div>
                      <p className="text-muted device-meta">
                        {device.deviceType} · {device.connectionStatus || 'offline'}
                        {device.playbackStatus ? ` · ${device.playbackStatus}` : ''}
                      </p>
                    </div>
                    <div className="device-actions">
                      <span className={`pill ${roleClass}`}>
                        {device.role === 'LEADER' && <CrownIcon size={11} />}
                        {device.role}
                      </span>
                      {isSelf && syncEnabled && role !== 'LEADER' && (
                        <button type="button" className="btn btn-small btn-secondary" onClick={() => requestLeadership()}>
                          Make Leader
                        </button>
                      )}
                      {!isSelf && syncEnabled && role === 'LEADER' && device.syncEnabled && isOnline && (
                        <button type="button" className="btn btn-small" onClick={() => requestLeadership(device.deviceId)}>
                          Transfer
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </section>

        <section className="queue-panel surface" aria-label="Up next queue">
          <div className="sync-panel-head">
            <div className="sync-panel-title-wrap">
              <span className="sync-panel-icon">
                <MusicNoteIcon size={18} />
              </span>
              <div>
                <strong>Up Next</strong>
                <p className="text-muted sync-status">{activeQueue.length} {activeQueue.length === 1 ? 'track' : 'tracks'} in session</p>
              </div>
            </div>
          </div>

          {activeQueue.length === 0 ? (
            <p className="text-muted">Queue is empty.</p>
          ) : (
            <div className="queue-list">
              {activeQueue.map((qId, index) => {
                const qTrack = trackLookup.get(qId)
                const isCurrent = qId === id
                return (
                  <button
                    key={qId}
                    type="button"
                    className={`queue-row ${isCurrent ? 'active' : ''}`}
                    onClick={() => handleSelectQueueTrack(qId)}
                  >
                    <span className="queue-index">
                      {isCurrent && isPlaying ? (
                        <span className="eq-bars" aria-hidden="true"><i /><i /><i /></span>
                      ) : (
                        index + 1
                      )}
                    </span>
                    {qTrack?.coverImageUrl ? (
                      <img src={qTrack.coverImageUrl} alt="" className="queue-thumb" />
                    ) : (
                      <span className="queue-thumb queue-thumb-fallback"><MusicNoteIcon size={14} /></span>
                    )}
                    <span className="queue-meta">
                      <strong>{qTrack?.title || 'Track'}</strong>
                      <small className="text-muted">{qTrack?.artist || qId}</small>
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </section>
      </div>

      <FollowerChoiceModal
        open={Boolean(pendingAction)}
        actionLabel={pendingAction?.label}
        busy={choiceBusy}
        onListenIndependently={handleModalIndependent}
        onBecomeLeader={handleModalLeader}
        onCancel={() => setPendingAction(null)}
      />
    </div>
  )
}
