(() => {
  'use strict';

  const STORAGE_KEYS = {
    theme: 'vmp3_theme_v1',
    history: 'vmp3_history_v1',
  };

  const API_BASE = (
    document.querySelector('meta[name="api-base-url"]')?.content ||
    (location.hostname.endsWith('.github.io') ? 'https://mp3converte.onrender.com' : '')
  ).trim().replace(/\/+$/, '');

  function apiUrl(path) {
    if (location.hostname.endsWith('.github.io') && !API_BASE) {
      throw new Error('Backend não configurado. Informe a URL da API em api-base-url.');
    }
    return `${API_BASE}${path}`;
  }

  // Links destes domínios vão para o backend local (server.py).
  const YOUTUBE_HOSTS = ['youtube.com', 'youtu.be', 'youtube-nocookie.com'];

  const RESTRICTED_HOSTS = [
    'tiktok.com',
    'instagram.com',
    'vimeo.com',
    'facebook.com',
    'fb.watch',
    'x.com',
    'twitter.com',
    'spotify.com',
    'twitch.tv',
    'dailymotion.com',
    'soundcloud.com',
  ];

  const MEDIA_EXT_REGEX = /\.(mp4|mov|webm|mkv|avi|m4v|ogv|mp3|wav|m4a|ogg|aac|flac)$/i;

  const state = {
    sourceBuffer: null,
    sourceUrlObj: null,
    resultUrlObj: null,
    sourceName: '',
    selectedSearchId: '',
    searchItems: [],
    abortController: null,
    cancelRequested: false,
    busy: false,
    searchBusy: false,
    backgroundActive: 0,
    backgroundQueue: [],
    downloads: [],
    downloadSequence: 0,
  };

  const el = {
    themeToggle: document.getElementById('themeToggle'),
    tabUrl: document.getElementById('tabUrl'),
    tabFile: document.getElementById('tabFile'),
    panelUrl: document.getElementById('panelUrl'),
    panelFile: document.getElementById('panelFile'),
    urlForm: document.getElementById('urlForm'),
    videoUrl: document.getElementById('videoUrl'),
    loadUrlBtn: document.getElementById('loadUrlBtn'),
    searchStatus: document.getElementById('searchStatus'),
    searchResults: document.getElementById('searchResults'),
    dropZone: document.getElementById('dropZone'),
    fileInput: document.getElementById('fileInput'),
    selectFileBtn: document.getElementById('selectFileBtn'),
    alertBox: document.getElementById('alertBox'),
    progressSection: document.getElementById('progressSection'),
    progressLabel: document.getElementById('progressLabel'),
    progressPercent: document.getElementById('progressPercent'),
    progressBar: document.getElementById('progressBar'),
    cancelBtn: document.getElementById('cancelBtn'),
    sourceCard: document.getElementById('sourceCard'),
    sourceTitle: document.getElementById('sourceTitle'),
    sourceMeta: document.getElementById('sourceMeta'),
    sourcePreview: document.getElementById('sourcePreview'),
    clearSourceBtn: document.getElementById('clearSourceBtn'),
    outputName: document.getElementById('outputName'),
    formatSelect: document.getElementById('formatSelect'),
    bitrateSelect: document.getElementById('bitrateSelect'),
    channelsSelect: document.getElementById('channelsSelect'),
    trimStart: document.getElementById('trimStart'),
    trimEnd: document.getElementById('trimEnd'),
    trimStartLabel: document.getElementById('trimStartLabel'),
    trimEndLabel: document.getElementById('trimEndLabel'),
    convertBtn: document.getElementById('convertBtn'),
    resultCard: document.getElementById('resultCard'),
    resultTitle: document.getElementById('resultTitle'),
    resultMeta: document.getElementById('resultMeta'),
    resultPreview: document.getElementById('resultPreview'),
    downloadBtn: document.getElementById('downloadBtn'),
    resetBtn: document.getElementById('resetBtn'),
    historyList: document.getElementById('historyList'),
    historyEmpty: document.getElementById('historyEmpty'),
    clearHistoryBtn: document.getElementById('clearHistoryBtn'),
    encoderStatus: document.getElementById('encoderStatus'),
    downloadsShortcut: document.getElementById('downloadsShortcut'),
    downloadsHeading: document.getElementById('downloads-heading'),
    downloadsEmpty: document.getElementById('downloadsEmpty'),
    downloadsList: document.getElementById('downloadsList'),
    clearDownloadsBtn: document.getElementById('clearDownloadsBtn'),
    downloadAllBtn: document.getElementById('downloadAllBtn'),
    toastRegion: document.getElementById('toastRegion'),
  };

  function showToast(message, type = 'success') {
    const toast = document.createElement('div');
    toast.className = `toast toast--${type}`;
    toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
    toast.textContent = message;
    el.toastRegion.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add('is-visible'));
    setTimeout(() => {
      toast.classList.remove('is-visible');
      setTimeout(() => toast.remove(), 180);
    }, 3000);
  }

  function setButtonLoading(button, loading, loadingText, normalText) {
    if (!button) return;
    button.disabled = loading;
    button.classList.toggle('is-loading', loading);
    button.querySelector('.btn-spinner')?.remove();
    if (loading) {
      const spinner = document.createElement('span');
      spinner.className = 'btn-spinner';
      spinner.setAttribute('aria-hidden', 'true');
      button.prepend(spinner);
      button.textContent = loadingText;
      button.prepend(spinner);
    } else {
      button.textContent = normalText;
    }
  }

  function hasMp3Encoder() {
    return typeof window.lamejs !== 'undefined' && typeof window.lamejs.Mp3Encoder === 'function';
  }

  function updateEncoderStatus() {
    if (hasMp3Encoder()) {
      el.encoderStatus.textContent = 'Codificador MP3 (lamejs) pronto no navegador.';
    } else {
      el.encoderStatus.textContent = 'Codificador MP3 indisponível offline. Você ainda pode converter para WAV.';
    }
  }

  function initTheme() {
    const saved = localStorage.getItem(STORAGE_KEYS.theme);
    const preferredDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const theme = saved || (preferredDark ? 'dark' : 'light');
    applyTheme(theme);
  }

  function applyTheme(theme) {
    if (theme === 'dark') {
      document.documentElement.setAttribute('data-theme', 'dark');
      el.themeToggle.textContent = 'Claro';
    } else {
      document.documentElement.removeAttribute('data-theme');
      el.themeToggle.textContent = 'Escuro';
    }
    localStorage.setItem(STORAGE_KEYS.theme, theme);
  }

  function showAlert(message, type = 'info') {
    el.alertBox.className = `alert alert--${type}`;
    el.alertBox.textContent = message;
  }

  function clearAlert() {
    el.alertBox.className = 'alert is-hidden';
    el.alertBox.textContent = '';
  }

  function setBusy(busy) {
    state.busy = busy;
    el.loadUrlBtn.disabled = busy;
    el.convertBtn.disabled = busy;
    el.selectFileBtn.disabled = busy;
    el.clearSourceBtn.disabled = busy;
  }

  function updateProgress(label, percent) {
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    el.progressSection.classList.remove('is-hidden');
    el.progressLabel.textContent = label;
    el.progressPercent.textContent = `${clamped}%`;
    el.progressBar.style.width = `${clamped}%`;
    el.progressBar.parentElement.setAttribute('aria-valuenow', String(clamped));
  }

  function hideProgress() {
    el.progressSection.classList.add('is-hidden');
    el.progressBar.style.width = '0%';
  }

  function formatDuration(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
    const total = Math.floor(seconds);
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function sanitizeFilename(name, ext) {
    const cleaned = (name || 'audio-convertido')
      .trim()
      .replace(MEDIA_EXT_REGEX, '')
      .replace(/[<>:"/\\|?*\x00-\x1F]+/g, '')
      .replace(/\s+/g, '-')
      .slice(0, 80);
    return `${cleaned || 'audio-convertido'}.${ext}`;
  }

  function splitFilename(name) {
    const dot = name.lastIndexOf('.');
    return dot > 0
      ? { base: name.slice(0, dot), ext: name.slice(dot) }
      : { base: name, ext: '' };
  }

  function uniqueDownloadName(name) {
    const { base, ext } = splitFilename(name);
    const existing = new Set(state.downloads.map((item) => item.name.toLowerCase()));
    if (!existing.has(name.toLowerCase())) return name;

    let number = 2;
    while (existing.has(`${base} (${number})${ext}`.toLowerCase())) number++;
    return `${base} (${number})${ext}`;
  }

  function renderDownloads() {
    el.downloadsList.replaceChildren();
    const count = state.downloads.length;
    el.downloadsEmpty.classList.toggle('is-hidden', count > 0);
    el.clearDownloadsBtn.disabled = count === 0;
    el.downloadAllBtn.classList.toggle('is-hidden', count === 0);
    el.downloadsShortcut.classList.toggle('is-hidden', count === 0);
    el.downloadsShortcut.textContent = `Downloads (${count})`;

    for (const item of state.downloads) {
      const li = document.createElement('li');
      li.className = 'history-item download-item';

      const content = document.createElement('div');
      content.className = 'download-item-content';

      const name = document.createElement('div');
      name.className = 'download-item-name';
      name.textContent = item.name;

      const meta = document.createElement('div');
      meta.className = 'download-item-meta';
      meta.textContent = item.status === 'ready'
        ? formatBytes(item.blob.size)
        : item.status === 'error'
          ? item.error || 'Erro na conversão.'
          : item.progressText || 'Aguardando...';
      content.append(name, meta);

      if (item.status === 'downloading' || item.status === 'queued') {
        const progress = document.createElement('progress');
        progress.className = 'download-item-progress';
        progress.max = 100;
        progress.value = item.progress || 0;
        content.append(progress);
      }

      const actions = document.createElement('div');
      actions.className = 'download-item-actions';

      const download = document.createElement('a');
      download.className = 'btn btn-primary';
      download.href = item.url || '#';
      download.download = item.name;
      download.textContent = 'Baixar';
      download.classList.toggle('is-hidden', item.status !== 'ready');
      download.addEventListener('click', (event) => {
        if (download.getAttribute('aria-disabled') === 'true') {
          event.preventDefault();
          return;
        }
        item.downloaded = true;
        download.setAttribute('aria-disabled', 'true');
        download.classList.add('is-loading');
        download.textContent = 'Iniciando...';
        showToast(`Download iniciado: ${item.name}`);
        setTimeout(() => {
          download.textContent = 'Download iniciado ✓';
        }, 250);
        setTimeout(() => {
          download.textContent = 'Baixar';
          download.removeAttribute('aria-disabled');
          download.classList.remove('is-loading');
        }, 3000);
      });

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn btn-secondary';
      remove.textContent = 'Remover';
      remove.addEventListener('click', () => removeDownload(item.id));

      if (item.status === 'error') {
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'btn btn-primary';
        retry.textContent = 'Tentar novamente';
        retry.addEventListener('click', () => retryBackgroundDownload(item.id));
        actions.append(retry);
      }

      actions.append(download, remove);
      li.append(content, actions);
      el.downloadsList.appendChild(li);
    }
  }

  function addDownload(blob, requestedName) {
    const name = uniqueDownloadName(requestedName);
    const item = {
      id: ++state.downloadSequence,
      name,
      blob,
      url: URL.createObjectURL(blob),
      downloaded: false,
      status: 'ready',
      progress: 100,
    };
    state.downloads.push(item);
    renderDownloads();
    return item;
  }

  function addBackgroundDownload(item) {
    const duplicate = state.downloads.some((download) =>
      download.videoId === item.videoId
    );
    if (duplicate) return false;

    const name = uniqueDownloadName(sanitizeFilename(item.title || item.videoId, 'mp3'));
    const job = {
      id: ++state.downloadSequence,
      videoId: item.videoId,
      title: item.title || item.videoId,
      name,
      url: item.url,
      blob: null,
      status: 'queued',
      progress: 0,
      progressText: 'Na fila...',
      downloaded: false,
      error: '',
    };
    state.downloads.push(job);
    state.backgroundQueue.push(job);
    renderDownloads();
    startBackgroundDownloads();
    return true;
  }

  function updateBackgroundItem(id, changes) {
    const item = state.downloads.find((download) => download.id === id);
    if (!item) return;
    Object.assign(item, changes);
    renderDownloads();
    refreshSearchDownloadButtons();
  }

  async function runBackgroundDownload(job) {
    state.backgroundActive++;
    updateBackgroundItem(job.id, {
      status: 'downloading',
      progress: 2,
      progressText: 'Baixando áudio...',
    });

    try {
      const response = await fetch(apiUrl('/api/youtube'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: job.url }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || 'Não foi possível baixar o vídeo.');
      }

      const sourceBlob = await response.blob();
      updateBackgroundItem(job.id, { progress: 15, progressText: 'Decodificando áudio...' });
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const audioCtx = new AudioCtx();
      let decoded;
      try {
        decoded = await audioCtx.decodeAudioData(await sourceBlob.arrayBuffer());
      } finally {
        await audioCtx.close().catch(() => {});
      }

      const offlineCtx = new OfflineAudioContext(
        Math.min(2, decoded.numberOfChannels),
        Math.max(1, Math.ceil(decoded.duration * 44100)),
        44100,
      );
      const source = offlineCtx.createBufferSource();
      source.buffer = decoded;
      source.connect(offlineCtx.destination);
      source.start();
      const rendered = await offlineCtx.startRendering();

      updateBackgroundItem(job.id, { progress: 20, progressText: 'Convertendo para MP3...' });
      const bitrate = Number(el.bitrateSelect.value) || 192;
      const blob = await window.Melhorias.encodeMp3(
        rendered,
        bitrate,
        (progress) => updateBackgroundItem(job.id, {
          progress: 20 + progress * 80,
          progressText: `Convertendo para MP3 (${Math.round(progress * 100)}%)...`,
        }),
        null,
      );

      updateBackgroundItem(job.id, {
        status: 'ready',
        blob,
        url: URL.createObjectURL(blob),
        progress: 100,
        progressText: '',
        downloaded: false,
      });
    } catch (err) {
      updateBackgroundItem(job.id, {
        status: 'error',
        error: `${job.title}: ${err.message || 'Erro na conversão.'}`,
        progressText: '',
      });
    } finally {
      state.backgroundActive--;
      startBackgroundDownloads();
    }
  }

  function startBackgroundDownloads() {
    while (state.backgroundActive < 2 && state.backgroundQueue.length) {
      const job = state.backgroundQueue.shift();
      if (!state.downloads.some((item) => item.id === job.id)) continue;
      runBackgroundDownload(job);
    }
  }

  function retryBackgroundDownload(id) {
    const job = state.downloads.find((item) => item.id === id);
    if (!job || job.status !== 'error') return;
    Object.assign(job, {
      status: 'queued',
      progress: 0,
      progressText: 'Na fila...',
      error: '',
    });
    state.backgroundQueue.push(job);
    renderDownloads();
    startBackgroundDownloads();
  }

  function removeDownload(id) {
    const index = state.downloads.findIndex((item) => item.id === id);
    if (index === -1) return;
    const [item] = state.downloads.splice(index, 1);
    if (item.url) URL.revokeObjectURL(item.url);
    if (item.status === 'queued' || item.status === 'downloading') {
      state.backgroundQueue = state.backgroundQueue.filter((job) => job.id !== id);
    }
    renderDownloads();
  }

  function clearDownloads() {
    for (const item of state.downloads) {
      if (item.url) URL.revokeObjectURL(item.url);
    }
    state.downloads = [];
    state.backgroundQueue = [];
    renderDownloads();
  }

  async function downloadAll() {
    const ready = state.downloads.filter((item) => item.status === 'ready' && item.blob);
    if (!ready.length || !window.JSZip) return;
    setButtonLoading(el.downloadAllBtn, true, 'Preparando ZIP...', 'Baixar todos (ZIP)');
    try {
      const zip = new window.JSZip();
      for (const item of ready) zip.file(item.name, item.blob);
      const zipBlob = await zip.generateAsync({ type: 'blob', mimeType: 'application/zip' }, (metadata) => {
        el.downloadAllBtn.textContent = `Preparando ZIP (${Math.round(metadata.percent)}%)`;
      });
      const safeZipBlob = new Blob([zipBlob], { type: 'application/zip' });
      const url = URL.createObjectURL(safeZipBlob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'downloads.zip';
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      link.remove();
      ready.forEach((item) => { item.downloaded = true; });
      setTimeout(() => URL.revokeObjectURL(url), 300000);
      showToast('Download iniciado: downloads.zip');
    } catch (err) {
      showToast('Não foi possível preparar o ZIP.', 'error');
    } finally {
      setButtonLoading(el.downloadAllBtn, false, '', 'Baixar todos (ZIP)');
    }
  }

  function extractBaseName(str) {
    return str.replace(MEDIA_EXT_REGEX, '').trim() || 'audio-convertido';
  }

  function extractNameFromUrl(urlStr) {
    try {
      const parsed = new URL(urlStr);
      const last = parsed.pathname.split('/').filter(Boolean).pop() || 'audio-da-url';
      return extractBaseName(decodeURIComponent(last));
    } catch {
      return 'audio-da-url';
    }
  }

  function matchesHost(hostname, domains) {
    const host = hostname.toLowerCase().replace(/\.$/, '');
    return domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
  }

  async function fetchYouTubeAudio(url, signal) {
    const response = await fetch(apiUrl('/api/youtube'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
      signal,
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Servidor indisponível. Inicie o server.py e abra o endereço que ele mostrar.');
    }
    return response;
  }

  function revokeSourceUrl() {
    if (state.sourceUrlObj) {
      el.sourcePreview.pause();
      el.sourcePreview.removeAttribute('src');
      el.sourcePreview.load();
      URL.revokeObjectURL(state.sourceUrlObj);
      state.sourceUrlObj = null;
    }
  }

  function revokeResultUrl() {
    if (state.resultUrlObj) {
      el.resultPreview.pause();
      el.resultPreview.removeAttribute('src');
      el.resultPreview.load();
      URL.revokeObjectURL(state.resultUrlObj);
      state.resultUrlObj = null;
    }
  }

  function resetSource() {
    revokeSourceUrl();
    revokeResultUrl();
    state.sourceBuffer = null;
    state.sourceName = '';
    el.sourceCard.classList.add('is-hidden');
    el.resultCard.classList.add('is-hidden');
    el.fileInput.value = '';
    clearAlert();
  }

  function switchTab(mode) {
    const isUrl = mode === 'url';
    el.tabUrl.classList.toggle('is-active', isUrl);
    el.tabUrl.setAttribute('aria-selected', String(isUrl));
    el.panelUrl.classList.toggle('is-active', isUrl);

    el.tabFile.classList.toggle('is-active', !isUrl);
    el.tabFile.setAttribute('aria-selected', String(!isUrl));
    el.panelFile.classList.toggle('is-active', !isUrl);
    clearAlert();
  }

  function syncFormatControls() {
    const isMp3 = el.formatSelect.value === 'mp3';
    el.bitrateSelect.disabled = !isMp3;
    el.convertBtn.textContent = isMp3 ? 'Converter para MP3' : 'Converter para WAV';
  }

  function syncTrimLabels() {
    el.trimStartLabel.textContent = formatDuration(parseFloat(el.trimStart.value) || 0);
    el.trimEndLabel.textContent = formatDuration(parseFloat(el.trimEnd.value) || 0);
  }

  async function decodeMediaBlob(blob, displayName, sizeBytes) {
    clearAlert();
    updateProgress('Decodificando trilha de áudio...', 35);

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      throw new Error('Seu navegador não oferece suporte à Web Audio API.');
    }

    const arrayBuffer = await blob.arrayBuffer();
    const audioCtx = new AudioCtx();
    let decoded;

    try {
      decoded = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
    } catch {
      throw new Error('Não foi possível decodificar o áudio desse arquivo. Verifique se o codec é compatível com o navegador (ex.: MP4/AAC, WebM, M4A, WAV ou OGG).');
    } finally {
      if (typeof audioCtx.close === 'function') {
        await audioCtx.close().catch(() => {});
      }
    }

    revokeSourceUrl();
    revokeResultUrl();
    el.resultCard.classList.add('is-hidden');

    state.sourceBuffer = decoded;
    state.sourceName = extractBaseName(displayName);
    state.sourceUrlObj = URL.createObjectURL(blob);

    el.sourcePreview.src = state.sourceUrlObj;
    el.sourceTitle.textContent = displayName;
    const chLabel = decoded.numberOfChannels === 1 ? 'Mono' : `${decoded.numberOfChannels} canais`;
    el.sourceMeta.textContent = `${formatDuration(decoded.duration)} · ${decoded.sampleRate} Hz · ${chLabel} · ${formatBytes(sizeBytes)}`;
    el.outputName.value = state.sourceName;

    el.trimStart.value = '0';
    el.trimStart.max = decoded.duration.toFixed(1);
    el.trimEnd.value = decoded.duration.toFixed(1);
    el.trimEnd.max = decoded.duration.toFixed(1);
    syncTrimLabels();
    window.Melhorias.wave(decoded);

    el.sourceCard.classList.remove('is-hidden');
    hideProgress();

    if (decoded.duration > 1800) {
      showAlert('A mídia tem mais de 30 minutos. A conversão no navegador pode levar mais tempo e usar bastante memória.', 'warning');
    }
  }

  async function loadUrl(rawUrl) {
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      showAlert('URL inválida. Inclua http:// ou https://.', 'error');
      return;
    }

    if (!/^https?:$/.test(parsed.protocol)) {
      showAlert('Use apenas links HTTP ou HTTPS.', 'error');
      return;
    }

    if (matchesHost(parsed.hostname, RESTRICTED_HOSTS)) {
      showAlert(
        `Links de ${parsed.hostname} não funcionam diretamente no navegador por bloqueios técnicos e de CORS. Use um link direto para o arquivo (.mp4, .webm, .mov, .m4a, .wav) ou envie o arquivo pela aba "Arquivo local".`,
        'warning'
      );
      return;
    }

    setBusy(true);
    state.cancelRequested = false;
    state.abortController = new AbortController();
    const isYouTube = matchesHost(parsed.hostname, YOUTUBE_HOSTS);
    setButtonLoading(el.loadUrlBtn, true, isYouTube ? 'Extraindo...' : 'Carregando...', 'Carregar');
    updateProgress(isYouTube ? 'Extraindo áudio do YouTube...' : 'Baixando mídia da URL...', 5);

    try {
      const { signal } = state.abortController;
      const response = isYouTube
        ? await fetchYouTubeAudio(parsed.href, signal)
        : await fetch(apiUrl('/api/media'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: parsed.href }),
            signal,
          });
      if (!response.ok) {
        throw new Error(`O servidor retornou erro HTTP ${response.status}.`);
      }

      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html') || contentType.includes('application/json')) {
        throw new Error('Esse link retorna uma página web, não um arquivo de vídeo ou áudio direto.');
      }

      const totalLength = Number(response.headers.get('content-length')) || 0;
      let blob;

      if (response.body && typeof response.body.getReader === 'function') {
        const reader = response.body.getReader();
        const chunks = [];
        let received = 0;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          received += value.byteLength;
          if (totalLength > 0) {
            updateProgress(`Baixando mídia (${formatBytes(received)})...`, (received / totalLength) * 80);
          } else {
            updateProgress(`Baixando mídia (${formatBytes(received)})...`, 40);
          }
        }

        const merged = new Uint8Array(received);
        let offset = 0;
        for (const chunk of chunks) {
          merged.set(chunk, offset);
          offset += chunk.byteLength;
        }
        blob = new Blob([merged], { type: contentType || 'video/mp4' });
      } else {
        blob = await response.blob();
      }

      const title = response.headers.get('x-media-title');
      const displayName = title ? decodeURIComponent(title) : extractNameFromUrl(parsed.href);
      await decodeMediaBlob(blob, displayName, blob.size);
    } catch (err) {
      hideProgress();
      if (err.name === 'AbortError') {
        showAlert('Download cancelado.', 'info');
      } else if (err instanceof TypeError) {
        showAlert(
          'Não foi possível acessar esse link diretamente (bloqueio de CORS ou erro de rede). Baixe o arquivo e use a aba "Arquivo local", ou utilize um servidor próprio que permita CORS.',
          'error'
        );
      } else {
        showAlert(err.message || 'Erro ao carregar a URL.', 'error');
      }
    } finally {
      state.abortController = null;
      setBusy(false);
      setButtonLoading(el.loadUrlBtn, false, '', /^https?:\/\//i.test(el.videoUrl.value.trim()) ? 'Carregar' : 'Buscar');
    }
  }

  function setSearchStatus(message, visible = true) {
    el.searchStatus.textContent = message;
    el.searchStatus.classList.toggle('is-hidden', !visible);
  }

  function formatSearchDuration(seconds) {
    return Number.isFinite(seconds) && seconds >= 0
      ? formatDuration(seconds)
      : 'Duração indisponível';
  }

  function renderSearchResults(results) {
    state.searchItems = results;
    el.searchResults.replaceChildren();
    for (const item of results) {
      const card = document.createElement('article');
      card.className = 'search-result';
      card.dataset.videoId = item.id;
      card.classList.toggle('is-selected', item.id === state.selectedSearchId);

      const thumbnail = document.createElement('img');
      thumbnail.className = 'search-result-image';
      thumbnail.src = item.thumbnail || '';
      thumbnail.alt = '';
      thumbnail.loading = 'lazy';

      const content = document.createElement('div');
      content.className = 'search-result-content';

      const title = document.createElement('h3');
      title.className = 'search-result-title';
      title.textContent = item.title || 'Vídeo sem título';

      const meta = document.createElement('p');
      meta.className = 'search-result-meta';
      meta.textContent = `${item.channel || 'Canal indisponível'} · ${formatSearchDuration(item.duration)}`;

      const actions = document.createElement('div');
      actions.className = 'search-result-actions';

      const watch = document.createElement('a');
      watch.className = 'btn btn-secondary';
      watch.href = item.url;
      watch.target = '_blank';
      watch.rel = 'noopener noreferrer';
      watch.textContent = 'Ver no YouTube';

      const use = document.createElement('button');
      use.type = 'button';
      use.className = 'btn btn-primary';
      use.textContent = 'Usar áudio';
      use.disabled = item.unavailable;
      use.title = item.live
        ? 'Transmissões ao vivo não são aceitas.'
        : item.duration > 1800
          ? 'Este vídeo excede o limite de duração.'
          : '';
      use.addEventListener('click', async () => {
        if (state.busy || use.disabled) return;
        setButtonLoading(use, true, 'Carregando...', 'Usar áudio');
        state.selectedSearchId = item.id;
        renderSearchResults(results);
        el.videoUrl.value = item.url;
        try {
          await loadUrl(item.url);
        } finally {
          renderSearchResults(results);
        }
      });

      const background = document.createElement('button');
      background.type = 'button';
      background.className = 'btn btn-primary';
      background.textContent = 'Baixar MP3';
      background.disabled = item.unavailable ||
        state.downloads.some((download) => download.videoId === item.id);
      background.title = background.disabled
        ? 'Este vídeo já está na lista de downloads ou não está disponível.'
        : '';
      background.addEventListener('click', () => {
        if (background.disabled) return;
        const failed = state.downloads.find((download) =>
          download.videoId === item.id && download.status === 'error'
        );
        if (failed) {
          retryBackgroundDownload(failed.id);
          setButtonLoading(background, true, 'Na fila', 'Baixar MP3');
          return;
        }
        const started = addBackgroundDownload({
          videoId: item.id,
          title: item.title,
          url: item.url,
        });
        if (started) {
          setButtonLoading(background, true, 'Na fila', 'Baixar MP3');
        }
      });

      actions.append(watch, use, background);
      content.append(title, meta, actions);
      card.append(thumbnail, content);
      el.searchResults.appendChild(card);
    }
  }

  function refreshSearchDownloadButtons() {
    for (const card of el.searchResults.querySelectorAll('.search-result')) {
      const item = state.searchItems.find((entry) => entry.id === card.dataset.videoId);
      if (!item) continue;
      const button = [...card.querySelectorAll('button')].find((entry) =>
        entry.textContent === 'Baixar MP3' ||
        entry.textContent === 'Na fila' ||
        entry.textContent === 'Baixando...' ||
        entry.textContent === 'Concluído'
      );
      if (!button) continue;
      const download = state.downloads.find((entry) => entry.videoId === item.id);
      if (!download) {
        button.disabled = item.unavailable;
        button.textContent = 'Baixar MP3';
      } else if (download.status === 'ready') {
        button.disabled = true;
        button.textContent = 'Concluído';
      } else if (download.status === 'error') {
        button.disabled = false;
        button.textContent = 'Tentar novamente';
      } else {
        button.disabled = true;
        button.querySelector('.btn-spinner')?.remove();
        const spinner = document.createElement('span');
        spinner.className = 'btn-spinner';
        spinner.setAttribute('aria-hidden', 'true');
        button.prepend(spinner);
        button.textContent = download.status === 'queued' ? 'Na fila' : 'Baixando...';
        button.prepend(spinner);
      }
    }
  }

  async function searchYouTube(query) {
    if (query.length < 2 || query.length > 100) {
      setSearchStatus('Informe uma busca de 2 a 100 caracteres.');
      return;
    }
    el.videoUrl.value = '';
    el.loadUrlBtn.textContent = 'Buscar';
    clearAlert();
    setSearchStatus('Buscando vídeos...');
    el.searchResults.replaceChildren();
    state.searchBusy = true;
    setButtonLoading(el.loadUrlBtn, true, 'Buscando...', 'Buscar');
    try {
      const response = await fetch(apiUrl('/api/search'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Não foi possível buscar no YouTube.');
      const results = Array.isArray(data.results) ? data.results : [];
      if (!results.length) {
        setSearchStatus('Nenhum resultado encontrado.');
        return;
      }
      setSearchStatus('');
      el.searchStatus.classList.add('is-hidden');
      renderSearchResults(results);
    } catch (err) {
      setSearchStatus(err.message || 'Erro ao buscar no YouTube.');
    } finally {
      state.searchBusy = false;
      setButtonLoading(el.loadUrlBtn, false, '', /^https?:\/\//i.test(el.videoUrl.value.trim()) ? 'Carregar' : 'Buscar');
    }
  }

  async function handleUrlSubmit(event) {
    event.preventDefault();
    if (state.searchBusy) return;

    clearAlert();
    const value = el.videoUrl.value.trim();
    if (!value) {
      showAlert('Digite uma busca ou cole um link.', 'warning');
      return;
    }
    if (/^https?:\/\//i.test(value)) {
      await loadUrl(value);
      return;
    }
    await searchYouTube(value);
  }

  async function handleLocalFile(file) {
    if (!file || state.busy) return;
    setBusy(true);
    state.cancelRequested = false;

    try {
      await decodeMediaBlob(file, file.name, file.size);
    } catch (err) {
      hideProgress();
      showAlert(err.message || 'Erro ao ler o arquivo selecionado.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function renderTrimmedBuffer(sourceBuffer, startSec, endSec, channelsMode) {
    const duration = Math.max(0.1, endSec - startSec);
    const targetSampleRate = 44100;
    const targetChannels = channelsMode === 'mono'
      ? 1
      : Math.min(2, Math.max(1, sourceBuffer.numberOfChannels));
    const frameCount = Math.max(1, Math.ceil(duration * targetSampleRate));

    const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const offlineCtx = new OfflineCtx(targetChannels, frameCount, targetSampleRate);
    const source = offlineCtx.createBufferSource();
    source.buffer = sourceBuffer;
    source.connect(offlineCtx.destination);
    source.start(0, startSec, duration);

    return await offlineCtx.startRendering();
  }

  // A codificação roda no Web Worker (melhorias.js) e recebe as tags ID3.
  async function encodeToMp3(buffer, bitrateKbps) {
    const blob = await window.Melhorias.encodeMp3(buffer, bitrateKbps,
      (p) => updateProgress('Codificando MP3...', 20 + p * 78));
    return window.Melhorias.tag(blob, el.outputName.value);
  }

  function encodeToWav(buffer) {
    const channels = Math.min(2, buffer.numberOfChannels);
    const sampleRate = buffer.sampleRate;
    const numSamples = buffer.length;
    const dataSize = numSamples * channels * 2;
    const arrayBuffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(arrayBuffer);

    const writeString = (offset, str) => {
      for (let i = 0; i < str.length; i++) {
        view.setUint8(offset + i, str.charCodeAt(i));
      }
    };

    writeString(0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeString(8, 'WAVE');
    writeString(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, channels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * channels * 2, true);
    view.setUint16(32, channels * 2, true);
    view.setUint16(34, 16, true);
    writeString(36, 'data');
    view.setUint32(40, dataSize, true);

    const channelData = [];
    for (let c = 0; c < channels; c++) {
      channelData.push(buffer.getChannelData(c));
    }

    let offset = 44;
    for (let i = 0; i < numSamples; i++) {
      for (let c = 0; c < channels; c++) {
        const s = Math.max(-1, Math.min(1, channelData[c][i]));
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        offset += 2;
      }
    }

    return new Blob([arrayBuffer], { type: 'audio/wav' });
  }

  async function handleConvert() {
    if (!state.sourceBuffer || state.busy) return;
    clearAlert();

    const format = el.formatSelect.value;
    if (format === 'mp3' && !hasMp3Encoder()) {
      showAlert(
        'O codificador MP3 (lamejs) não pôde ser carregado. Verifique sua conexão ou altere o formato para WAV.',
        'error'
      );
      return;
    }

    const totalDuration = state.sourceBuffer.duration;
    const startSec = Math.max(0, parseFloat(el.trimStart.value) || 0);
    const parsedEnd = parseFloat(el.trimEnd.value);
    const endSec = Number.isFinite(parsedEnd) && parsedEnd > 0
      ? Math.min(parsedEnd, totalDuration)
      : totalDuration;

    if (startSec >= endSec || endSec - startSec < 0.1) {
      showAlert('Defina um intervalo válido: o início precisa ser menor que o fim.', 'warning');
      return;
    }

    const bitrate = Number(el.bitrateSelect.value) || 192;
    const channelsMode = el.channelsSelect.value;
    const fileName = sanitizeFilename(el.outputName.value || state.sourceName, format);

    setBusy(true);
    state.cancelRequested = false;
    setButtonLoading(el.convertBtn, true, 'Convertendo...', format === 'mp3' ? 'Converter para MP3' : 'Converter para WAV');
    updateProgress('Preparando recorte e taxa de amostragem...', 12);

    try {
      const rendered = await renderTrimmedBuffer(state.sourceBuffer, startSec, endSec, channelsMode);
      if (state.cancelRequested) {
        throw new DOMException('Conversão cancelada.', 'AbortError');
      }

      const blob = format === 'mp3'
        ? await encodeToMp3(rendered, bitrate)
        : encodeToWav(rendered);
      const download = addDownload(blob, fileName);

      revokeResultUrl();
      state.resultUrlObj = URL.createObjectURL(blob);

      const chLabel = rendered.numberOfChannels === 1 ? 'Mono' : 'Estéreo';
      const specLabel = format === 'mp3' ? `${bitrate} kbps` : 'PCM 16-bit';
      const metaText = `${formatDuration(rendered.duration)} · ${specLabel} · ${chLabel} · ${formatBytes(blob.size)}`;

      el.resultTitle.textContent = fileName;
      el.resultMeta.textContent = metaText;
      el.resultPreview.src = state.resultUrlObj;
      el.downloadBtn.href = state.resultUrlObj;
      el.downloadBtn.download = download.name;
      el.downloadBtn.onclick = (event) => {
        if (el.downloadBtn.getAttribute('aria-disabled') === 'true') {
          event.preventDefault();
          return;
        }
        download.downloaded = true;
        el.downloadBtn.setAttribute('aria-disabled', 'true');
        el.downloadBtn.classList.add('is-loading');
        el.downloadBtn.textContent = 'Iniciando...';
        showToast(`Download iniciado: ${download.name}`);
        setTimeout(() => {
          el.downloadBtn.textContent = 'Download iniciado ✓';
        }, 250);
        setTimeout(() => {
          el.downloadBtn.textContent = 'Baixar arquivo';
          el.downloadBtn.removeAttribute('aria-disabled');
          el.downloadBtn.classList.remove('is-loading');
        }, 3000);
      };
      el.resultCard.classList.remove('is-hidden');

      saveHistory({
        name: fileName,
        meta: metaText,
        createdAt: new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }),
      });

      hideProgress();
      showAlert(`Arquivo "${fileName}" gerado com sucesso.`, 'success');
    } catch (err) {
      hideProgress();
      if (err.name === 'AbortError') {
        showAlert('Conversão cancelada.', 'info');
      } else {
        showAlert(err.message || 'Erro durante a conversão.', 'error');
      }
    } finally {
      setBusy(false);
      setButtonLoading(el.convertBtn, false, '', format === 'mp3' ? 'Converter para MP3' : 'Converter para WAV');
    }
  }

  function loadHistory() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.history);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  function saveHistory(entry) {
    const items = loadHistory();
    items.unshift(entry);
    const trimmed = items.slice(0, 10);
    localStorage.setItem(STORAGE_KEYS.history, JSON.stringify(trimmed));
    renderHistory(trimmed);
  }

  function renderHistory(items = loadHistory()) {
    el.historyList.replaceChildren();
    el.historyEmpty.classList.toggle('is-hidden', items.length > 0);
    el.clearHistoryBtn.disabled = items.length === 0;

    for (const item of items) {
      const li = document.createElement('li');
      li.className = 'history-item';

      const title = document.createElement('div');
      title.className = 'history-name';
      title.textContent = item.name;

      const meta = document.createElement('div');
      meta.className = 'history-meta';
      meta.textContent = `${item.meta} · ${item.createdAt}`;

      li.appendChild(title);
      li.appendChild(meta);
      el.historyList.appendChild(li);
    }
  }

  // Eventos
  el.themeToggle.addEventListener('click', () => {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    applyTheme(isDark ? 'light' : 'dark');
  });

  el.tabUrl.addEventListener('click', () => switchTab('url'));
  el.tabFile.addEventListener('click', () => switchTab('file'));
  el.urlForm.addEventListener('submit', handleUrlSubmit);
  el.videoUrl.addEventListener('input', () => {
    el.loadUrlBtn.textContent = /^https?:\/\//i.test(el.videoUrl.value.trim())
      ? 'Carregar'
      : 'Buscar';
  });

  el.selectFileBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    el.fileInput.click();
  });

  el.dropZone.addEventListener('click', () => {
    el.fileInput.click();
  });

  el.dropZone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      el.fileInput.click();
    }
  });

  el.fileInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) handleLocalFile(file);
  });

  ['dragenter', 'dragover'].forEach((evt) => {
    el.dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      el.dropZone.classList.add('is-dragover');
    });
  });

  ['dragleave', 'drop'].forEach((evt) => {
    el.dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      el.dropZone.classList.remove('is-dragover');
    });
  });

  el.dropZone.addEventListener('drop', (e) => {
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) handleLocalFile(file);
  });

  el.formatSelect.addEventListener('change', syncFormatControls);
  el.trimStart.addEventListener('input', syncTrimLabels);
  el.trimEnd.addEventListener('input', syncTrimLabels);
  el.convertBtn.addEventListener('click', handleConvert);
  el.clearSourceBtn.addEventListener('click', resetSource);
  el.resetBtn.addEventListener('click', resetSource);

  el.cancelBtn.addEventListener('click', () => {
    state.cancelRequested = true;
    if (state.abortController) {
      state.abortController.abort();
    }
  });

  el.clearHistoryBtn.addEventListener('click', () => {
    localStorage.removeItem(STORAGE_KEYS.history);
    renderHistory([]);
  });

  el.downloadsShortcut.addEventListener('click', () => {
    el.downloadsHeading.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  el.clearDownloadsBtn.addEventListener('click', clearDownloads);
  el.downloadAllBtn.addEventListener('click', downloadAll);

  window.addEventListener('beforeunload', (event) => {
    if (!state.downloads.some((item) =>
      item.status !== 'ready' || !item.downloaded
    )) return;
    event.preventDefault();
  });

  window.DownloadManager = { add: addDownload };

  // Inicialização
  initTheme();
  syncFormatControls();
  renderHistory();
  renderDownloads();
  updateEncoderStatus();
})();