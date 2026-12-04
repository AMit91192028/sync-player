function normalizeBaseUrl(url) {
  return url.replace(/\/+$/, '')
}

const defaultAuthUrl = import.meta.env.DEV
  ? 'http://localhost:3000'
  : 'https://sync-player-5gc8.onrender.com'

export const AUTH_API_BASE_URL = normalizeBaseUrl(
  import.meta.env.VITE_AUTH_URL || defaultAuthUrl
)

const defaultMusicUrl = import.meta.env.DEV
  ? 'http://localhost:3002'
  : 'https://music-service-lsn8.onrender.com'

export const MUSIC_API_BASE_URL = normalizeBaseUrl(
  import.meta.env.VITE_MUSIC_URL || defaultMusicUrl
)
