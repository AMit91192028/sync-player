import React, { useState } from 'react'
import './Login.css'
import axios from 'axios'
import { Link, useNavigate } from 'react-router-dom'
import { MusicNoteIcon } from '../components/Icons'
import { AUTH_API_BASE_URL } from '../config/api'

export default function Login({ onAuthenticated }) {
    const navigate = useNavigate();

    const [ form, setForm ] = useState({
        email: '',
        password: '',
    })
    const [ error, setError ] = useState('')
    const [ submitting, setSubmitting ] = useState(false)

    function handleChange(e) {
        const { name, value } = e.target
        setForm(f => ({ ...f, [ name ]: value }))
    }

    async function handleSubmit(e) {
        e.preventDefault()
        setSubmitting(true)
        setError('')
        try {
            const response = await axios.post(`${AUTH_API_BASE_URL}/api/auth/login`, {
                email: form.email,
                password: form.password
            }, {
                withCredentials: true
            })
            onAuthenticated(response.data.user)
            navigate(response.data.user.role === 'artist' ? '/artist/dashboard' : '/')
        } catch (err) {
            setError(err.response?.data?.message || 'Unable to sign in. Check your details and try again.')
            console.error("Error during login:", err);
        } finally {
            setSubmitting(false)
        }

    }

    return (
        <div className="auth-page login-wrapper">
            <div className="auth-showcase" aria-hidden="true">
                <div className="auth-showcase-glow" />
                <div className="auth-showcase-inner">
                    <div className="auth-showcase-mark">
                        <MusicNoteIcon size={28} />
                    </div>
                    <p>Stream together.</p>
                    <span>One account. Every device. Perfectly synchronized playback in real time.</span>
                    <div className="auth-wave">
                        <span /><span /><span /><span /><span /><span /><span /><span />
                    </div>
                    <div className="auth-feature-pills">
                        <span>Multi-Device Sync</span>
                        <span>Leader Control</span>
                        <span>Independent Mode</span>
                    </div>
                </div>
            </div>
            <div className="auth-form-pane">
                <div className="login-card surface">
                    <div>
                        <p className="auth-kicker">Piper · SyncPlay</p>
                        <h2 className="login-title">Welcome back</h2>
                        <p className="text-muted auth-subtitle">Sign in to sync playback across your devices</p>
                    </div>

                    <button
                        onClick={() => {
                            window.location.href = `${AUTH_API_BASE_URL}/api/auth/google`;
                        }}
                        type="button" className="btn btn-google" aria-label="Continue with Google">
                        <span className="btn-google-icon" aria-hidden>G</span>
                        Continue with Google
                    </button>

                    <div className="divider" role="separator" aria-label="or continue with email">
                        <span className="divider-line" />
                        <span className="divider-text">or with email</span>
                        <span className="divider-line" />
                    </div>

                    {error && <div className="auth-error-alert" role="alert">{error}</div>}

                    <form className="login-form stack" onSubmit={handleSubmit} noValidate>
                        <div className="field-group">
                            <label htmlFor="login-email">Email</label>
                            <input
                                id="login-email"
                                name="email"
                                type="email"
                                autoComplete="email"
                                value={form.email}
                                onChange={handleChange}
                                required
                                placeholder="you@example.com"
                            />
                        </div>
                        <div className="field-group">
                            <label htmlFor="login-password">Password</label>
                            <input
                                id="login-password"
                                name="password"
                                type="password"
                                autoComplete="current-password"
                                value={form.password}
                                onChange={handleChange}
                                required
                                placeholder="••••••••"
                            />
                        </div>
                        <button type="submit" className="btn btn-primary auth-submit" aria-label="Sign in" disabled={submitting}>
                            {submitting ? 'Signing in…' : 'Sign in'}
                        </button>
                    </form>
                    <p className="text-muted auth-switch">New here? <Link to="/register">Create an account</Link></p>
                </div>
            </div>
        </div>
    )
}
