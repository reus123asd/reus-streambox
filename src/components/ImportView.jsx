import React, { useState } from 'react';

function PlaylistIcon() {
    return (
        <svg width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
            <rect x="3" y="3" width="18" height="18" rx="2"/>
            <path d="M10 9l5 3-5 3V9z" fill="currentColor" stroke="none"/>
        </svg>
    );
}

function RefreshIcon() {
    return (
        <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
            <path d="M23 4v6h-6"/><path d="M1 20v-6h6"/>
            <path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15"/>
        </svg>
    );
}

function TrashIcon() {
    return (
        <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
            <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/>
            <path d="M9 6V4h6v2"/>
        </svg>
    );
}

function ArrowIcon() {
    return (
        <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
            <path d="M5 12h14M13 6l6 6-6 6"/>
        </svg>
    );
}

export default function ImportView({ playlists, onImported, onSelect, onDelete, onRefresh }) {
    const [url, setUrl] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);
    const [refreshingId, setRefreshingId] = useState(null);
    const [deletingId, setDeletingId] = useState(null);

    const handleImport = async () => {
        if (!url.trim()) return;
        if (!window.api) {
            setError('Esta función solo está disponible en la app de escritorio (Electron). Abrí la app, no el navegador.');
            return;
        }
        setLoading(true);
        setError(null);
        const result = await window.api.importM3u(url.trim());
        setLoading(false);
        if (result?.ok) {
            setUrl('');
            await onImported();
        } else {
            setError(result?.error || 'No se pudo importar la playlist. Verificá la URL.');
        }
    };

    const handleRefresh = async (id) => {
        setRefreshingId(id);
        await onRefresh(id);
        setRefreshingId(null);
    };

    const handleDelete = async (id) => {
        setDeletingId(id);
        await onDelete(id);
        setDeletingId(null);
    };

    const formatDate = (iso) => {
        try {
            return new Date(iso).toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' });
        } catch {
            return iso;
        }
    };

    return (
        <div className="import-view">
            <h1>Playlists M3U</h1>
            <p className="subtitle">Importá tu URL de playlist M3U para acceder a tus canales, películas y series.</p>

            <div className="import-form">
                <input
                    className="import-input"
                    type="url"
                    placeholder="http://tu-proveedor.com/get.php?username=...&type=m3u_plus"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && !loading && handleImport()}
                    disabled={loading}
                    autoFocus
                />
                <button className="btn-primary" onClick={handleImport} disabled={loading || !url.trim()}>
                    {loading ? 'Importando…' : 'Importar'}
                </button>
            </div>

            {error && (
                <div className="import-error">{error}</div>
            )}

            {playlists.length === 0 ? (
                <div className="empty-state">
                    <svg width="48" height="48" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24" style={{ opacity: 0.3 }}>
                        <rect x="3" y="3" width="18" height="18" rx="2"/><path d="M10 9l5 3-5 3V9z" fill="currentColor" stroke="none"/>
                    </svg>
                    <span>Todavía no importaste ninguna playlist.</span>
                    <span style={{ fontSize: 12, opacity: 0.6 }}>Pegá tu URL M3U arriba y hacé clic en Importar.</span>
                </div>
            ) : (
                <div className="playlists-section">
                    <h2>Mis playlists ({playlists.length})</h2>
                    {playlists.map((pl) => (
                        <div className="playlist-card" key={pl.id}>
                            <div className="playlist-icon">
                                <PlaylistIcon />
                            </div>
                            <div className="playlist-info">
                                <h3>{pl.name}</h3>
                                <p>{pl.channelCount?.toLocaleString('es-ES')} canales · Importado {formatDate(pl.importedAt)}</p>
                            </div>
                            <div className="playlist-actions">
                                <button
                                    className="btn-ghost"
                                    onClick={() => handleRefresh(pl.id)}
                                    disabled={refreshingId === pl.id}
                                    title="Actualizar playlist"
                                >
                                    <RefreshIcon /> {refreshingId === pl.id ? ' Actualizando…' : ' Actualizar'}
                                </button>
                                <button
                                    className="btn-ghost"
                                    onClick={() => onSelect(pl)}
                                    title="Ver canales"
                                    style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                                >
                                    Ver <ArrowIcon />
                                </button>
                                <button
                                    className="btn-danger"
                                    onClick={() => handleDelete(pl.id)}
                                    disabled={deletingId === pl.id}
                                    title="Eliminar playlist"
                                >
                                    <TrashIcon />
                                </button>
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
