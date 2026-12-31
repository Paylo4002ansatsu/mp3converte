(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);

  // 1. Codificação em Web Worker
  function encodeMp3(buffer, kbps, onProgress = () => {}, cancelElement = $('cancelBtn')) {
    return new Promise((resolve, reject) => {
      const worker = new Worker('assets/js/mp3-worker.js');
      const cancel = () => finish(reject, new DOMException('Cancelado', 'AbortError'));
      const finish = (fn, value) => {
        worker.terminate();
        cancelElement?.removeEventListener('click', cancel);
        fn(value);
      };
      cancelElement?.addEventListener('click', cancel);
      worker.onmessage = ({ data }) =>
        data.blob ? finish(resolve, data.blob) : onProgress(data.progress);
      worker.onerror = () => finish(reject, new Error('Falha ao codificar o MP3.'));
      const channels = [];
      for (let c = 0; c < Math.min(2, buffer.numberOfChannels); c++) {
        channels.push(buffer.getChannelData(c).slice());
      }
      worker.postMessage({ channels, sampleRate: buffer.sampleRate, kbps },
        channels.map((c) => c.buffer));
    });
  }

  // 2. Forma de onda: arraste para marcar início e fim
  const canvas = $('waveform');
  let peaks = [], duration = 0, anchor = null;

  function paint() {
    const g = canvas.getContext('2d');
    const a = (+$('trimStart').value / duration) * 800;
    const b = (+$('trimEnd').value / duration) * 800;
    const css = getComputedStyle(document.documentElement);
    g.clearRect(0, 0, 800, 100);
    peaks.forEach((p, x) => {
      g.fillStyle = css.getPropertyValue(x >= a && x <= b ? '--accent' : '--text-muted');
      g.fillRect(x, 50 - p * 48, 1, Math.max(1, p * 96));
    });
  }

  function wave(buffer) {
    const data = buffer.getChannelData(0);
    const step = Math.max(1, Math.floor(data.length / 800));
    duration = buffer.duration;
    peaks = Array.from({ length: 800 }, (_, x) => {
      let max = 0;
      for (let i = x * step; i < (x + 1) * step && i < data.length; i++) {
        max = Math.max(max, Math.abs(data[i]));
      }
      return max;
    });
    paint();
  }

  const timeAt = (e) => {
    const r = canvas.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * duration;
  };
  function select(t) {
    $('trimStart').value = Math.min(anchor, t).toFixed(1);
    $('trimEnd').value = Math.max(anchor, t).toFixed(1);
    ['trimStart', 'trimEnd'].forEach((id) => $(id).dispatchEvent(new Event('input')));
  }
  canvas.onpointerdown = (e) => { canvas.setPointerCapture(e.pointerId); anchor = timeAt(e); };
  canvas.onpointermove = (e) => { if (anchor !== null) select(timeAt(e)); };
  canvas.onpointerup = canvas.onpointercancel = () => { anchor = null; };
  ['trimStart', 'trimEnd'].forEach((id) => $(id).addEventListener('input', paint));

  // 3. Tags ID3 (só existem no MP3)
  $('formatSelect').addEventListener('change', () => {
    $('tagFields').classList.toggle('is-hidden', $('formatSelect').value !== 'mp3');
  });
  // Redesenha com as cores do novo tema.
  $('themeToggle').addEventListener('click', () => { if (peaks.length) paint(); });

  async function tag(blob, fallbackTitle) {
    if (!window.ID3Writer) return blob;
    const writer = new window.ID3Writer(await blob.arrayBuffer());
    const title = $('tagTitle').value.trim() || fallbackTitle;
    const artist = $('tagArtist').value.trim();
    const album = $('tagAlbum').value.trim();
    const cover = $('tagCover').files[0];
    if (title) writer.setFrame('TIT2', title);
    if (artist) writer.setFrame('TPE1', [artist]);
    if (album) writer.setFrame('TALB', album);
    if (cover) writer.setFrame('APIC', { type: 3, data: await cover.arrayBuffer(), description: 'Capa' });
    writer.addTag();
    return writer.getBlob();
  }

  // 4. Lote com ZIP, visível na aba "Arquivo local"
  [['tabUrl', true], ['tabFile', false]].forEach(([id, hide]) => {
    $(id).addEventListener('click', () => $('batchBox').classList.toggle('is-hidden', hide));
  });

  async function toBuffer(file) {
    const ctx = new AudioContext();
    try {
      const decoded = await ctx.decodeAudioData(await file.arrayBuffer());
      const off = new OfflineAudioContext(Math.min(2, decoded.numberOfChannels),
        Math.ceil(decoded.duration * 44100), 44100);
      const src = off.createBufferSource();
      src.buffer = decoded;
      src.connect(off.destination);
      src.start();
      return await off.startRendering();
    } finally {
      await ctx.close();
    }
  }

  $('batchBtn').onclick = async () => {
    const files = [...$('batchFiles').files];
    if (!files.length || !window.DownloadManager) return;
    const kbps = Number($('bitrateSelect').value) || 192;
    $('batchBtn').disabled = true;
    $('batchBtn').textContent = 'Convertendo lote...';
    $('batchBtn').classList.add('is-loading');
    $('batchList').replaceChildren();
    let ok = 0;
    for (const [i, file] of files.entries()) {
      const li = document.createElement('li');
      const bar = document.createElement('progress');
      bar.max = 1;
      bar.value = 0;
      li.className = 'history-item';
      li.append(`${file.name} `, bar);
      $('batchList').append(li);
      try {
        const blob = await encodeMp3(await toBuffer(file), kbps, (p) => { bar.value = p; });
        window.DownloadManager.add(blob, `${file.name.replace(/\.[^.]+$/, '')}.mp3`);
        bar.value = 1;
        ok++;
      } catch (err) {
        if (err.name === 'AbortError') break;
        li.append(' (não foi possível converter)');
      }
    }
    if (ok) {
      const status = document.createElement('li');
      status.className = 'history-item';
      status.textContent = `${ok} arquivo(s) adicionado(s) aos downloads.`;
      $('batchList').append(status);
    }
    $('batchBtn').disabled = false;
    $('batchBtn').textContent = 'Converter para downloads';
    $('batchBtn').classList.remove('is-loading');
  };

  window.Melhorias = { encodeMp3, wave, tag };
})();
