import React, { useState, useMemo, useEffect, useRef } from 'react';

// ── Type detection ─────────────────────────────────────
const LIVE_KW = /\b(live|canal|tv|news|sport|deporte|entertainment|noticias|channel|cadena|tele|radio)\b/i;
const MOVIE_KW = /\b(movie|pelicula|pelicul|film|vod|cine|cinema)\b/i;
const SERIES_KW = /\b(series?|shows?|seasons?|temporadas?|episodes?|telenovelas?|novelas?|doramas?|animes?|cartoons?|mangas?|k-drama|kdrama|soaps?|miniseries?|webseries?)/i;

function detectType(group) {
    if (SERIES_KW.test(group)) return 'series';
    if (MOVIE_KW.test(group)) return 'movies';
    if (LIVE_KW.test(group)) return 'live';
    return 'other';
}

// ── Series name extraction ─────────────────────────────
// Strategy: find the FIRST season/episode marker and cut everything from that point
function extractSeriesName(name) {
    if (!name) return '';
    // These patterns mark where the episode info starts — cut at the first match
    const cutPatterns = [
        /\s+S\d{1,2}\s*E\d{1,2}/i,         // " S01E01" or " S01 E01"
        /\s+T\d{1,2}\s*E\d{1,2}/i,          // " T01E01" or " T01 E01"
        /\s+\d{1,2}x\d{1,2}/i,              // " 1x01"
        /\s+(Season|Temporada|Temp)\s*\d+/i, // " Season 1", " Temporada 1"
        /\s+(Cap|Capitulo|Chapter|Episode|Episodio|Ep)\.?\s*\d+/i, // " Cap 1"
        /\s+T\d{1,2}\b/i,                   // " T01"
        /\s+(Parte|Part|Pt)\s*\d+/i,        // " Parte 1"
    ];

    let cutIndex = name.length;
    for (const pattern of cutPatterns) {
        const match = name.search(pattern);
        if (match !== -1 && match < cutIndex) {
            cutIndex = match;
        }
    }

    let clean = name.substring(0, cutIndex);

    // Also remove tags and trailing noise from the result
    clean = clean
        .replace(/\[.*?\]/g, '')
        .replace(/\(.*?\)/g, '')
        .replace(/\{.*?\}/g, '')
        .replace(/[-–—:]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim();

    return clean || name;
}

// Extract season number from episode name
function extractSeasonNumber(name) {
    if (!name) return 1;
    // Try S01, S01 E01, S1, Season 1, Temporada 1, T01, etc.
    const patterns = [
        /S(\d{1,2})\s*E\d+/i,        // S01E01, S01 E01
        /(\d{1,2})x\d+/i,            // 1x01
        /Season\s*(\d+)/i,           // Season 1
        /Temporada\s*(\d+)/i,        // Temporada 1
        /T(\d{1,2})\b/i,             // T01
    ];

    for (const pattern of patterns) {
        const match = name.match(pattern);
        if (match) return parseInt(match[1], 10);
    }

    return 1; // default to season 1
}

// Group series episodes
function groupSeries(channels) {
    const seriesMap = new Map();

    for (const ch of channels) {
        const baseName = extractSeriesName(ch.name);
        const seasonNum = extractSeasonNumber(ch.name);

        if (!seriesMap.has(baseName)) {
            seriesMap.set(baseName, {
                name: baseName,
                episodes: [],
                seasons: new Map(),
                logo: ch.logo,
                group: ch.group,
            });
        }

        const series = seriesMap.get(baseName);
        series.episodes.push(ch);

        // Organize by season
        if (!series.seasons.has(seasonNum)) {
            series.seasons.set(seasonNum, []);
        }
        series.seasons.get(seasonNum).push(ch);
    }

    // Convert seasons Map to sorted array
    for (const series of seriesMap.values()) {
        series.seasonList = [...series.seasons.entries()]
            .sort((a, b) => a[0] - b[0])
            .map(([num, eps]) => ({ number: num, episodes: eps }));
    }

    return [...seriesMap.values()]
        .filter(s => s.episodes.length > 0)
        .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
}

const TYPE_LABELS = {
    live: 'Canales en Vivo',
    movies: 'Películas',
    series: 'Series y Shows',
    other: 'Otros',
};

const TYPE_ICONS = {
    live: '📺',
    movies: '🎬',
    series: '📺',
    other: '📁',
};

// ── Icons ──────────────────────────────────────────────────
function TvIcon({ size = 24 }) {
    return (
        <svg width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24">
            <rect x="2" y="3" width="20" height="14" rx="2" /><path d="M8 21h8M12 17v4" />
        </svg>
    );
}

function SearchIcon() {
    return (
        <svg className="search-icon" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
            <circle cx="11" cy="11" r="8" /><path d="M21 21l-4.35-4.35" />
        </svg>
    );
}

function PlayIcon() {
    return (
        <svg width="32" height="32" fill="currentColor" viewBox="0 0 24 24">
            <path d="M8 5v14l11-7L8 5z" />
        </svg>
    );
}

const PLACEHOLDER_GRADIENTS = [
    ['#e50914', '#b20710'], ['#e87c00', '#c36600'], ['#f5c518', '#d4a017'],
    ['#00b4d8', '#0077b6'], ['#06d6a0', '#028a60'], ['#7b2d8b', '#5a1f6b'],
    ['#e63946', '#a4262d'], ['#2196f3', '#0d47a1'], ['#ff6b35', '#cc4a1a'],
    ['#8338ec', '#560bad'], ['#3a86ff', '#1a56d6'], ['#fb5607', '#c43e00'],
];

function getPlaceholderStyle(name) {
    if (!name) return { background: 'linear-gradient(135deg, #1a1a2e, #16213e)' };
    const idx = [...name].reduce((acc, c) => acc + c.charCodeAt(0), 0) % PLACEHOLDER_GRADIENTS.length;
    const [c1, c2] = PLACEHOLDER_GRADIENTS[idx];
    return { background: `linear-gradient(135deg, ${c1}, ${c2})` };
}

function CardPlaceholder({ name }) {
    const initial = (name || '?')[0].toUpperCase();
    return (
        <div className="card-poster-fallback card-poster-gradient" style={getPlaceholderStyle(name)}>
            <span className="card-poster-initial">{initial}</span>
        </div>
    );
}

// ── Series Card (for grouped series) ───────────────────────
const SeriesCard = React.memo(function SeriesCard({ series, onSelect }) {
    const [imgError, setImgError] = useState(false);
    const [isHovered, setIsHovered] = useState(false);

    return (
        <div
            className="modern-card"
            onClick={() => onSelect(series)}
            onMouseEnter={() => setIsHovered(true)}
            onMouseLeave={() => setIsHovered(false)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === 'Enter' && onSelect(series)}
        >
            <div className="card-poster">
                {series.logo && !imgError ? (
                    <img
                        src={series.logo}
                        alt={series.name}
                        onError={() => setImgError(true)}
                        loading="lazy"
                        decoding="async"
                    />
                ) : (
                    <CardPlaceholder name={series.name} />
                )}
                <div className="series-episode-badge">{series.episodes.length} episodios</div>
                {isHovered && (
                    <div className="card-hover-overlay">
                        <div className="card-play-btn">
                            <PlayIcon />
                        </div>
                        <div className="card-hover-info">
                            <h3>{series.name}</h3>
                            <p className="card-category">{series.episodes.length} episodios disponibles</p>
                        </div>
                    </div>
                )}
            </div>
            <div className="card-title">{series.name}</div>
        </div>
    );
});

// ── Modern Card (Netflix style) ────────────────────────────
const ModernCard = React.memo(function ModernCard({ channel, onPlay, size = 'normal' }) {
    const [imgError, setImgError] = useState(false);
    const [isHovered, setIsHovered] = useState(false);

    return (
        <div
            className={`modern-card ${size}`}
            onClick={() => onPlay(channel)}
            onMouseEnter={() => setIsHovered(true)}
            onMouseLeave={() => setIsHovered(false)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === 'Enter' && onPlay(channel)}
        >
            <div className="card-poster">
                {channel.logo && !imgError ? (
                    <img
                        src={channel.logo}
                        alt={channel.name}
                        onError={() => setImgError(true)}
                        loading="lazy"
                        decoding="async"
                    />
                ) : (
                    <CardPlaceholder name={channel.name} />
                )}
                {isHovered && (
                    <div className="card-hover-overlay">
                        <div className="card-play-btn">
                            <PlayIcon />
                        </div>
                        <div className="card-hover-info">
                            <h3>{channel.name}</h3>
                            {channel.group && <p className="card-category">{channel.group}</p>}
                        </div>
                    </div>
                )}
            </div>
            <div className="card-title">{channel.name}</div>
        </div>
    );
});

// ── Horizontal Carousel ────────────────────────────────────
const Carousel = React.memo(function Carousel({ title, items, onPlay, onSelect, icon, isSeries }) {
    const scrollRef = useRef(null);
    const [canScrollLeft, setCanScrollLeft] = useState(false);
    const [canScrollRight, setCanScrollRight] = useState(true);

    const checkScroll = () => {
        const el = scrollRef.current;
        if (!el) return;
        setCanScrollLeft(el.scrollLeft > 10);
        setCanScrollRight(el.scrollLeft < el.scrollWidth - el.clientWidth - 10);
    };

    useEffect(() => {
        checkScroll();
        const el = scrollRef.current;
        if (el) el.addEventListener('scroll', checkScroll);
        return () => el?.removeEventListener('scroll', checkScroll);
    }, [items]);

    const scroll = (dir) => {
        const el = scrollRef.current;
        if (!el) return;
        const amount = el.clientWidth * 0.75;
        el.scrollBy({ left: dir === 'left' ? -amount : amount, behavior: 'smooth' });
    };

    if (!items || items.length === 0) return null;

    return (
        <div className="carousel-section">
            <div className="carousel-header">
                <h2>
                    {icon && <span className="carousel-icon">{icon}</span>}
                    {title}
                </h2>
                <span className="carousel-count">{items.length}</span>
            </div>
            <div className="carousel-container">
                {canScrollLeft && (
                    <button className="carousel-nav left" onClick={() => scroll('left')} aria-label="Scroll left">‹</button>
                )}
                <div className="carousel-track" ref={scrollRef}>
                    {isSeries
                        ? items.map((s) => <SeriesCard key={s.name} series={s} onSelect={onSelect} />)
                        : items.map((ch) => <ModernCard key={ch.url} channel={ch} onPlay={onPlay} />)
                    }
                </div>
                {canScrollRight && (
                    <button className="carousel-nav right" onClick={() => scroll('right')} aria-label="Scroll right">›</button>
                )}
            </div>
        </div>
    );
});

// ── Series Detail View ─────────────────────────────────────
const SeriesDetailView = React.memo(function SeriesDetailView({ series, onPlay, onBack }) {
    const [selectedSeason, setSelectedSeason] = useState(series.seasonList[0]?.number || 1);
    const [imgError, setImgError] = useState(false);

    const currentSeason = series.seasonList.find(s => s.number === selectedSeason) || series.seasonList[0];

    return (
        <div className="series-detail-view">
            {/* Header with poster and info */}
            <div className="series-detail-header">
                <button className="back-btn" onClick={onBack}>
                    ← Volver a Series
                </button>
                <div className="series-detail-content">
                    <div className="series-detail-poster">
                        {series.logo && !imgError ? (
                            <img src={series.logo} alt={series.name} onError={() => setImgError(true)} />
                        ) : (
                            <div className="series-poster-fallback">
                                <TvIcon size={64} />
                            </div>
                        )}
                    </div>
                    <div className="series-detail-info">
                        <h1 className="series-detail-title">{series.name}</h1>
                        <div className="series-detail-meta">
                            <span>{series.episodes.length} episodios</span>
                            <span>•</span>
                            <span>{series.seasonList.length} {series.seasonList.length === 1 ? 'temporada' : 'temporadas'}</span>
                        </div>
                        {series.group && <p className="series-detail-category">{series.group}</p>}
                    </div>
                </div>
            </div>

            {/* Season selector */}
            <div className="season-selector-container">
                <label className="season-selector-label">Temporada:</label>
                <div className="season-selector">
                    {series.seasonList.map((season) => (
                        <button
                            key={season.number}
                            className={`season-btn ${selectedSeason === season.number ? 'active' : ''}`}
                            onClick={() => setSelectedSeason(season.number)}
                        >
                            {season.number}
                        </button>
                    ))}
                </div>
            </div>

            {/* Episodes tab */}
            <div className="episodes-section">
                <h3 className="episodes-section-title">Episodios</h3>
                <div className="episode-list">
                    {currentSeason?.episodes.map((ep, idx) => (
                        <div key={ep.url} className="episode-item" onClick={() => onPlay(ep)}>
                            <div className="episode-number">{idx + 1}</div>
                            <div className="episode-info">
                                <h4 className="episode-title">{ep.name}</h4>
                            </div>
                            <button className="episode-play-btn">
                                <PlayIcon />
                            </button>
                        </div>
                    ))}
                </div>
            </div>
        </div>
    );
});

// ── Hero Banner ────────────────────────────────────────────
const HeroBanner = React.memo(function HeroBanner({ channel, onPlay }) {
    const [imgError, setImgError] = useState(false);

    if (!channel) return null;

    return (
        <div className="hero-banner">
            <div className="hero-backdrop">
                {channel.logo && !imgError ? (
                    <img src={channel.logo} alt="" onError={() => setImgError(true)} />
                ) : (
                    <div className="hero-fallback">
                        <TvIcon size={80} />
                    </div>
                )}
                <div className="hero-gradient" />
            </div>
            <div className="hero-content">
                <h1 className="hero-title">{channel.name}</h1>
                {channel.group && <p className="hero-category">{channel.group}</p>}
                <button className="hero-play-btn" onClick={() => onPlay(channel)}>
                    <PlayIcon />
                    <span>Reproducir</span>
                </button>
            </div>
        </div>
    );
});

// ── Main Component ─────────────────────────────────────────
export default function CatalogView({ channels, playlist, onPlay, activeTab = null, onHeroChange }) {
    const [search, setSearch] = useState('');
    const [debouncedSearch, setDebouncedSearch] = useState('');
    const [typePage, setTypePage] = useState(1);
    const [selectedSeries, setSelectedSeries] = useState(null); // For episode list view
    const TYPE_PAGE_SIZE = 100;
    const sentinelRef = useRef(null);
    const scrollContainerRef = useRef(null);
    const [randomHero, setRandomHero] = useState(null);

    // activeTab translates directly to selectedType
    const selectedType = activeTab === 'favorites' ? null : activeTab; // We don't have favourites implemented deeply yet, map to home for now.

    // Debounce search to prevent freezing
    useEffect(() => {
        const timer = setTimeout(() => {
            setDebouncedSearch(search);
        }, 300);
        return () => clearTimeout(timer);
    }, [search]);

    // When tab changes: clear search + reset page + clear series selection + reset scroll
    useEffect(() => {
        setSearch('');
        setDebouncedSearch('');
        setTypePage(1);
        setSelectedSeries(null);
        setTimeout(() => {
            if (scrollContainerRef.current) {
                scrollContainerRef.current.scrollTo({ top: 0, left: 0, behavior: 'instant' });
            }
        }, 50);
    }, [selectedType]);

    // When search changes: just reset page
    useEffect(() => {
        setTypePage(1);
    }, [debouncedSearch]);

    // Infinite scroll: watch sentinel to auto-load next page
    useEffect(() => {
        const el = sentinelRef.current;
        if (!el) return;
        const observer = new IntersectionObserver(
            ([entry]) => { if (entry.isIntersecting) setTypePage(p => p + 1); },
            { rootMargin: '200px' }
        );
        observer.observe(el);
        return () => observer.disconnect();
    }, [selectedType, typePage]);

    // Organize channels by type and group
    const organized = useMemo(() => {
        const byType = { live: [], movies: [], series: [], other: [] };
        const byGroup = new Map();

        for (const ch of channels) {
            const type = detectType(ch.group);
            byType[type].push(ch);

            if (!byGroup.has(ch.group)) {
                byGroup.set(ch.group, []);
            }
            byGroup.get(ch.group).push(ch);
        }

        // Group series episodes
        const groupedSeries = groupSeries(byType.series);

        return { byType, byGroup, groupedSeries };
    }, [channels]);

    // Search filtering with series grouping
    const searchResults = useMemo(() => {
        const trimmed = debouncedSearch.trim();
        if (trimmed.length < 2) return trimmed.length === 1 ? 'short' : null;
        try {
            const q = trimmed.toLowerCase();
            const matched = channels.filter((c) => {
                const name = (c.name || '').toLowerCase();
                const group = (c.group || '').toLowerCase();
                return name.includes(q) || group.includes(q);
            });
            const seriesChannels = matched.filter(c => detectType(c.group) === 'series').slice(0, 300);
            const otherChannels = matched.filter(c => detectType(c.group) !== 'series');
            const groupedSeries = groupSeries(seriesChannels);
            return { grouped: groupedSeries, others: otherChannels, total: groupedSeries.length + otherChannels.length };
        } catch (e) {
            console.error('[search] error:', e);
            return { grouped: [], others: [], total: 0 };
        }
    }, [channels, debouncedSearch]);

    // Hero channel (first live channel or first channel)
    const heroChannel = useMemo(() => {
        return organized.byType.live[0] || channels[0] || null;
    }, [organized, channels]);

    // Type counts
    const typeCounts = useMemo(() => {
        return {
            live: organized.byType.live.length,
            movies: organized.byType.movies.length,
            series: organized.groupedSeries.length, // show number of series, not episodes
            other: organized.byType.other.length,
        };
    }, [organized]);

    // Top groups (sorted by size, top 10)
    const topGroups = useMemo(() => {
        const hasEpisodePattern = (name) =>
            /\bS\d{1,2}\s*E\d{1,2}|\b\d{1,2}x\d{1,2}|\b(Cap|Capitulo|Ep\b|Episode|Episodio|T\d{1,2}E)/i.test(name);

        const groups = [...organized.byGroup.entries()]
            .filter(([name]) => detectType(name) !== 'series')
            .map(([name, items]) => {
                const episodic = items.filter(ch => hasEpisodePattern(ch.name)).length;
                const isSeries = episodic / items.length > 0.35;
                if (isSeries) {
                    const grouped = groupSeries(items);
                    return { name, items: grouped, count: grouped.length, isSeries: true };
                }
                return { name, items, count: items.length, isSeries: false };
            })
            .sort((a, b) => b.count - a.count)
            .slice(0, 10);
        return groups;
    }, [organized]);

    // Random hero selection
    useEffect(() => {
        if (channels.length > 0) {
            const movies = organized.byType.movies;
            // Pick random movie that has a logo, fallback to any movie, fallback to live
            const valid = movies.filter(m => m.logo);
            const pool = valid.length > 0 ? valid : (movies.length > 0 ? movies : channels);
            const rand = pool[Math.floor(Math.random() * pool.length)];
            setRandomHero(rand);
            if (onHeroChange) onHeroChange(rand?.logo || null);
        } else {
            setRandomHero(null);
            if (onHeroChange) onHeroChange(null);
        }
    }, [channels, organized]);

    return (
        <div className="catalog-modern" ref={scrollContainerRef}>
            {/* Header with search */}
            <div className="catalog-top-bar">
                <div className="catalog-top-left">
                    {/* Hide playlist title since app context handles it */}
                </div>
                <div className="catalog-search-bar">
                    <SearchIcon />
                    <input
                        type="search"
                        placeholder="Search movies, series, tv..."
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        autoComplete="off"
                    />
                </div>
            </div>

            {/* Content area */}
            <div className="catalog-content-area">
                {selectedSeries ? (
                    /* Detailed series view with season selector — takes priority over search */
                    <SeriesDetailView series={selectedSeries} onPlay={onPlay} onBack={() => setSelectedSeries(null)} />
                ) : searchResults === 'short' ? (
                    /* Search query too short */
                    <div className="no-results">
                        <SearchIcon />
                        <p>Escribe al menos 2 caracteres para buscar</p>
                    </div>
                ) : searchResults ? (
                    /* Search results */
                    <div className="search-results-section">
                        <h2>Resultados de búsqueda ({searchResults.total})</h2>
                        {searchResults.total === 0 ? (
                            <div className="no-results">
                                <TvIcon size={48} />
                                <p>Sin resultados para <strong>"{debouncedSearch}"</strong></p>
                                <p style={{ fontSize: '0.85rem', color: 'var(--text3)' }}>Intenta con otro término de búsqueda</p>
                            </div>
                        ) : (
                            <div className="search-results-grid">
                                {searchResults.grouped.map((s) => (
                                    <SeriesCard key={s.name} series={s} onSelect={setSelectedSeries} />
                                ))}
                                {searchResults.others.map((ch) => (
                                    <ModernCard key={ch.url} channel={ch} onPlay={onPlay} />
                                ))}
                            </div>
                        )}
                    </div>
                ) : selectedType ? (
                    /* Single type view */
                    <div className="single-type-view">
                        <h2 className="section-title">
                            <span className="section-icon">{TYPE_ICONS[selectedType]}</span>
                            {TYPE_LABELS[selectedType]}
                        </h2>
                        <div className="type-grid">
                            {selectedType === 'series' ? (
                                /* Show grouped series */
                                organized.groupedSeries.slice(0, typePage * TYPE_PAGE_SIZE).map((series) => (
                                    <SeriesCard key={series.name} series={series} onSelect={setSelectedSeries} />
                                ))
                            ) : (
                                /* Show individual items */
                                organized.byType[selectedType].slice(0, typePage * TYPE_PAGE_SIZE).map((ch) => (
                                    <ModernCard key={ch.url} channel={ch} onPlay={onPlay} />
                                ))
                            )}
                        </div>
                        {/* Infinite scroll sentinel */}
                        {(selectedType === 'series'
                            ? typePage * TYPE_PAGE_SIZE < organized.groupedSeries.length
                            : typePage * TYPE_PAGE_SIZE < organized.byType[selectedType].length
                        ) && (
                                <div ref={sentinelRef} style={{ height: 40, marginTop: 16 }} />
                            )}
                    </div>
                ) : (
                    /* Home view with carousels */
                    <div className="home-view">
                        <HeroBanner channel={randomHero} onPlay={onPlay} />

                        {/* Carousels by type */}
                        {typeCounts.live > 0 && (
                            <Carousel
                                title={TYPE_LABELS.live}
                                items={organized.byType.live.slice(0, 30)}
                                onPlay={onPlay}
                                icon={TYPE_ICONS.live}
                            />
                        )}

                        {typeCounts.movies > 0 && (
                            <Carousel
                                title={TYPE_LABELS.movies}
                                items={organized.byType.movies.slice(0, 30)}
                                onPlay={onPlay}
                                icon={TYPE_ICONS.movies}
                            />
                        )}

                        {organized.groupedSeries.length > 0 && (
                            <Carousel
                                title={TYPE_LABELS.series}
                                items={organized.groupedSeries.slice(0, 30)}
                                onSelect={setSelectedSeries}
                                icon={TYPE_ICONS.series}
                                isSeries
                            />
                        )}

                        {/* Top groups */}
                        {topGroups.slice(0, 5).map((group) => (
                            <Carousel
                                key={group.name}
                                title={group.name}
                                items={group.items.slice(0, 20)}
                                onPlay={onPlay}
                                onSelect={setSelectedSeries}
                                isSeries={group.isSeries}
                            />
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}
