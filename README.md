# Piper — Multi-Device Music Streaming and Artist Publishing Platform

**Piper** is a full-stack, microservice-based music platform that allows independent artists to publish audio tracks and allows listeners to discover, search, and play music. It also provides account-based playback synchronization across multiple browser devices.

> **Suggested report title:** *Piper: A Microservice-Based Music Streaming, Artist Publishing, and Multi-Device Synchronization Platform*

## 1. Abstract

Piper is a web application designed to support both listeners and independent artists. The frontend is developed using React and Vite, while backend responsibilities are separated across authentication, music, and notification services.

Listeners can register or sign in, browse available tracks and playlists, search the music catalogue, and use a responsive audio player. Artists can upload tracks and cover artwork, maintain a personal catalogue, and create playlists. Uploaded media is stored in Amazon S3, while user, track, playlist, and device information is stored in MongoDB.

The system uses JWT authentication with HTTP-only cookies, Google OAuth 2.0, RabbitMQ event messaging, Nodemailer for welcome emails, and Socket.IO for real-time communication. A device synchronization subsystem maintains a leader, followers, and independent devices for each account. Redis is used as an optional distributed synchronization store, with an in-memory fallback if Redis is unavailable.

This architecture demonstrates authentication, cloud media storage, role-based authorization, asynchronous messaging, real-time playback synchronization, and distributed-state fallback design.

---

## 2. Problem Statement

Independent artists need an accessible platform for publishing music, and listeners need a secure, responsive application for streaming and managing playback. Media processing, authentication, notifications, and real-time synchronization can become difficult to maintain when implemented in a monolithic application.

Piper addresses this problem by dividing the system into independently running services. Separate modules manage accounts, music resources, notifications, and browser synchronization. Each part exposes a clear API or event contract while preserving a consistent user experience.

---

## 3. Project Objectives

- Provide listener and artist account registration.
- Authenticate users through email/password or Google OAuth 2.0.
- Protect routes using JWT cookies and role-based authorization.
- Allow artists to upload audio tracks and cover images.
- Store media securely in Amazon S3.
- Provide paginated track discovery and playlist retrieval.
- Generate temporary signed URLs for protected S3 media delivery.
- Provide a web-based music player with standard playback controls.
- Synchronize playback between browser devices under one account.
- Automatically send a welcome email after account creation.
- Use RabbitMQ to decouple registration from email notification.

---

## 4. Existing Features

### 4.1 Authentication and Authorization

- Email/password registration and login.
- Password hashing with `bcryptjs`.
- Google OAuth login using Passport.
- JWT generation and verification using a shared `JWT_SECRET`.
- HTTP-only authentication cookies.
- Two roles: `user` and `artist`.
- Artist-only upload, artist catalogue, and playlist creation routes.
- Authentication endpoints for retrieving and clearing the current session.
- Request validation and per-IP authentication rate limiting.

### 4.2 Music Streaming

- Artist upload of a track title, audio file, and cover image.
- In-memory multipart processing using Multer.
- Maximum upload size of 25 MB per file.
- Audio and cover-image storage in Amazon S3.
- MongoDB storage of music metadata.
- Signed S3 URLs with a one-hour expiration.
- Paginated music retrieval using `skip` and `limit`.
- Track details retrieval by MongoDB ID.
- Listener and artist playlist APIs.
- Search in the React discovery interface.

### 4.3 Listener Interface

- Home/discovery page.
- Search by track title or artist name.
- Track cover-art and playlist views.
- Dedicated music player route.
- Play/pause, previous/next, seek, 10-second skip controls.
- Volume control and playback-rate selection.
- Buffering, autoplay-blocked, loading, and error states.
- Queue support and synchronized resume session shortcut.

### 4.4 Artist Interface

- Artist dashboard for published tracks.
- Tracks and playlists retrieved from the music service.
- Track upload form with artwork and audio previews.
- Display of track duration detected from the selected audio file.
- Dashboard fallbacks for play, release, follower, and update values not stored by the current data model.

### 4.5 Asynchronous Notifications

- Registration publishes a durable `user_created` RabbitMQ message.
- The notification service consumes the message.
- Gmail OAuth2 credentials are used through Nodemailer.
- A welcome email is sent to the registered email address.
- RabbitMQ publication fails safely if the broker is unavailable.

### 4.6 Multi-Device Synchronization

- Browser devices receive a persistent ID stored in `localStorage`.
- Devices register with MongoDB as `UserDevice` records.
- Socket.IO validates JWT cookies before accepting connections.
- One synchronized playback leader is maintained per account.
- The remaining enabled devices act as followers.
- Devices may be disabled individually and continue independently.
- Followers receive playback state and can navigate to the synchronized track.
- Leadership can be transferred to another enabled device.
- Heartbeats update activity and estimate clock offset.
- Leader loss starts a grace-period recovery process.
- Redis leader leases and playback state are optional.
- In-memory synchronization is used when Redis is not configured or unavailable.
- Command deduplication prevents repeated delivery of the same command.

Supported synchronization events include:

- `DEVICE_REGISTERED`
- `DEVICE_CONNECTED`
- `DEVICE_STATUS`
- `INITIAL_SYNC_STATE`
- `SYNC_STATE`
- `SYNC_REQUIRED`
- `PLAYBACK_UPDATE`
- `PLAY`, `PAUSE`, `RESUME`, `SEEK`, `NEXT`, `PREVIOUS`, `QUEUE_UPDATE`
- `SYNC_COMMAND`
- `SYNC_ACK`
- `HEARTBEAT`
- `HEARTBEAT_ACK`
- `LEADER_CHANGED`
- `LEADER_LOST`
- `LEADER_RESTORED`
- `LEADER_TRANSFER_REQUEST`
- `SYNC_PREFERENCE_UPDATE`
- `SYNC_ERROR`

---

## 5. System Architecture

```text
React + Vite Client
localhost:5173
       |
       | HTTP API / Cookie authentication / Socket.IO
       |
       +------------------------------+
       |                              |
       v                              v
Authentication Service          Music Service
localhost:3000                  localhost:3002
       |                              |
       | MongoDB                     +-- MongoDB
       | RabbitMQ                    +-- Amazon S3
       |                              +-- Redis (optional)
       v                              +-- Socket.IO
RabbitMQ user_created
       |
       v
Notification Service
localhost:3001
       |
       v
Gmail OAuth2 / Nodemailer
```

### Service Responsibilities

| Service | Responsibility |
| --- | --- |
| Frontend | React UI, routing, API calls, audio player, and synchronization client |
| Authentication | Registration, login, logout, Google OAuth, JWT cookies, and account data |
| Music | Track and playlist APIs, S3 media storage, device synchronization, and Socket.IO |
| Notification | RabbitMQ consumer and welcome-email delivery |
| MongoDB | Persistence for users, tracks, playlists, and registered devices |
| Amazon S3 | Storage of audio files and cover images |
| RabbitMQ | Asynchronous `user_created` event delivery |
| Redis | Optional distributed playback, leader lease, presence, and command state |

---

## 6. Technology Stack

| Layer | Technologies |
| --- | --- |
| Frontend | React 19, Vite 7, React Router 7, Axios, Socket.IO Client, CSS |
| Backend | Node.js, Express 5, ES modules |
| Database | MongoDB and Mongoose |
| Authentication | JWT, bcryptjs, Passport Google OAuth 2.0, HTTP-only cookies |
| Media Storage | Amazon S3 and AWS SDK v3 |
| Messaging | RabbitMQ and amqplib |
| Email | Gmail OAuth2 and Nodemailer |
| Real-time Communication | Socket.IO |
| Optional Distributed State | Redis through ioredis |
| Upload Handling | Multer memory storage |
| Testing | Node.js built-in test runner |
| Container Support | Dockerfile for the authentication service |

---

## 7. Repository Structure

```text
piper/
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   ├── context/
│   │   ├── pages/
│   │   ├── App.jsx
│   │   └── main.jsx
│   └── package.json
├── auth/
│   ├── src/
│   │   ├── broker/
│   │   ├── controllers/
│   │   ├── db/
│   │   ├── middlewares/
│   │   ├── models/
│   │   └── routes/
│   ├── test/
│   ├── dockerfile
│   └── server.js
├── music/
│   ├── src/
│   │   ├── controllers/
│   │   ├── db/
│   │   ├── middlewares/
│   │   ├── models/
│   │   ├── routes/
│   │   ├── services/
│   │   └── sockets/
│   ├── test/
│   └── server.js
├── notification/
│   ├── src/
│   │   ├── broker/
│   │   ├── config/
│   │   └── utils/
│   └── server.js
└── README.md
```

---

## 8. Data Design

### 8.1 User Collection

| Field | Description |
| --- | --- |
| `_id` | Unique MongoDB user identifier |
| `email` | Unique account email |
| `fullname.firstName` | First name |
| `fullname.lastName` | Last name |
| `password` | bcrypt password hash for password accounts |
| `googleId` | Google account identifier for OAuth users |
| `role` | `user` or `artist` |
| `createdAt`, `updatedAt` | Automatic timestamps |

### 8.2 Music Collection

| Field | Description |
| --- | --- |
| `_id` | Unique track identifier |
| `title` | Track title |
| `artist` | Display name of the artist |
| `artistId` | Artist's MongoDB user ID |
| `musicKey` | S3 object key for the audio file |
| `coverImageKey` | S3 object key for the cover image |
| `createdAt`, `updatedAt` | Automatic timestamps |

### 8.3 Playlist Collection

| Field | Description |
| --- | --- |
| `_id` | Unique playlist identifier |
| `title` | Playlist title |
| `artist` | Display name of the playlist owner |
| `artistId` | Artist's MongoDB user ID |
| `musics` | Array of references to music records |

### 8.4 User Device Collection

| Field | Description |
| --- | --- |
| `userId` | User account identifier |
| `deviceId` | Persistent browser-generated device identifier |
| `deviceName` | Browser/platform name |
| `deviceType` | Device category |
| `syncEnabled` | Whether synchronization is enabled |
| `connectionStatus` | `online` or `offline` |
| `lastSeen` | Last activity timestamp |

---

## 9. Authentication API

Base URL: `http://localhost:3000/api/auth`

| Method | Endpoint | Description |
| --- | --- | --- |
| `POST` | `/register` | Register a listener or artist and publish `user_created` |
| `POST` | `/login` | Validate credentials and set the JWT cookie |
| `GET` | `/me` | Return the current authenticated user |
| `POST` | `/logout` | Clear the authentication cookie |
| `GET` | `/google` | Start Google OAuth |
| `GET` | `/google/callback` | Complete Google OAuth |

The JWT cookie is named `token`, has a maximum age of two days, and is HTTP-only. Production cookies use `sameSite=none` and `secure=true`; development cookies use `sameSite=lax`.

---

## 10. Music API

Base URL: `http://localhost:3002/api/music`

| Method | Endpoint | Access | Description |
| --- | --- | --- | --- |
| `POST` | `/upload` | Artist | Upload title, audio file, and cover image |
| `GET` | `/` | Authenticated user | Get paginated tracks and signed media URLs |
| `GET` | `/get-details/:id` | Authenticated user | Get one track and signed media URLs |
| `GET` | `/artist-musics` | Artist | Get the current artist's tracks |
| `POST` | `/playlist` | Artist | Create a playlist |
| `GET` | `/playlist` | Authenticated user | Get paginated playlists |
| `GET` | `/playlist/artist` | Artist | Get the current artist's playlists |
| `GET` | `/playlist/:id` | Authenticated user | Get a playlist with resolved track details |

## 11. Synchronization API

Base URL: `http://localhost:3002/api/music/sync`

| Method | Endpoint | Access | Description |
| --- | --- | --- | --- |
| `GET` | `/devices` | Authenticated user | List persistent and active account devices |
| `PATCH` | `/devices/:deviceId/preference` | Authenticated user | Enable or disable synchronization for a device |
| `POST` | `/devices/:deviceId/disconnect` | Authenticated user | Mark a persistent device offline |
| `GET` | `/state` | Authenticated user | Retrieve active devices and account playback state |

---

## 12. Environment Configuration

Create an `.env` file inside each backend service directory. Do not commit real credentials.

### Authentication service

```env
MONGO_URI=mongodb://localhost:27017/piper-auth
JWT_SECRET=replace-with-a-long-random-secret
RABBITMQ_URI=amqp://localhost
CLIENT_ID=google-oauth-client-id
CLIENT_SECRET=google-oauth-client-secret
FRONTEND_URL=http://localhost:5173
PORT=3000
NODE_ENV=development
```

### Music service

```env
MONGO_URI=mongodb://localhost:27017/music
JWT_SECRET=replace-with-a-long-random-secret
AWS_REGION=your-aws-region
AWS_ACCESS_KEY_ID=your-access-key
AWS_SECRET_ACCESS_KEY=your-secret-key
S3_BUCKET=your-s3-bucket
REDIS_URI=redis://localhost:6379
FRONTEND_URL=http://localhost:5173
PORT=3002
```

`REDIS_URI` is optional. The music service also supports these synchronization tuning variables:

```env
LEADER_LEASE_TTL_SEC=20
LEADER_GRACE_PERIOD_MS=10000
HEARTBEAT_TIMEOUT_MS=45000
```

### Notification service

```env
RABBITMQ_URI=amqp://localhost
CLIENT_ID=gmail-oauth-client-id
CLIENT_SECRET=gmail-oauth-client-secret
REFRESH_TOKEN=gmail-oauth-refresh-token
EMAIL_USER=sender@gmail.com
JWT_SECRET=replace-with-a-long-random-secret
MONGO_URI=mongodb://localhost:27017/piper-notification
```

The notification service listens on fixed port `3001` in the current implementation.

On Render, set `FRONTEND_URL=https://sync-player-khaki.vercel.app` on both the authentication and music services. Their CORS configuration and the music Socket.IO server use this origin. Local development continues to default to `http://localhost:5173`.

### Frontend

The frontend defaults to `localhost:3000` for authentication and `localhost:3002` for music during local development. In production, authentication defaults to the deployed Auth service; set these Vite environment variables to override the service URLs:

```env
VITE_AUTH_URL=https://sync-player-5gc8.onrender.com
VITE_MUSIC_URL=https://music-service-lsn8.onrender.com
```

These values are public API URLs, not secrets. Local development uses localhost by default; production defaults to the deployed services shown above.

---

## 13. Installation and Local Execution

### Prerequisites

- Node.js 22 or a compatible modern Node.js release
- MongoDB
- RabbitMQ
- An AWS account and S3 bucket
- Google OAuth credentials
- Gmail OAuth2 credentials for the notification service
- Optional Redis instance

### 13.1 Install Dependencies

Run the dependency installation in each application directory:

```bash
cd auth && npm install
cd ../music && npm install
cd ../notification && npm install
cd ../frontend && npm install
```

### 13.2 Start the Services

Open separate terminals:

```bash
# Terminal 1
cd auth
npm run dev
```

```bash
# Terminal 2
cd music
npm run dev
```

```bash
# Terminal 3
cd notification
npm run dev
```

```bash
# Terminal 4
cd frontend
npm run dev
```

Open `http://localhost:5173`.

---

## 14. Primary User Workflows

### Listener Workflow

1. Open the frontend and register or sign in.
2. Browse tracks and playlists on the discovery page.
3. Search for a track or artist.
4. Select a track to open the player.
5. Use play, pause, seek, volume, speed, previous, and next controls.
6. Enable synchronization across multiple browser devices or listen independently.

### Artist Workflow

1. Register with the `artist` role or sign in to an artist account.
2. Open the artist dashboard.
3. Upload a title, audio file, and cover image.
4. Review the uploaded track in the personal catalogue.
5. Create or retrieve playlist records through the music API.

### Registration and Notification Workflow

1. The authentication service validates and creates the user.
2. A JWT cookie is set in the browser.
3. A durable `user_created` message is sent to RabbitMQ.
4. The notification service consumes the message.
5. Nodemailer sends a Gmail OAuth2 welcome email.

### Synchronization Workflow

1. The frontend creates or retrieves a persistent browser device ID.
2. The music Socket.IO server authenticates the JWT cookie.
3. The browser registers as an enabled or independent device.
4. The system establishes or restores leadership and playback state.
5. Device commands update shared playback state.
6. Followers receive `PLAYBACK_UPDATE` events and synchronize their players.
7. Heartbeats maintain presence and clock-offset estimates.
8. Leader loss triggers leadership recovery or explicit transfer.

---

## 15. Testing

The repository contains Node.js test files for authentication and music synchronization.

Run authentication tests:

```bash
cd auth
npm test
```

Run music synchronization tests:

```bash
cd music
npm test
```

Test areas include:

- Authentication controller behaviour.
- Device registration and synchronization roles.
- Leader election and transfer.
- Playback command handling.
- Redis fallback behaviour.
- MongoDB and Socket.IO integration scenarios.

The notification service does not currently provide an implemented test suite.

---

## 16. Limitations

- No centralized API gateway or service-discovery mechanism is implemented.
- The notification service and auth service use fixed or configurable ports respectively.
- The frontend uses some hardcoded backend URLs.
- Playlist creation may include track IDs, but the playlist UI is not a complete management interface.
- The dashboard calculates some analytics and release values using fallback values because the music model does not store them.
- The data model does not include listening counts or follower records.
- Redis is optional and synchronization remains process-local if Redis is unavailable.
- There is no production deployment configuration, CI/CD pipeline, or central monitoring setup.
- Automated test coverage is limited.
- S3 configuration and OAuth credentials must be manually provisioned.
- Production security features such as TLS termination, secret management, rate limiting at the infrastructure level, and content moderation require additional work.

---

## 17. Future Enhancements

- Add Docker Compose or Kubernetes deployment.
- Centralize API configuration and environment variables.
- Implement playlist creation and editing in the complete frontend interface.
- Add search and filter endpoints in the backend.
- Store and analyze listening counts, favourites, and follower relationships.
- Add recommendations based on listening history.
- Add upload progress, audio validation, transcoding, and moderation.
- Add user-defined playlists and track comments.
- Implement refresh tokens and session revocation.
- Add Redis in a distributed production deployment.
- Add full API documentation using OpenAPI/Swagger.
- Add CI/CD workflows and automated browser testing.
- Add structured logging, metrics, tracing, and health checks.
- Add infrastructure-managed rate limiting and stronger production CORS rules.
- Deploy the frontend and backend services behind HTTPS and a reverse proxy.

---

## 19. Conclusion

Piper demonstrates a complete service-oriented music platform. It combines React-based user experiences with Express microservices, MongoDB persistence, Amazon S3 media storage, RabbitMQ notifications, Gmail email delivery, and real-time Socket.IO synchronization.

The project implements the core end-to-end flows for account registration, authentication, artist publishing, listener streaming, and cross-device playback synchronization. The Redis-backed synchronization model with an in-memory fallback also demonstrates distributed-state concepts, while the existing test files provide a foundation for further automated verification.
