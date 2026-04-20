import React, { useEffect, useRef, useState, useCallback } from 'react';
import Hls from 'hls.js';
import mpegts from 'mpegts.js';

function formatTime(s) {
    if (!s || !isFinite(s)) return '0:00';
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = Math.floor(s % 60);
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
    return `${m}:${String(sec).padStart(2, '0')}`;
}

export default function Player({ channel, onClose }) {
    const videoRef = useRef(null);
    const hlsRef = useRef(null);
    const containerRef = useRef(null);
    const hideTimer = useRef(null);
    const vodDurationRef = useRef(0);   // preserve duration across audio track switches
    const vlcAudioTrackRef = useRef(-1); // current VLC audio track (-1 = not using VLC)
    const vlcTimeOffsetRef = useRef(0);  // VLC stream started at this position (seconds)
    const seekBarRef = useRef(null);     // direct ref to range input (uncontrolled)
    const isSeeking = useRef(false);     // true while user is dragging the seek bar
    const channelRef = useRef(channel);  // always up-to-date channel (avoids stale closure)

    const [isPlaying, setIsPlaying] = useState(true);
    const [isMuted, setIsMuted] = useState(false);
    const [volume, setVolume] = useState(1);
    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [isFullscreen, setIsFullscreen] = useState(false);
    const [showUI, setShowUI] = useState(true);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [proxyPort, setProxyPort] = useState(19876);
    const [audioTracks, setAudioTracks] = useState([]);
    const [activeAudioTrack, setActiveAudioTrack] = useState(-1);
    const [showAudioMenu, setShowAudioMenu] = useState(false);
    const [hoverPos, setHoverPos] = useState({ x: null, time: null });

    // Keep channelRef in sync
    useEffect(() => { channelRef.current = channel; }, [channel]);

    // Disable window dragging while player is open (sidebar drag blocks controls in windowed mode)
    useEffect(() => {
        window.api?.setWindowMovable?.(false);
        return () => { window.api?.setWindowMovable?.(true); };
    }, []);

    useEffect(() => {
        if (window.api?.getProxyPort) {
            window.api.getProxyPort().then((p) => { if (p) setProxyPort(p); });
        }
    }, []);

    // Native DOM seek listeners — bypasses React event system entirely
    useEffect(() => {
        const bar = seekBarRef.current;
        if (!bar) return;

        const onDown = () => { isSeeking.current = true; };

        const doSeek = () => {
            if (!isSeeking.current) return;
            isSeeking.current = false;
            const seekTo = Number(bar.value);
            console.log('[seek] committing seek to:', seekTo, 'channel:', channelRef.current?.url);
            commitSeekNative(seekTo);
        };

        bar.addEventListener('mousedown', onDown);
        bar.addEventListener('touchstart', onDown, { passive: true });
        bar.addEventListener('mouseup', doSeek);
        bar.addEventListener('touchend', doSeek);
        // Fallback: capture release even if mouse left the element
        document.addEventListener('mouseup', doSeek);

        return () => {
            bar.removeEventListener('mousedown', onDown);
            bar.removeEventListener('touchstart', onDown);
            bar.removeEventListener('mouseup', doSeek);
            bar.removeEventListener('touchend', doSeek);
            document.removeEventListener('mouseup', doSeek);
        };
        // Re-attach when seekBar becomes available (duration change shows the bar)
    }, [duration]); // eslint-disable-line react-hooks/exhaustive-deps

    const resetHideTimer = useCallback(() => {
        setShowUI(true);
        clearTimeout(hideTimer.current);
        hideTimer.current = setTimeout(() => setShowUI(false), 3000);
    }, []);

    const mpegtsRef = useRef(null);
    const vlcPortRef = useRef(null);
    const [vlcLoading, setVlcLoading] = useState(false);

    // ── Helpers ────────────────────────────────────────
    const toProxy = (url) => `http://127.0.0.1:${proxyPort}/?url=${encodeURIComponent(url)}`;

    const getHlsUrl = (url) => {
        if (/\.m3u8/i.test(url)) return url;
        const replaced = url.replace(/\.(mkv|avi|mov|flv|mpeg|mpg)(\?|$)/i, '.m3u8$2');
        if (replaced !== url) return replaced;
        try {
            const u = new URL(url);
            const lastSegment = u.pathname.split('/').pop() || '';
            if (!lastSegment.includes('.')) {
                u.pathname = u.pathname.replace(/\/?$/, '.m3u8');
                return u.toString();
            }
        } catch { }
        return null;
    };

    const isTsUrl = (url) => /\.ts(\?|$)/i.test(url);
    const isMp4Url = (url) => /\.(mp4|mov)(\?|$)/i.test(url);

    // Same type detection as CatalogView (priority: series > movies > live)
    const SERIES_KW = /\b(serie|series|show|season|temporada|episode)\b/i;
    const MOVIE_KW = /\b(movie|pelicula|pelicul|film|vod|cine|cinema)\b/i;
    const LIVE_KW = /\b(live|canal|tv|news|sport|deporte|entertainment|noticias|channel|cadena|tele|radio)\b/i;
    const detectType = (group) => {
        if (SERIES_KW.test(group)) return 'series';
        if (MOVIE_KW.test(group)) return 'movies';
        if (LIVE_KW.test(group)) return 'live';
        return 'other';
    };

    // ══════════════════════════════════════════════════════
    //  PLAYBACK ENGINE — same logic as IPTV Smarters Pro
    //  Live TV  → VLC transcode FIRST (handles any codec)
    //  VOD      → hls.js / native (H.264)
    // ══════════════════════════════════════════════════════
    useEffect(() => {
        const video = videoRef.current;
        if (!video || !channel?.url) return;

        setError(null);
        setLoading(true);
        setCurrentTime(0);
        setDuration(0);
        vodDurationRef.current = 0;
        vlcAudioTrackRef.current = -1;
        vlcTimeOffsetRef.current = 0;
        setVlcLoading(false);
        setAudioTracks([]);
        setActiveAudioTrack(-1);
        setShowAudioMenu(false);

        const url = channel.url;
        let destroyed = false;
        const timers = [];
        const addTimer = (fn, ms) => { const t = setTimeout(fn, ms); timers.push(t); return t; };

        const onPlay = () => setIsPlaying(true);
        const onPause = () => setIsPlaying(false);
        const onTimeUpdate = () => {
            const t = video.currentTime + vlcTimeOffsetRef.current;
            setCurrentTime(t);
            // Keep seek bar in sync unless user is dragging
            if (!isSeeking.current && seekBarRef.current) {
                seekBarRef.current.value = t;
            }
        };
        const onDuration = () => {
            if (isFinite(video.duration) && video.duration > 0) {
                vodDurationRef.current = video.duration;
                setDuration(video.duration);
                if (seekBarRef.current) seekBarRef.current.max = video.duration;
            }
        };
        video.addEventListener('play', onPlay);
        video.addEventListener('pause', onPause);
        video.addEventListener('timeupdate', onTimeUpdate);
        video.addEventListener('durationchange', onDuration);

        const destroyPlayers = () => {
            if (hlsRef.current) { hlsRef.current.destroy(); hlsRef.current = null; }
            if (mpegtsRef.current) { mpegtsRef.current.destroy(); mpegtsRef.current = null; }
        };

        // ── Native <video> ──────────────────────────────
        const playNative = (src, onFail) => {
            if (destroyed) return;
            console.log('[player] trying native:', src);
            destroyPlayers();
            video.src = src;
            video.oncanplay = () => { if (!destroyed) setLoading(false); };
            video.onerror = () => {
                if (destroyed) return;
                if (onFail) onFail();
                else { setLoading(false); setError('No se pudo reproducir este contenido.'); }
            };
            video.load();
            video.play().catch(() => { });
        };

        // ── mpegts.js (for VLC transcoded output) ───────
        const playMpegts = (src, live, onFail) => {
            if (destroyed) return;
            console.log('[player] trying mpegts:', src);
            if (!mpegts.getFeatureList().mseLivePlayback) { if (onFail) onFail(); return; }
            destroyPlayers();
            const player = mpegts.createPlayer(
                { type: 'mpegts', url: src, isLive: live },
                { enableWorker: true, lazyLoadMaxDuration: 180, seekType: 'range' }
            );
            mpegtsRef.current = player;
            player.attachMediaElement(video);
            player.load();

            const timeout = addTimer(() => { if (!destroyed && onFail) onFail(); }, 6000);
            const success = () => { clearTimeout(timeout); if (!destroyed) setLoading(false); };

            player.on(mpegts.Events.ERROR, (e) => { console.log('[player] mpegts error:', e); clearTimeout(timeout); if (!destroyed && onFail) onFail(); });
            video.oncanplay = success;
            video.onerror = () => { clearTimeout(timeout); if (!destroyed && onFail) onFail(); };
            video.play().catch(() => { });
        };

        // ── hls.js ──────────────────────────────────────
        const playHls = (hlsSrc, onFail) => {
            if (destroyed) return;
            console.log('[player] trying hls:', hlsSrc);
            destroyPlayers();
            let mediaRecovered = false;
            const hls = new Hls({
                enableWorker: true,
                lowLatencyMode: false,
                backBufferLength: 60,
                manifestLoadingTimeOut: 5000,
                manifestLoadingMaxRetry: 1,
                levelLoadingTimeOut: 6000,
                fragLoadingTimeOut: 12000,
            });
            hlsRef.current = hls;
            hls.loadSource(hlsSrc);
            hls.attachMedia(video);

            // If no real playback after 8s, give up
            const timeout = addTimer(() => { if (!destroyed) onFail(); }, 8000);

            hls.on(Hls.Events.MANIFEST_PARSED, () => {
                if (destroyed) return;
                video.play().catch(() => { });
            });

            video.oncanplay = () => { clearTimeout(timeout); if (!destroyed) setLoading(false); };

            hls.on(Hls.Events.ERROR, (_e, data) => {
                if (destroyed || !data.fatal) return;
                console.log('[player] hls error:', data.type, data.details);
                clearTimeout(timeout);
                if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !mediaRecovered) {
                    mediaRecovered = true;
                    hls.recoverMediaError();
                } else {
                    onFail();
                }
            });
        };

        // ── VLC transcode (same as Smarters Pro engine) ─
        const playVlc = async (rawUrl) => {
            if (destroyed) return;
            if (!window.api?.vlcStreamStart) {
                setLoading(false);
                setError('VLC no está instalado. Descárgalo en videolan.org');
                return;
            }
            console.log('[player] VLC transcode:', rawUrl);
            setVlcLoading(true);
            const result = await window.api.vlcStreamStart(rawUrl);
            if (destroyed) return;
            setVlcLoading(false);
            if (!result.ok) {
                setLoading(false);
                setError(result.error);
                return;
            }
            vlcPortRef.current = result.port;
            // VLC outputs H.264+MP3 TS on local HTTP — mpegts.js can play it
            playMpegts(result.url, true, () => playNative(result.url));
        };

        // ══ ROUTING ═════════════════════════════════════
        // Detect live TV using same priority as CatalogView (series/movies checked FIRST)
        const groupType = detectType(channel.group || '');
        // Xtream Codes: /live/user/pass/ID or /user/pass/ID (no extension, not in /movie/ or /series/)
        const isXtreamLive = /\/[^/]+\/[^/]+\/\d+$/.test(url) && !/\/(movie|series)\//i.test(url);
        const isLive = groupType === 'live' || /\/(live)\//i.test(url) || isTsUrl(url) || isXtreamLive;

        if (isLive) {
            // ★ LIVE TV → direct playback only (hls.js / mpegts.js / native)
            if (/\.m3u8/i.test(url)) {
                // Explicit HLS URL → hls.js → mpegts → native
                playHls(toProxy(url), () => playMpegts(toProxy(url), true, () => playNative(toProxy(url))));
            } else if (isTsUrl(url)) {
                // .ts extension → mpegts → native
                playMpegts(toProxy(url), true, () => playNative(toProxy(url)));
            } else {
                // No extension (Xtream Codes) → mpegts → native (skip HLS, it fails)
                playMpegts(toProxy(url), true, () => playNative(toProxy(url)));
            }
        } else if (/\.m3u8/i.test(url)) {
            // HLS playlist → hls.js, native fallback
            playHls(toProxy(url), () => playNative(url));
        } else {
            // ★ MOVIES / SERIES → HLS first (enables audio track selection)
            // If manifest loads in ~3s → HLS with audio tracks
            // If fails → instant fallback to native direct
            const hlsUrl = Hls.isSupported() ? getHlsUrl(url) : null;
            if (hlsUrl) {
                playHls(toProxy(hlsUrl), () => playNative(url));
            } else {
                playNative(url);
            }
        }

        return () => {
            destroyed = true;
            timers.forEach(clearTimeout);
            destroyPlayers();
            if (vlcPortRef.current && window.api?.vlcStreamStop) {
                window.api.vlcStreamStop(vlcPortRef.current);
                vlcPortRef.current = null;
            }
            video.removeEventListener('play', onPlay);
            video.removeEventListener('pause', onPause);
            video.removeEventListener('timeupdate', onTimeUpdate);
            video.removeEventListener('durationchange', onDuration);
            video.onerror = null;
            video.oncanplay = null;
            video.src = '';
            video.load();
        };
    }, [channel?.url, proxyPort]);

    // ── Audio track detection via VLC probe ─────────────
    useEffect(() => {
        if (!channel?.url || !window.api?.probeAudioTracks) return;
        let cancelled = false;

        // Probe in background — don't block playback
        window.api.probeAudioTracks(channel.url).then((tracks) => {
            if (cancelled || !tracks || tracks.length < 2) return;
            console.log('[player] detected audio tracks:', tracks);
            setAudioTracks(tracks);

            // Preferred languages in priority order
            const PREF_LANGS = ['es', 'spa', 'esp', 'español', 'espanol', 'lat', 'latino', 'latam', 'la'];
            const preferred = tracks.find(t =>
                PREF_LANGS.includes((t.lang || '').toLowerCase()) ||
                /espa[ñn]ol|spanish|latino|latam/i.test(t.label || '')
            );

            const autoTrack = preferred || tracks[0];
            setActiveAudioTrack(autoTrack.id);

            // Always switch to preferred language via VLC when detected.
            // Native player (hls.js/browser) may not select the same default as VLC's probe order.
            // MKV containers often flag English as default even when Latino is track 0 in probe.
            if (preferred) {
                console.log('[player] auto-switching to preferred language:', preferred.label, preferred.lang);
                vlcAudioTrackRef.current = -1; // reset so the duplicate-check passes
                if (!cancelled) switchAudioTrack(preferred.id);
            }
        });

        return () => { cancelled = true; };
    }, [channel?.url]); // eslint-disable-line react-hooks/exhaustive-deps

    const switchAudioTrack = async (trackId) => {
        setShowAudioMenu(false);
        if (trackId === activeAudioTrack) return;
        setActiveAudioTrack(trackId);
        vlcAudioTrackRef.current = trackId;
        vlcTimeOffsetRef.current = 0; // reset offset when switching audio track

        // Re-play via VLC transcode with selected audio track
        if (!window.api?.vlcStreamStart) return;

        // Stop current VLC stream if any
        if (vlcPortRef.current && window.api?.vlcStreamStop) {
            await window.api.vlcStreamStop(vlcPortRef.current);
            vlcPortRef.current = null;
        }

        setLoading(true);
        setVlcLoading(true);
        const track = audioTracks.find(t => t.id === trackId);
        const result = await window.api.vlcStreamStart(channel.url, trackId, 0, track?.lang);
        setVlcLoading(false);

        if (!result.ok) {
            setLoading(false);
            setError(result.error);
            return;
        }

        vlcPortRef.current = result.port;
        const video = videoRef.current;
        if (!video) return;

        // Destroy existing players
        if (hlsRef.current) { hlsRef.current.destroy(); hlsRef.current = null; }
        if (mpegtsRef.current) { mpegtsRef.current.destroy(); mpegtsRef.current = null; }

        // Restore known duration so seek bar stays visible
        if (vodDurationRef.current > 0) {
            setDuration(vodDurationRef.current);
        }

        // Probe already confirmed data is flowing — connect immediately
        // Use isLive:true so mpegts reads sequentially (VLC doesn't support Range requests)
        const restoreDuration = () => {
            if (vodDurationRef.current > 0) setDuration(vodDurationRef.current);
        };

        if (mpegts.getFeatureList().mseLivePlayback) {
            const player = mpegts.createPlayer(
                { type: 'mpegts', url: result.url, isLive: true },
                { enableWorker: true, liveBufferLatencyChasing: false, liveSync: false }
            );
            mpegtsRef.current = player;
            player.attachMediaElement(video);
            player.load();
            video.oncanplay = () => { setLoading(false); restoreDuration(); };
            video.onerror = () => { setLoading(false); restoreDuration(); };
            video.play().catch(() => { });
        } else {
            video.src = result.url;
            video.oncanplay = () => { setLoading(false); restoreDuration(); };
            video.onerror = () => { setLoading(false); restoreDuration(); };
            video.load();
            video.play().catch(() => { });
        }
    };

    // ── Keyboard controls ──────────────────────────────
    useEffect(() => {
        const onKey = (e) => {
            if (e.key === 'Escape') { onClose(); return; }
            if (e.key === ' ' || e.key === 'k') { togglePlay(); resetHideTimer(); }
            if (e.key === 'f') toggleFullscreen();
            if (e.key === 'm') toggleMute();
            if (e.key === 'ArrowLeft') { videoRef.current && (videoRef.current.currentTime -= 10); }
            if (e.key === 'ArrowRight') { videoRef.current && (videoRef.current.currentTime += 10); }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose, resetHideTimer]);

    // ── Hide UI on idle ────────────────────────────────
    useEffect(() => {
        resetHideTimer();
        return () => clearTimeout(hideTimer.current);
    }, [resetHideTimer]);

    useEffect(() => {
        const onChange = () => setIsFullscreen(!!document.fullscreenElement);
        document.addEventListener('fullscreenchange', onChange);
        return () => document.removeEventListener('fullscreenchange', onChange);
    }, []);

    const togglePlay = () => {
        const v = videoRef.current;
        if (!v) return;
        if (v.paused) v.play().catch(() => { });
        else v.pause();
    };

    const toggleMute = () => {
        const v = videoRef.current;
        if (!v) return;
        v.muted = !v.muted;
        setIsMuted(v.muted);
    };

    const toggleFullscreen = () => {
        if (!document.fullscreenElement) {
            containerRef.current?.requestFullscreen().catch(() => { });
        } else {
            document.exitFullscreen().catch(() => { });
        }
    };

    const commitSeek = async (seekTo) => {
        const v = videoRef.current;
        if (!v) return;

        // VLC stream — restart VLC at new position
        if (vlcAudioTrackRef.current >= 0 && window.api?.vlcStreamStart) {
            if (vlcPortRef.current && window.api?.vlcStreamStop) {
                await window.api.vlcStreamStop(vlcPortRef.current);
                vlcPortRef.current = null;
            }
            vlcTimeOffsetRef.current = seekTo;
            setCurrentTime(seekTo);
            if (vodDurationRef.current > 0) {
                setDuration(vodDurationRef.current);
                if (seekBarRef.current) {
                    seekBarRef.current.max = vodDurationRef.current;
                    seekBarRef.current.value = seekTo;
                }
            }
            setLoading(true);

            const inputUrl = channel?.url || channelRef.current?.url;
            console.log('[seek] vlcStreamStart url:', inputUrl, 'track:', vlcAudioTrackRef.current, 'start:', seekTo);
            if (!inputUrl) { setLoading(false); setError('URL de canal inválida'); return; }
            const result = await window.api.vlcStreamStart(inputUrl, vlcAudioTrackRef.current, seekTo);
            if (!result.ok) { setLoading(false); return; }
            vlcPortRef.current = result.port;

            if (hlsRef.current) { hlsRef.current.destroy(); hlsRef.current = null; }
            if (mpegtsRef.current) { mpegtsRef.current.destroy(); mpegtsRef.current = null; }

            // Probe already confirmed data is flowing — connect immediately
            if (mpegts.getFeatureList().mseLivePlayback) {
                const player = mpegts.createPlayer(
                    { type: 'mpegts', url: result.url, isLive: true },
                    { enableWorker: true, liveBufferLatencyChasing: false, liveSync: false }
                );
                mpegtsRef.current = player;
                player.attachMediaElement(v);
                player.load();
                v.oncanplay = () => {
                    setLoading(false);
                    if (vodDurationRef.current > 0) setDuration(vodDurationRef.current);
                };
                v.play().catch(() => { });
            } else {
                v.src = result.url;
                v.oncanplay = () => { setLoading(false); };
                v.load();
                v.play().catch(() => { });
            }
            return;
        }

        // Normal seek for native/hls playback
        v.currentTime = seekTo;
    };

    // Alias for native DOM listeners (same logic, uses channelRef)
    const commitSeekNative = (seekTo) => commitSeek(seekTo);


    const handleVolume = (e) => {
        const val = Number(e.target.value);
        setVolume(val);
        if (videoRef.current) {
            videoRef.current.volume = val;
            videoRef.current.muted = val === 0;
            setIsMuted(val === 0);
        }
    };

    const isLive = !isFinite(duration) || duration === 0;

    return (
        <div
            ref={containerRef}
            className="player-overlay"
            onMouseMove={resetHideTimer}
            onClick={resetHideTimer}
            style={{ cursor: showUI ? 'default' : 'none' }}
        >
            <video
                ref={videoRef}
                className="player-video"
                playsInline
                autoPlay
                onClick={togglePlay}
            />

            {loading && !error && (
                <div className="player-loading">
                    <div className="spinner" />
                    {vlcLoading && (
                        <p style={{ color: '#aaa', marginTop: 16, fontSize: 14 }}>
                            Iniciando VLC para este canal…
                        </p>
                    )}
                </div>
            )}

            {error && (
                <div className="player-error">
                    <svg width="48" height="48" fill="none" stroke="#e53935" strokeWidth="1.5" viewBox="0 0 24 24">
                        <circle cx="12" cy="12" r="10" /><path d="M12 8v4M12 16h.01" />
                    </svg>
                    <p>{error}</p>
                    <button className="btn-primary" onClick={() => { setError(null); setLoading(true); }}>
                        Reintentar
                    </button>
                    <button className="btn-ghost" onClick={onClose}>Cerrar</button>
                </div>
            )}

            <div className={`player-ui ${showUI && !error ? '' : 'hidden'}`} style={error ? { pointerEvents: 'none' } : undefined}>
                {/* Header */}
                <div className="player-header">
                    <div>
                        <div className="player-title">{channel.name}</div>
                        <div className="player-subtitle">{channel.group}</div>
                    </div>
                    <button className="player-close" onClick={onClose}>
                        <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                            <path d="M18 6L6 18M6 6l12 12" />
                        </svg>
                        Cerrar
                    </button>
                </div>

                {/* Spacer (click to toggle play) */}
                <div className="player-spacer" onClick={togglePlay} />

                {/* Controls */}
                <div className="player-controls">
                    {/* Progress bar */}
                    {!isLive && (
                        <div
                            className="player-progress"
                            onMouseMove={(e) => {
                                const rect = e.currentTarget.getBoundingClientRect();
                                const x = e.clientX - rect.left;
                                const pct = Math.max(0, Math.min(1, x / rect.width));
                                setHoverPos({ x, time: pct * (duration || 0) });
                            }}
                            onMouseLeave={() => setHoverPos({ x: null, time: null })}
                        >
                            {/* Hover tooltip */}
                            {hoverPos.x !== null && hoverPos.time !== null && (
                                <div
                                    className="player-progress-tooltip"
                                    style={{ left: hoverPos.x }}
                                >
                                    {formatTime(hoverPos.time)}
                                </div>
                            )}
                            <div
                                className="player-progress-fill"
                                style={{ width: `${(currentTime / duration) * 100}%` }}
                            />
                            <input
                                ref={seekBarRef}
                                type="range"
                                min="0"
                                max={duration || 0}
                                step="1"
                                defaultValue="0"
                            />
                        </div>
                    )}

                    <div className="player-buttons">
                        {/* Play/Pause */}
                        <button className="ctrl-btn play" onClick={togglePlay} title={isPlaying ? 'Pausa' : 'Reproducir'}>
                            {isPlaying ? (
                                <svg width="20" height="20" fill="currentColor" viewBox="0 0 24 24">
                                    <path d="M6 4h4v16H6V4zm8 0h4v16h-4V4z" />
                                </svg>
                            ) : (
                                <svg width="20" height="20" fill="currentColor" viewBox="0 0 24 24">
                                    <path d="M8 5v14l11-7L8 5z" />
                                </svg>
                            )}
                        </button>

                        {/* Volume */}
                        <div className="volume-group">
                            <button className="ctrl-btn" onClick={toggleMute} title={isMuted ? 'Activar sonido' : 'Silenciar'}>
                                {isMuted || volume === 0 ? (
                                    <svg width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                                        <path d="M11 5L6 9H2v6h4l5 4V5z" /><line x1="23" y1="9" x2="17" y2="15" /><line x1="17" y1="9" x2="23" y2="15" />
                                    </svg>
                                ) : (
                                    <svg width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                                        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                                        <path d="M19.07 4.93a10 10 0 010 14.14M15.54 8.46a5 5 0 010 7.07" />
                                    </svg>
                                )}
                            </button>
                            <input
                                type="range"
                                className="volume-slider"
                                min="0"
                                max="1"
                                step="0.05"
                                value={isMuted ? 0 : volume}
                                onChange={handleVolume}
                            />
                        </div>

                        {/* Time */}
                        <div className="time-display">
                            {isLive
                                ? <span style={{ color: '#e53935', fontWeight: 700 }}>● EN VIVO</span>
                                : `${formatTime(currentTime)} / ${formatTime(duration)}`
                            }
                        </div>

                        {/* Right controls */}
                        <div className="player-right">
                            {/* Audio track selector */}
                            {audioTracks.length > 1 && (
                                <div style={{ position: 'relative' }}>
                                    <button
                                        className="ctrl-btn"
                                        onClick={() => setShowAudioMenu(!showAudioMenu)}
                                        title="Pista de audio"
                                    >
                                        <svg width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                                            <path d="M9 18V5l12-2v13" />
                                            <circle cx="6" cy="18" r="3" />
                                            <circle cx="18" cy="16" r="3" />
                                        </svg>
                                    </button>
                                    {showAudioMenu && (
                                        <div className="audio-track-menu">
                                            <div className="audio-track-title">Pista de Audio</div>
                                            {audioTracks.map((t) => (
                                                <button
                                                    key={t.id}
                                                    className={`audio-track-item ${activeAudioTrack === t.id ? 'active' : ''}`}
                                                    onClick={() => switchAudioTrack(t.id)}
                                                >
                                                    <span className="audio-track-dot">{activeAudioTrack === t.id ? '●' : '○'}</span>
                                                    <span>{t.label}</span>
                                                    {t.lang && <span className="audio-track-lang">{t.lang.toUpperCase()}</span>}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}

                            <button className="ctrl-btn" onClick={toggleFullscreen} title="Pantalla completa">
                                {isFullscreen ? (
                                    <svg width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                                        <path d="M8 3v3a2 2 0 01-2 2H3m18 0h-3a2 2 0 01-2-2V3m0 18v-3a2 2 0 012-2h3M3 16h3a2 2 0 012 2v3" />
                                    </svg>
                                ) : (
                                    <svg width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                                        <path d="M8 3H5a2 2 0 00-2 2v3m18 0V5a2 2 0 00-2-2h-3m0 18h3a2 2 0 002-2v-3M3 16v3a2 2 0 002 2h3" />
                                    </svg>
                                )}
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
