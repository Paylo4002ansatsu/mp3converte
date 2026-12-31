importScripts('https://cdn.jsdelivr.net/npm/lamejs@1.2.1/lame.min.js');

const toPcm = (f) => {
  const out = new Int16Array(f.length);
  for (let i = 0; i < f.length; i++) {
    const s = Math.max(-1, Math.min(1, f[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
};

onmessage = ({ data: { channels, sampleRate, kbps } }) => {
  const [left, right] = channels.map(toPcm);
  const enc = new lamejs.Mp3Encoder(channels.length, sampleRate, kbps);
  const chunks = [];
  for (let i = 0, n = 0; i < left.length; i += 1152, n++) {
    const buf = enc.encodeBuffer(left.subarray(i, i + 1152), right && right.subarray(i, i + 1152));
    if (buf.length) chunks.push(new Uint8Array(buf));
    if (n % 100 === 0) postMessage({ progress: i / left.length });
  }
  const tail = enc.flush();
  if (tail.length) chunks.push(new Uint8Array(tail));
  postMessage({ blob: new Blob(chunks, { type: 'audio/mpeg' }) });
};
