import React, { useState } from 'react';
import { login, register, getBackendUrl, setBackendUrl } from '../api.js';

export default function LoginView({ onAuthenticated }) {
    const [mode, setMode] = useState('login'); // 'login' | 'register'
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [backendUrl, setBackendUrlState] = useState(getBackendUrl());
    const [showUrl, setShowUrl] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!username.trim() || !password) return;
        setLoading(true);
        setError(null);

        try {
            const cleanUrl = backendUrl.trim().replace(/\/$/, '');
            setBackendUrl(cleanUrl);

            let data;
            if (mode === 'login') {
                data = await login(username.trim(), password);
            } else {
                data = await register(username.trim(), password);
            }
            onAuthenticated({ username: data.username, role: data.role });
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="login-page">
            <div className="login-backdrop" />

            <div className="login-card">
                {/* Logo */}
                <div className="login-logo">
                    <svg width="32" height="32" fill="var(--primary)" viewBox="0 0 24 24">
                        <polygon points="5 3 19 12 5 21 5 3" />
                    </svg>
                    <span>ReusStreamBox</span>
                </div>

                <h2 className="login-title">
                    {mode === 'login' ? 'Iniciar sesión' : 'Crear cuenta'}
                </h2>
                <p className="login-subtitle">
                    {mode === 'login'
                        ? 'Accede a tu contenido IPTV'
                        : 'Crea tu cuenta para acceder'}
                </p>

                <form className="login-form" onSubmit={handleSubmit}>
                    <div className="login-field">
                        <label>Usuario</label>
                        <input
                            type="text"
                            placeholder="tu_usuario"
                            value={username}
                            onChange={(e) => setUsername(e.target.value)}
                            disabled={loading}
                            autoFocus
                            autoComplete="username"
                        />
                    </div>

                    <div className="login-field">
                        <label>Contraseña</label>
                        <input
                            type="password"
                            placeholder="••••••••"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            disabled={loading}
                            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                        />
                    </div>

                    {error && (
                        <div className="login-error">
                            <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                                <circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" />
                            </svg>
                            {error}
                        </div>
                    )}

                    <button
                        type="submit"
                        className="btn-primary login-submit"
                        disabled={loading || !username.trim() || !password}
                    >
                        {loading
                            ? (mode === 'login' ? 'Entrando…' : 'Creando cuenta…')
                            : (mode === 'login' ? 'Entrar' : 'Crear cuenta')}
                    </button>
                </form>

                <div className="login-switch">
                    {mode === 'login' ? (
                        <>¿No tienes cuenta? <button className="btn-link" onClick={() => { setMode('register'); setError(null); }}>Regístrate</button></>
                    ) : (
                        <>¿Ya tienes cuenta? <button className="btn-link" onClick={() => { setMode('login'); setError(null); }}>Inicia sesión</button></>
                    )}
                </div>

                {/* URL del backend (avanzado) */}
                <div className="login-advanced">
                    <button
                        type="button"
                        className="btn-link login-advanced-toggle"
                        onClick={() => setShowUrl(!showUrl)}
                    >
                        <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                            <circle cx="12" cy="12" r="3" />
                            <path d="M19.071 4.929a10 10 0 010 14.142M4.929 4.929a10 10 0 000 14.142" />
                        </svg>
                        Configuración del servidor
                    </button>
                    {showUrl && (
                        <div className="login-field" style={{ marginTop: 8 }}>
                            <label>URL del backend</label>
                            <input
                                type="url"
                                placeholder="http://localhost:3001"
                                value={backendUrl}
                                onChange={(e) => setBackendUrlState(e.target.value)}
                                disabled={loading}
                            />
                            <span className="login-hint">Dirección de tu servidor IPTV backend</span>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
