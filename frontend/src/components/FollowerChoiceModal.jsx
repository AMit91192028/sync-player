import React from 'react';

export default function FollowerChoiceModal({
    open,
    actionLabel,
    onListenIndependently,
    onBecomeLeader,
    onCancel,
    busy = false
}) {
    if (!open) return null;

    return (
        <div className="sync-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="sync-choice-title">
            <div className="sync-modal surface">
                <h3 id="sync-choice-title" className="sync-modal-title">Follower playback active</h3>
                <p className="text-muted sync-modal-body">
                    Another device is currently leading shared playback. How would you like to {actionLabel || 'control playback'}?
                </p>
                <div className="sync-modal-actions">
                    <button
                        type="button"
                        className="btn btn-primary"
                        disabled={busy}
                        onClick={onListenIndependently}
                    >
                        Listen Independently
                    </button>
                    <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={busy}
                        onClick={onBecomeLeader}
                    >
                        Make This Device Leader
                    </button>
                    <button
                        type="button"
                        className="btn"
                        disabled={busy}
                        onClick={onCancel}
                    >
                        Cancel
                    </button>
                </div>
            </div>
        </div>
    );
}
