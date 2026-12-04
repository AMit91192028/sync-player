import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { io } from 'socket.io-client';
import axios from 'axios';
import { SyncContext } from './syncContext';

const MUSIC_API_BASE = import.meta.env.VITE_MUSIC_URL || 'http://localhost:3002';

function getOrCreateDeviceId() {
    const saved = localStorage.getItem('syncplay-device-id');
    if (saved) return saved;
    const created = crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    localStorage.setItem('syncplay-device-id', created);
    return created;
}

function getDeviceName() {
    return navigator.userAgentData?.platform || navigator.platform || 'Browser';
}

export function SyncProvider({ user, children }) {
    const navigate = useNavigate();
    const location = useLocation();
    const userId = user?.id ? String(user.id) : null;

    const [deviceId] = useState(getOrCreateDeviceId);
    const [socket, setSocket] = useState(null);
    const [socketConnected, setSocketConnected] = useState(false);

    const [syncEnabled, setSyncEnabled] = useState(() => {
        if (!userId) return true;
        return localStorage.getItem(`syncplay-sync-enabled:${userId}`) !== 'false';
    });
    const [role, setRole] = useState('FOLLOWER');
    const [syncStatus, setSyncStatus] = useState('Connecting');
    const [devices, setDevices] = useState([]);
    const [playbackState, setPlaybackState] = useState(null);
    const [leaderLostInfo, setLeaderLostInfo] = useState(null);

    const syncEnabledRef = useRef(syncEnabled);
    const roleRef = useRef(role);
    const locationRef = useRef(location.pathname);
    const clockOffsetRef = useRef(0);
    const hasOffsetSampleRef = useRef(false);
    const lastVersionRef = useRef({ leaderEpoch: -1, version: -1 });
    const playbackRef = useRef(null);

    useEffect(() => {
        syncEnabledRef.current = syncEnabled;
    }, [syncEnabled]);

    useEffect(() => {
        roleRef.current = role;
    }, [role]);

    useEffect(() => {
        locationRef.current = location.pathname;
    }, [location.pathname]);

    useEffect(() => {
        playbackRef.current = playbackState;
    }, [playbackState]);

    useEffect(() => {
        if (!userId) {
            setDevices([]);
            setPlaybackState(null);
            setLeaderLostInfo(null);
            setSocketConnected(false);
            lastVersionRef.current = { leaderEpoch: -1, version: -1 };
            return;
        }
        const storedPref = localStorage.getItem(`syncplay-sync-enabled:${userId}`);
        const nextPref = storedPref !== 'false';
        setSyncEnabled(nextPref);
        syncEnabledRef.current = nextPref;
        setRole(nextPref ? 'FOLLOWER' : 'INDEPENDENT');
        setSyncStatus(nextPref ? 'Syncing' : 'Independent');
    }, [userId]);

    const getEstimatedServerNow = useCallback(() => {
        return Date.now() + clockOffsetRef.current;
    }, []);

    const isStateNewerOrEqual = useCallback((state, force = false) => {
        if (!state) return false;
        if (force) return true;
        const incomingEpoch = Number(state.leaderEpoch || 0);
        const incomingVersion = Number(state.version || 0);
        const prev = lastVersionRef.current;
        if (incomingEpoch > prev.leaderEpoch) return true;
        if (incomingEpoch === prev.leaderEpoch && incomingVersion >= prev.version) return true;
        return false;
    }, []);

    const handleIncomingPlaybackState = useCallback((state, { force = false } = {}) => {
        if (!state || !syncEnabledRef.current) return;
        if (!isStateNewerOrEqual(state, force)) return;

        lastVersionRef.current = {
            leaderEpoch: Number(state.leaderEpoch || 0),
            version: Number(state.version || 0)
        };
        setPlaybackState(state);
        setLeaderLostInfo(null);

        const nextRole = state.leaderDeviceId === deviceId
            ? 'LEADER'
            : (syncEnabledRef.current ? 'FOLLOWER' : 'INDEPENDENT');
        setRole(nextRole);
        roleRef.current = nextRole;

        if (state.songId) {
            setSyncStatus('Synced');
            if (nextRole === 'FOLLOWER' && locationRef.current !== `/music/${state.songId}`) {
                const isOnPlayer = locationRef.current.startsWith('/music/');
                navigate(`/music/${state.songId}`, { replace: isOnPlayer });
            }
        }
    }, [deviceId, isStateNewerOrEqual, navigate]);

    useEffect(() => {
        if (!userId) {
            setSocket(null);
            return;
        }

        const newSocket = io(MUSIC_API_BASE, {
            withCredentials: true,
            transports: ['websocket', 'polling']
        });
        setSocket(newSocket);

        const register = () => {
            newSocket.emit('DEVICE_REGISTERED', {
                deviceId,
                deviceName: getDeviceName(),
                deviceType: 'browser',
                syncEnabled: syncEnabledRef.current
            }, (response) => {
                if (response?.ok) {
                    const nextSyncEnabled = typeof response.syncEnabled === 'boolean'
                        ? response.syncEnabled
                        : syncEnabledRef.current;
                    setSyncEnabled(nextSyncEnabled);
                    syncEnabledRef.current = nextSyncEnabled;
                    localStorage.setItem(`syncplay-sync-enabled:${userId}`, String(nextSyncEnabled));
                    const nextRole = response.role || (nextSyncEnabled ? 'FOLLOWER' : 'INDEPENDENT');
                    setRole(nextRole);
                    roleRef.current = nextRole;
                    setSyncStatus(nextSyncEnabled ? 'Synced' : 'Independent');
                    if (response.devices) setDevices(response.devices);
                }
            });
        };

        const onConnect = () => {
            setSocketConnected(true);
            register();
        };

        const onDisconnect = () => {
            setSocketConnected(false);
            setSyncStatus((prev) => (syncEnabledRef.current ? 'Reconnecting…' : prev));
        };

        const onRegistered = (payload) => {
            if (payload?.devices) setDevices(payload.devices);
            if (payload?.device) {
                const nextSyncEnabled = typeof payload.device.syncEnabled === 'boolean'
                    ? payload.device.syncEnabled
                    : syncEnabledRef.current;
                setSyncEnabled(nextSyncEnabled);
                syncEnabledRef.current = nextSyncEnabled;
                setRole(payload.device.role || (nextSyncEnabled ? 'FOLLOWER' : 'INDEPENDENT'));
            }
        };

        const onDeviceStatus = (items) => {
            if (!Array.isArray(items)) return;
            setDevices(items);
            const mine = items.find((d) => d.deviceId === deviceId);
            if (mine) {
                setRole(mine.role);
                roleRef.current = mine.role;
            }
        };

        const onInitialState = (state) => handleIncomingPlaybackState(state, { force: true });
        const onSyncState = (state) => handleIncomingPlaybackState(state, { force: true });
        const onPlaybackUpdate = (state) => handleIncomingPlaybackState(state, { force: false });

        const onLeaderChanged = (payload) => {
            setLeaderLostInfo(null);
            const nextRole = payload?.leaderDeviceId === deviceId
                ? 'LEADER'
                : (syncEnabledRef.current ? 'FOLLOWER' : 'INDEPENDENT');
            setRole(nextRole);
            roleRef.current = nextRole;
            setSyncStatus(syncEnabledRef.current ? 'Synced' : 'Independent');
            if (typeof payload?.leaderEpoch === 'number' && payload.leaderEpoch > lastVersionRef.current.leaderEpoch) {
                lastVersionRef.current = { leaderEpoch: payload.leaderEpoch, version: 0 };
            }
            setPlaybackState((prev) => prev ? {
                ...prev,
                leaderDeviceId: payload?.leaderDeviceId ?? null,
                leaderEpoch: payload?.leaderEpoch ?? prev.leaderEpoch
            } : prev);
        };

        const onLeaderLost = (payload) => {
            if (!syncEnabledRef.current) return;
            setLeaderLostInfo(payload || { reason: 'LEADER_DISCONNECTED' });
            setSyncStatus('Leader disconnected — recovering…');
        };

        const onLeaderRestored = (payload) => {
            setLeaderLostInfo(null);
            setSyncStatus(syncEnabledRef.current ? 'Leader restored' : 'Independent');
            if (payload?.playback) {
                handleIncomingPlaybackState(payload.playback, { force: true });
            }
        };

        const onHeartbeatAck = (payload) => {
            if (!payload?.serverTimestamp || !payload?.clientSendTime) return;
            const now = Date.now();
            const rtt = now - payload.clientSendTime;
            if (rtt < 0 || rtt > 2500) return;
            const sampleOffset = payload.serverTimestamp + rtt / 2 - now;
            if (!hasOffsetSampleRef.current) {
                clockOffsetRef.current = sampleOffset;
                hasOffsetSampleRef.current = true;
            } else {
                clockOffsetRef.current = clockOffsetRef.current * 0.7 + sampleOffset * 0.3;
            }
        };

        const onSyncError = (payload) => {
            setSyncStatus(payload?.message || 'Synchronization failed');
        };

        newSocket.on('connect', onConnect);
        newSocket.on('disconnect', onDisconnect);
        newSocket.on('DEVICE_REGISTERED', onRegistered);
        newSocket.on('DEVICE_STATUS', onDeviceStatus);
        newSocket.on('INITIAL_SYNC_STATE', onInitialState);
        newSocket.on('SYNC_STATE', onSyncState);
        newSocket.on('SYNC_REQUIRED', onSyncState);
        newSocket.on('PLAYBACK_UPDATE', onPlaybackUpdate);
        newSocket.on('LEADER_CHANGED', onLeaderChanged);
        newSocket.on('LEADER_LOST', onLeaderLost);
        newSocket.on('LEADER_RESTORED', onLeaderRestored);
        newSocket.on('HEARTBEAT_ACK', onHeartbeatAck);
        newSocket.on('SYNC_ERROR', onSyncError);

        if (newSocket.connected) {
            onConnect();
        }

        const heartbeat = setInterval(() => {
            if (newSocket.connected) {
                newSocket.emit('HEARTBEAT', { clientSendTime: Date.now() });
            }
        }, 10000);

        return () => {
            clearInterval(heartbeat);
            newSocket.off('connect', onConnect);
            newSocket.off('disconnect', onDisconnect);
            newSocket.off('DEVICE_REGISTERED', onRegistered);
            newSocket.off('DEVICE_STATUS', onDeviceStatus);
            newSocket.off('INITIAL_SYNC_STATE', onInitialState);
            newSocket.off('SYNC_STATE', onSyncState);
            newSocket.off('SYNC_REQUIRED', onSyncState);
            newSocket.off('PLAYBACK_UPDATE', onPlaybackUpdate);
            newSocket.off('LEADER_CHANGED', onLeaderChanged);
            newSocket.off('LEADER_LOST', onLeaderLost);
            newSocket.off('LEADER_RESTORED', onLeaderRestored);
            newSocket.off('HEARTBEAT_ACK', onHeartbeatAck);
            newSocket.off('SYNC_ERROR', onSyncError);
            if (newSocket.connected) {
                newSocket.emit('DEVICE_DISCONNECTED');
            }
            newSocket.disconnect();
        };
    }, [userId, deviceId, handleIncomingPlaybackState]);

    const sendCommand = useCallback((type, payload = {}) => {
        return new Promise((resolve) => {
            if (!socket || !socket.connected) {
                resolve({ ok: false, message: 'Not connected to sync server' });
                return;
            }
            const current = playbackRef.current;
            const commandId = `${deviceId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            const eventPayload = {
                ...payload,
                commandId,
                leaderEpoch: current?.leaderEpoch ?? 0,
                expectedVersion: current?.version ?? 0
            };
            socket.emit(type, eventPayload, (ack) => {
                resolve(ack || { ok: true });
            });
        });
    }, [socket, deviceId]);

    const updateSyncPreference = useCallback(async (enabled) => {
        setSyncEnabled(enabled);
        syncEnabledRef.current = enabled;
        if (userId) {
            localStorage.setItem(`syncplay-sync-enabled:${userId}`, String(enabled));
        }
        setRole(enabled ? 'FOLLOWER' : 'INDEPENDENT');
        roleRef.current = enabled ? 'FOLLOWER' : 'INDEPENDENT';
        setSyncStatus(enabled ? 'Syncing…' : 'Independent');
        if (!enabled) {
            setLeaderLostInfo(null);
        }

        try {
            const response = await axios.patch(
                `${MUSIC_API_BASE}/api/music/sync/devices/${encodeURIComponent(deviceId)}/preference`,
                { syncEnabled: enabled },
                { withCredentials: true }
            );
            if (response.data?.devices) {
                setDevices(response.data.devices);
            }
            if (enabled && response.data?.playback) {
                handleIncomingPlaybackState(response.data.playback, { force: true });
            }
            return { ok: true, playback: response.data?.playback };
        } catch (error) {
            if (socket?.connected) {
                return new Promise((resolve) => {
                    socket.emit('SYNC_PREFERENCE_UPDATE', { deviceId, syncEnabled: enabled }, (ack) => {
                        if (!ack?.ok) {
                            setSyncStatus(ack?.message || 'Synchronization preference failed');
                        }
                        resolve(ack || { ok: false });
                    });
                });
            }
            setSyncStatus(error.response?.data?.message || 'Synchronization preference failed');
            return { ok: false };
        }
    }, [deviceId, handleIncomingPlaybackState, socket, userId]);

    const requestLeadership = useCallback((targetDeviceId = null) => {
        return new Promise((resolve) => {
            if (!socket || !socket.connected) {
                resolve({ ok: false, message: 'Not connected to sync server' });
                return;
            }
            socket.emit('LEADER_TRANSFER_REQUEST', { targetDeviceId }, (response) => {
                if (response?.ok) {
                    if (!targetDeviceId || targetDeviceId === deviceId) {
                        setRole('LEADER');
                        roleRef.current = 'LEADER';
                    }
                    if (response.devices) setDevices(response.devices);
                    if (response.playback) {
                        handleIncomingPlaybackState(response.playback, { force: true });
                    }
                    setSyncStatus('Synced');
                } else {
                    setSyncStatus(response?.message || 'Leadership transfer failed');
                }
                resolve(response || { ok: false });
            });
        });
    }, [socket, deviceId, handleIncomingPlaybackState]);

    const sendSyncAck = useCallback((status, driftMs = 0) => {
        if (socket?.connected) {
            socket.emit('SYNC_ACK', { status, driftMs: Math.round(driftMs) });
        }
    }, [socket]);

    const value = useMemo(() => ({
        socket,
        socketConnected,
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
    }), [
        socket,
        socketConnected,
        deviceId,
        syncEnabled,
        role,
        syncStatus,
        devices,
        playbackState,
        leaderLostInfo,
        getEstimatedServerNow,
        sendCommand,
        updateSyncPreference,
        requestLeadership,
        sendSyncAck
    ]);

    return (
        <SyncContext.Provider value={value}>
            {children}
        </SyncContext.Provider>
    );
}
