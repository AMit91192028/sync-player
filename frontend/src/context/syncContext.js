import { createContext, useContext } from 'react';

export const SyncContext = createContext(null);

export function useSync() {
    const ctx = useContext(SyncContext);
    if (!ctx) {
        throw new Error('useSync must be used within a SyncProvider');
    }
    return ctx;
}
