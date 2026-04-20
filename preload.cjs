const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
    isElectron: true,
    getPlaylists: () => ipcRenderer.invoke('get-playlists'),
    getChannels: (id) => ipcRenderer.invoke('get-channels', id),
    importM3u: (url) => ipcRenderer.invoke('import-m3u', url),
    refreshPlaylist: (id) => ipcRenderer.invoke('refresh-playlist', id),
    deletePlaylist: (id) => ipcRenderer.invoke('delete-playlist', id),
    getProxyPort: () => ipcRenderer.invoke('get-proxy-port'),
    vlcStreamStart: (url, audioTrack, startTime, lang) => ipcRenderer.invoke('vlc-stream-start', url, audioTrack, startTime, lang),
    vlcStreamStop: (port) => ipcRenderer.invoke('vlc-stream-stop', port),
    probeAudioTracks: (url) => ipcRenderer.invoke('probe-audio-tracks', url),
    setWindowMovable: (movable) => ipcRenderer.invoke('set-window-movable', movable),
});
