import React, { useState, useEffect, useRef } from 'react'
import './UploadMusic.css'
import { useNavigate } from 'react-router-dom'
import axios from 'axios'
import { UploadIcon, MusicNoteIcon, ArrowLeftIcon } from '../../components/Icons'
import { MUSIC_API_BASE_URL } from '../../config/api'

export default function UploadMusic() {

    const navigate = useNavigate();

    const [ form, setForm ] = useState({
        title: '',
        coverImage: null,
        music: null,
    })

    const [ coverPreview, setCoverPreview ] = useState(null)
    const [ musicPreview, setMusicPreview ] = useState(null)
    const [ musicDuration, setMusicDuration ] = useState(null)
    const audioRef = useRef(null)
    const [submitting, setSubmitting] = useState(false)
    const [uploadError, setUploadError] = useState('')

    useEffect(() => {
        if (form.coverImage) {
            const url = URL.createObjectURL(form.coverImage)
            setCoverPreview(url)
            return () => URL.revokeObjectURL(url)
        } else {
            setCoverPreview(null)
        }
    }, [ form.coverImage ])

    useEffect(() => {
        if (form.music) {
            const url = URL.createObjectURL(form.music)
            setMusicPreview(url)
            return () => URL.revokeObjectURL(url)
        } else {
            setMusicPreview(null)
            setMusicDuration(null)
        }
    }, [ form.music ])

    function handleAudioLoaded() {
        if (audioRef.current?.duration) {
            const d = audioRef.current.duration
            const mins = Math.floor(d / 60)
            const secs = Math.round(d % 60).toString().padStart(2, '0')
            setMusicDuration(`${mins}:${secs}`)
        }
    }

    function handleChange(e) {
        const { name, files, value, type } = e.target
        setForm(f => ({ ...f, [ name ]: type === 'file' ? (files?.[ 0 ] || null) : value }))
    }

    function removeFile(kind) {
        setForm(f => ({ ...f, [ kind ]: null }))
    }

    async function handleSubmit(e) {
        e.preventDefault()
        setUploadError('')
        if (!form.title.trim()) {
             setUploadError('A track title is required.')
             return
        }
        if (!form.coverImage || !form.music) {
             setUploadError('Choose both an audio file and cover image.')
             return
        }

        const formData = new FormData()
        formData.append('title', form.title.trim())
        formData.append('coverImage', form.coverImage)
        formData.append('music', form.music)

        setSubmitting(true)
        try {
             await axios.post(`${MUSIC_API_BASE_URL}/api/music/upload`, formData, { withCredentials: true })
             navigate('/artist/dashboard')
        } catch (error) {
             setUploadError(error.response?.data?.message || 'The upload failed. Please try again.')
        } finally {
             setSubmitting(false)
        }
    }

    return (
        <div className="upload-music-page stack" style={{ gap: 'var(--space-6)' }}>
            <header className="upload-header-row">
                <button type="button" className="btn btn-small" onClick={() => navigate('/artist/dashboard')}>
                    <ArrowLeftIcon size={15} />
                    <span>Dashboard</span>
                </button>
                <div className="upload-header">
                    <p className="eyebrow">Release Manager</p>
                    <h1 className="upload-title">Upload Music</h1>
                    <p className="text-muted upload-sub">Publish a new track with cover art to Amazon S3</p>
                </div>
            </header>

            <form className="upload-form surface" onSubmit={handleSubmit} noValidate>
                {uploadError && <div className="upload-error" role="alert">{uploadError}</div>}

                <div className="field-group">
                    <label htmlFor="title">Track Title</label>
                    <input
                        id="title"
                        name="title"
                        type="text"
                        value={form.title}
                        onChange={handleChange}
                        required
                        placeholder="e.g. Midnight Echoes"
                    />
                </div>

                <div className="form-grid">
                    <label className="dropzone-card" htmlFor="coverImage">
                        <input
                            id="coverImage"
                            name="coverImage"
                            type="file"
                            accept="image/*"
                            onChange={handleChange}
                        />
                        <span className="dropzone-icon">
                            <UploadIcon size={20} />
                        </span>
                        <strong>Cover Artwork</strong>
                        <span className="file-meta text-muted">
                            {form.coverImage ? form.coverImage.name : 'JPEG, PNG or WebP (max 25MB)'}
                        </span>
                    </label>

                    <label className="dropzone-card" htmlFor="music">
                        <input
                            id="music"
                            name="music"
                            type="file"
                            accept="audio/*"
                            onChange={handleChange}
                        />
                        <span className="dropzone-icon">
                            <MusicNoteIcon size={20} />
                        </span>
                        <strong>Audio Master</strong>
                        <span className="file-meta text-muted">
                            {form.music ? form.music.name : 'MP3, WAV or FLAC (max 25MB)'}
                        </span>
                    </label>
                </div>

                {(coverPreview || musicPreview) && (
                    <div className="preview-area">
                        {form.coverImage && coverPreview && (
                            <div className="cover-preview media-card">
                                <div className="media-head">
                                    <strong className="media-title">Cover Preview</strong>
                                    <button type="button" className="btn btn-small" onClick={() => removeFile('coverImage')}>Remove</button>
                                </div>
                                <img
                                    src={coverPreview}
                                    alt="Cover preview"
                                    className="cover-img"
                                />
                                <div className="media-meta text-muted">
                                    <span>{form.coverImage.name}</span>
                                    <span>{(form.coverImage.size / 1024).toFixed(1)} KB</span>
                                </div>
                            </div>
                        )}
                        {form.music && musicPreview && (
                            <div className="audio-preview media-card">
                                <div className="media-head">
                                    <strong className="media-title">Audio Preview</strong>
                                    <button type="button" className="btn btn-small" onClick={() => removeFile('music')}>Remove</button>
                                </div>
                                <audio ref={audioRef} controls src={musicPreview} onLoadedMetadata={handleAudioLoaded} />
                                <div className="media-meta text-muted">
                                    <span>{form.music.name}</span>
                                    <span>{(form.music.size / 1024).toFixed(1)} KB {musicDuration ? `· ${musicDuration}` : ''}</span>
                                </div>
                            </div>
                        )}
                    </div>
                )}

                <div className="actions">
                    <button type="submit" className="btn btn-primary" disabled={submitting}>
                        <UploadIcon size={16} />
                        <span>{submitting ? 'Publishing…' : 'Publish Track'}</span>
                    </button>
                    <button type="reset" className="btn" disabled={submitting} onClick={() => setForm({ title: '', coverImage: null, music: null })}>
                        Reset
                    </button>
                </div>
            </form>
        </div>
    )
}
