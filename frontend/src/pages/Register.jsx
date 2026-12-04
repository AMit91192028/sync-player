import React, { useState } from 'react'
import './Register.css'
import axios from 'axios'
import { Link, useNavigate } from 'react-router-dom'
import { MusicNoteIcon } from '../components/Icons'
import { AUTH_API_BASE_URL } from '../config/api'

export default function Register({ onAuthenticated }) {
    const navigate = useNavigate();

    const [ form, setForm ] = useState({
        email: '',
        firstName: '',
        lastName: '',
        password: '',
        userType: 'user',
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
            const response = await axios.post(`${AUTH_API_BASE_URL}/api/auth/register`, {
                email: form.email,
                fullname: {
                    firstName: form.firstName,
                    lastName: form.lastName
                },
                password: form.password,
                role: form.userType
            }, {
                withCredentials: true
            })

            onAuthenticated(response.data.user)
            navigate(response.data.user.role === 'artist' ? '/artist/dashboard' : '/');
        } catch (err) {
            setError(err.response?.data?.message || 'Unable to create your account. Please try again.')
            console.error("Error during registration:", err);
        } finally {
            setSubmitting(false)
        }
    }

    return (
        <div className="auth-page register-wrapper">
            <div className="auth-showcase" aria-hidden="true">
                <div className="auth-showcase-inner">
                    <div className="auth-showcase-mark">
                        <MusicNoteIcon size={28} />
                    </div>
                    <p>Built for sound.</p>
                    <span>Publish your music as an artist or enjoy seamless multi-device playback everywhere.</span>
                    <div className="auth-wave">
                        <span /><span /><span /><span /><span /><span /><span /><span />
                    </div>
                    <div className="auth-feature-pills">
                        <span>Cloud S3 Streaming</span>
                        <span>Instant Sync</span>
                        <span>Artist Studio</span>
                    </div>
                </div>
            </div>
            <div className="auth-form-pane">
                <div className="register-card surface">
                    <div>
                        <p className="auth-kicker">Start your journey</p>
                        <h2 className="register-title">Create your account</h2>
                        <p className="text-muted auth-subtitle">Join Piper as a listener or independent artist</p>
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
                    <form className="register-form stack" onSubmit={handleSubmit} noValidate>
                        <div className="field-group">
                            <label htmlFor="email">Email</label>
                            <input
                                id="email"
                                name="email"
                                type="email"
                                autoComplete="email"
                                value={form.email}
                                onChange={handleChange}
                                required
                                placeholder="you@example.com"
                            />
                        </div>

                        <div className="field-row">
                            <div className="field-group">
                                <label htmlFor="firstName">First name</label>
                                <input
                                    id="firstName"
                                    name="firstName"
                                    type="text"
                                    autoComplete="given-name"
                                    value={form.firstName}
                                    onChange={handleChange}
                                    required
                                    placeholder="Jane"
                                />
                            </div>
                            <div className="field-group">
                                <label htmlFor="lastName">Last name</label>
                                <input
                                    id="lastName"
                                    name="lastName"
                                    type="text"
                                    autoComplete="family-name"
                                    value={form.lastName}
                                    onChange={handleChange}
                                    required
                                    placeholder="Doe"
                                />
                            </div>
                        </div>

                        <fieldset className="field-group fieldset-radio">
                            <legend className="legend">Account type</legend>
                            <div className="radio-row">
                                <label className={`radio-pill ${form.userType === 'user' ? 'selected' : ''}`}>
                                    <input
                                        type="radio"
                                        name="userType"
                                        value="user"
                                        checked={form.userType === 'user'}
                                        onChange={handleChange}
                                    />
                                    <span>Listener</span>
                                </label>
                                <label className={`radio-pill ${form.userType === 'artist' ? 'selected' : ''}`}>
                                    <input
                                        type="radio"
                                        name="userType"
                                        value="artist"
                                        checked={form.userType === 'artist'}
                                        onChange={handleChange}
                                    />
                                    <span>Artist</span>
                                </label>
                            </div>
                        </fieldset>

                        <div className="field-group">
                            <label htmlFor="password">Password</label>
                            <input
                                id="password"
                                name="password"
                                type="password"
                                autoComplete="new-password"
                                value={form.password}
                                onChange={handleChange}
                                required
                                placeholder="••••••••"
                                minLength={8}
                            />
                            <p className="hint text-muted">Minimum 8 characters.</p>
                        </div>

                        <button type="submit" className="btn btn-primary auth-submit" aria-label="Create account" disabled={submitting}>
                            {submitting ? 'Creating account…' : 'Create account'}
                        </button>
                    </form>
                    <p className="text-muted auth-switch">Already have an account? <Link to="/login">Sign in</Link></p>
                </div>
            </div>
        </div>
    )
}
