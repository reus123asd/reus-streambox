import React, { useState, useEffect } from 'react';
import CatalogView from './components/CatalogView.jsx';
import Player from './components/Player.jsx';
import LoginView from './components/LoginView.jsx';
import { isTokenValid, getStoredUser, clearSession, fetchChannels, refreshChannels } from './api.js';

class ErrorBoundary extends React.Component {
    constructor(props) { super(props); this.state = { error: null }; }
    static getDerivedStateFromError(e) { return { error: e }; }
    render() {
        if (this.state.error) {
            return (
                <div style={{ padding: 40, color: '#fff', background: '#0d0d14', minHeight: '100vh', fontFamily: 'monospace' }}>
                    <h2 style={{ color: '#e50914' }}>Error de renderizado</h2>
                    <pre style={{ color: '#ff9999', whiteSpace: 'pre-wrap', marginTop: 16 }}>
                        {this.state.error?.message}{'\n\n'}{this.state.error?.stack}
                    </pre>
                    <button onClick={() => this.setState({ error: null })} style={{ marginTop: 24, padding: '10px 20px', background: '#e50914', color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer' }}>
                        Reintentar
                    </button>
                </div>
            );
        }
        return this.props.children;
    }
}

export default function App() {
    // Auth: null = comprobando, false = no autenticado, { username, role } = autenticado
    const [user, setUser] = useState(null);
    const [channels, setChannels] = useState([]);
    const [loadingChannels, setLoadingChannels] = useState(false);
    const [channelsError, setChannelsError] = useState(null);
    const [playing, setPlaying] = useState(null); // { name, url, logo, group }
    const [view, setView] = useState('home'); // 'home' | 'live' | 'movies' | 'series' | 'favorites' | 'settings'
    const [heroImage, setHeroImage] = useState(null);
    const [refreshing, setRefreshing] = useState(false);

    // Verificar sesión al iniciar
    useEffect(() => {
        if (isTokenValid()) {
            const stored = getStoredUser();
            setUser(stored);
        } else {
            setUser(false);
        }
    }, []);

    // Cargar canales cuando el usuario se autentica
    useEffect(() => {
        if (user) {
            loadChannels();
        }
    }, [user]);

    const loadChannels = async () => {
        setLoadingChannels(true);
        setChannelsError(null);
        try {
            const list = await fetchChannels();
            setChannels(list);
        } catch (err) {
            setChannelsError(err.message);
        } finally {
            setLoadingChannels(false);
        }
    };

    const handleLogout = () => {
        clearSession();
        setUser(false);
        setChannels([]);
        setPlaying(null);
        setView('home');
    };

    const handleRefreshChannels = async () => {
        setRefreshing(true);
        try {
            await refreshChannels();
            await loadChannels();
        } catch (err) {
            setChannelsError(err.message);
        } finally {
            setRefreshing(false);
        }
    };

    // Aún verificando sesión
    if (user === null) {
        return (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', background: '#0d0d14', color: '#fff', fontSize: 16 }}>
                Cargando…
            </div>
        );
    }

    // No autenticado → mostrar login
    if (user === false) {
        return (
            <ErrorBoundary>
                <LoginView onAuthenticated={(u) => setUser(u)} />
            </ErrorBoundary>
        );
    }

    const NavItem = ({ id, label, iconPath }) => (
        <button
            className={`nav-btn ${view === id ? 'active' : ''}`}
            onClick={() => setView(id)}
            title={label}
        >
            <svg width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                <path d={iconPath} />
            </svg>
            <span>{label}</span>
        </button>
    );

    return (
        <ErrorBoundary>
            <div className={`app-root${playing ? ' player-active' : ''}`}>
                {/* Dynamic Background */}
                <div className="app-backdrop" style={{ backgroundImage: heroImage ? `url(${heroImage})` : 'none' }}></div>
                <div className="app-backdrop-overlay"></div>

                {playing && (
                    <Player
                        channel={playing}
                        onClose={() => setPlaying(null)}
                    />
                )}

                <div className="sidebar">
                    <div className="sidebar-logo">
                        <svg width="24" height="24" fill="var(--primary)" stroke="var(--primary)" strokeWidth="2" viewBox="0 0 24 24">
                            <polygon points="5 3 19 12 5 21 5 3" stroke="none" />
                        </svg>
                        <span className="logo-text">ReusStreamBox</span>
                    </div>

                    <nav className="sidebar-nav">
                        <NavItem id="home" label="Home" iconPath="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                        <NavItem id="live" label="TV" iconPath="M2 7v10a2 2 0 002 2h16a2 2 0 002-2V7M12 17v4M8 21h8M2 7l10-4 10 4" />
                        <NavItem id="movies" label="Movies" iconPath="M19.5 13.572l-7.5 7.428l-7.5 -7.428m0 0a5 5 0 1 1 7.5 -6.566a5 5 0 1 1 7.5 6.572" />
                        <NavItem id="series" label="Series" iconPath="M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2m11 0v16m-6 -16v16" />
                        <NavItem id="favorites" label="Favorites" iconPath="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" />
                        <NavItem id="settings" label="Settings" iconPath="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                    </nav>
                </div>

                <main className="main-content">
                    {view === 'settings' ? (
                        <div className="account-view">
                            <h1>Mi cuenta</h1>
                            <p className="subtitle">Gestiona tu sesión y los canales.</p>

                            <div className="account-card">
                                <div className="account-info">
                                    <div className="account-avatar">
                                        <svg width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24">
                                            <path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2" /><circle cx="12" cy="7" r="4" />
                                        </svg>
                                    </div>
                                    <div>
                                        <div className="account-username">{user.username}</div>
                                        <div className="account-role">{user.role === 'admin' ? 'Administrador' : 'Usuario'}</div>
                                    </div>
                                </div>

                                <div className="account-stats">
                                    <div className="stat-item">
                                        <span className="stat-value">{channels.length.toLocaleString('es-ES')}</span>
                                        <span className="stat-label">Canales disponibles</span>
                                    </div>
                                </div>

                                <div className="account-actions">
                                    {user.role === 'admin' && (
                                        <button
                                            className="btn-ghost"
                                            onClick={handleRefreshChannels}
                                            disabled={refreshing}
                                        >
                                            <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                                                <path d="M23 4v6h-6" /><path d="M1 20v-6h6" />
                                                <path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15" />
                                            </svg>
                                            {refreshing ? ' Actualizando canales…' : ' Actualizar canales'}
                                        </button>
                                    )}
                                    <button className="btn-danger" onClick={handleLogout}>
                                        <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                                            <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" />
                                        </svg>
                                        {' '}Cerrar sesión
                                    </button>
                                </div>

                                {channelsError && (
                                    <div className="import-error" style={{ marginTop: 16 }}>{channelsError}</div>
                                )}
                            </div>
                        </div>
                    ) : loadingChannels ? (
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '60vh', gap: 16, color: 'rgba(255,255,255,0.5)' }}>
                            <svg width="40" height="40" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24" style={{ animation: 'spin 1s linear infinite' }}>
                                <path d="M23 4v6h-6" /><path d="M1 20v-6h6" />
                                <path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15" />
                            </svg>
                            <span>Cargando canales…</span>
                        </div>
                    ) : channelsError && channels.length === 0 ? (
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '60vh', gap: 16, color: 'rgba(255,255,255,0.6)', textAlign: 'center', padding: '0 32px' }}>
                            <svg width="48" height="48" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24" style={{ opacity: 0.4 }}>
                                <circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" />
                            </svg>
                            <div>
                                <p style={{ fontSize: 16, marginBottom: 8 }}>No se pudo conectar al servidor</p>
                                <p style={{ fontSize: 13, opacity: 0.7, marginBottom: 20 }}>{channelsError}</p>
                                <button className="btn-primary" onClick={loadChannels}>Reintentar</button>
                            </div>
                        </div>
                    ) : (
                        <CatalogView
                            channels={channels}
                            playlist={{ id: 'backend', name: 'Mis Canales', channelCount: channels.length }}
                            onPlay={setPlaying}
                            activeTab={view === 'home' ? null : view}
                            onHeroChange={setHeroImage}
                        />
                    )}
                </main>
            </div>
        </ErrorBoundary>
    );
}
