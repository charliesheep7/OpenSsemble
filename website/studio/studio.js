const TRANSFORMERS_URL = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js";
const MP4_MUXER_URL = "https://cdn.jsdelivr.net/npm/mp4-muxer@5.2.2/build/mp4-muxer.mjs";
const FONT_FAMILY = "MontserratExtraBold";

const HOOK_TRIGGERS = new Set([
  "stop", "secret", "mistake", "mistakes", "truth", "never", "nobody", "crazy",
  "biggest", "shocking", "why", "how", "what", "wait", "actually", "literally",
  "here", "heres", "warning", "wrong", "million", "percent", "money", "free",
  "hack", "formula", "rule", "rules", "killer", "viral", "retention", "scroll",
  "scrolling", "first", "seconds", "problem", "solution", "reason", "best", "worst",
]);

const STOPWORDS = new Set([
  "the", "and", "that", "this", "with", "from", "have", "your", "about", "what",
  "when", "where", "which", "would", "could", "should", "there", "their", "they",
  "them", "into", "just", "like", "been", "more", "some", "very", "than", "then",
  "only", "also", "because", "while", "will", "were", "here", "make", "made",
  "even", "much", "such", "most", "over", "after", "before", "every", "still",
  "take", "want", "need", "know", "really", "going", "actually", "those", "these",
  "does", "doing", "done", "each", "time", "people", "something", "anything",
  "clip", "clips", "video", "videos",
]);

const KEYWORD_BADGES = [
  [["money", "dollar", "dollars", "cash", "revenue", "price", "spending", "paid", "cost", "free"], "MONEY"],
  [["viral", "fire", "killer", "views", "million", "addictive"], "VIRAL"],
  [["growth", "grow", "jump", "jumps", "fast", "scale", "boost"], "GROWTH"],
  [["secret", "formula", "hack", "tip", "idea", "truth", "strategy"], "INSIGHT"],
  [["mistake", "mistakes", "wrong", "stop", "warning", "never", "waste"], "ALERT"],
  [["second", "seconds", "time", "pause", "hour", "minute", "quick"], "TIMING"],
  [["win", "wins", "best", "top", "number", "percent"], "KEY STAT"],
  [["ffmpeg", "whisper", "local", "tool", "tools", "laptop", "rust", "browser"], "LOCAL"],
];

const SAMPLE_SEGMENTS = [
  {
    chapter: "01",
    title: "The 3-Second Viral Hook Formula",
    image: "/assets/mode-talking.jpg",
    cx: 0.28,
    text: "Stop scrolling for three seconds, because here is the biggest mistake creators make when clipping podcasts. Ninety percent of people waste the first two seconds instead of dropping the boldest claim right away.",
  },
  {
    chapter: "02",
    title: "Why Auto-Cutting Silence Doubles Retention",
    image: "/assets/mode-sports.jpg",
    cx: 0.50,
    text: "Why do some short videos hit one million views while nearly identical clips die fast? The secret comes down to pacing, dynamic punch in zooms, and highlighting every spoken word so viewers never swipe away.",
  },
  {
    chapter: "03",
    title: "Build Your Free In-Browser Creator Studio",
    image: "/assets/mode-game.jpg",
    cx: 0.72,
    text: "How much money are creators spending every year on cloud clipping subscriptions when your own browser can do it free? Local Whisper transcription, smart framing, and custom captions run with zero watermarks.",
  },
];

const FILTER_CSS = {
  none: "none",
  vibrant: "saturate(1.28) contrast(1.08)",
  warm: "sepia(0.18) saturate(1.2) brightness(1.03)",
  contrast: "contrast(1.26) saturate(1.05)",
  bw: "grayscale(1) contrast(1.12)",
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

const state = {
  videoMode: "talking",
  template: "hormozi",
  preferredLength: "medium",
  selectedFile: null,
  selectedFileName: "",
  projects: [],
  activeProjectId: null,
  editing: null, // { projectId, clipId, clipDraft }
  caps: { webgpu: false, webgpuFallback: true, webcodecs: false, audioEncoder: false },
  whisperCache: new Map(),
  muxerMod: null,
  transformersMod: null,
  cardPlayback: null, // { clipId, rafId, video, canvas, ctx, mediaEl, playing }
  editorPlayback: { playing: false, rafId: 0, video: null, sourceTime: 0, remappedTime: 0 },
  toastTimer: null,
  busy: false,
};

function shortId(len = 8) {
  const arr = new Uint8Array(len);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => (b % 36).toString(36)).join("");
}

function round3(v) {
  return Math.round(v * 1000) / 1000;
}

function round4(v) {
  return Math.round(v * 10000) / 10000;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function toast(msg, isErr = false) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.toggle("error", isErr);
  el.classList.remove("hidden");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => el.classList.add("hidden"), isErr ? 4500 : 3000);
}

function formatDuration(sec) {
  const s = Math.max(0, Number(sec) || 0);
  if (s >= 60) {
    const m = Math.floor(s / 60);
    const rem = Math.round(s % 60);
    return `${m}:${String(rem).padStart(2, "0")}`;
  }
  return `${s.toFixed(1)}s`;
}

function aspectDimensions(aspectRatio, maxShortSide = 1080) {
  const s = maxShortSide <= 720 ? 720 : 1080;
  if (aspectRatio === "1:1") return [s & ~1, s & ~1];
  if (aspectRatio === "16:9") {
    const w = s === 720 ? 1280 : 1920;
    return [w & ~1, s & ~1];
  }
  const h = s === 720 ? 1280 : 1920;
  return [s & ~1, h & ~1];
}

function hexToRgb(hex, fallback = [255, 255, 255]) {
  let s = String(hex || "").trim().replace(/^#/, "");
  if (s.length === 3) s = s.split("").map((c) => c + c).join("");
  if (s.length !== 6) return fallback;
  const r = parseInt(s.slice(0, 2), 16);
  const g = parseInt(s.slice(2, 4), 16);
  const b = parseInt(s.slice(4, 6), 16);
  if ([r, g, b].some((n) => Number.isNaN(n))) return fallback;
  return [r, g, b];
}

function contrastInk(rgb) {
  const lum = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];
  return lum > 145 ? "#09090b" : "#fafafa";
}

function rgbaStr(rgb, alpha = 1) {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

function stripEmojiLike(text) {
  return String(text || "").replace(/[\u{10000}-\u{10FFFF}\u2600-\u27BF]/gu, "").trim();
}

function setPipelineProgress(stage, pct, title, msg) {
  const card = $("#active-job-card");
  card.classList.remove("hidden");
  const stages = ["ingest", "whisper", "score", "frame", "export"];
  const idx = stages.indexOf(stage);
  $("#job-stage-badge").textContent = stage === "done" ? "Done" : stage;
  $("#job-title-label").textContent = title || "Processing";
  $("#job-pct").textContent = `${Math.round(clamp(pct, 0, 100))}%`;
  $("#job-bar").style.width = `${clamp(pct, 0, 100)}%`;
  $("#job-msg").textContent = msg || "";
  $$("#pipeline-tracker li").forEach((li, i) => {
    li.classList.toggle("done", stage === "done" || (idx >= 0 && i < idx));
    li.classList.toggle("active", stage !== "done" && i === idx);
  });
}

async function detectCapabilities() {
  try {
    if (navigator.gpu) {
      const adapter = await navigator.gpu.requestAdapter();
      if (adapter) {
        state.caps.webgpu = true;
        state.caps.webgpuFallback = Boolean(adapter.isFallbackAdapter);
      }
    }
  } catch {
    state.caps.webgpu = false;
  }
  state.caps.webcodecs = typeof VideoEncoder !== "undefined" && typeof VideoFrame !== "undefined";
  state.caps.audioEncoder = typeof AudioEncoder !== "undefined" && typeof AudioData !== "undefined";

  const aiLabel = state.caps.webgpu && !state.caps.webgpuFallback ? "WebGPU" : "WASM";
  const encLabel = state.caps.webcodecs ? "WebCodecs" : "MediaRecorder";
  $("#engine-pill .label").textContent = `${aiLabel} + ${encLabel} · Ready`;
}

async function ensureFontLoaded() {
  try {
    await document.fonts?.load(`800 48px "${FONT_FAMILY}"`);
  } catch {}
}

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function loadMuxerModule() {
  if (!state.muxerMod) {
    state.muxerMod = await import(MP4_MUXER_URL);
  }
  return state.muxerMod;
}

async function loadTransformersModule() {
  if (!state.transformersMod) {
    const mod = await import(TRANSFORMERS_URL);
    if (mod?.env) {
      mod.env.allowLocalModels = false;
    }
    state.transformersMod = mod;
  }
  return state.transformersMod;
}

function createVideoElement(src) {
  const v = document.createElement("video");
  v.src = src;
  v.muted = true;
  v.playsInline = true;
  v.preload = "auto";
  v.crossOrigin = "anonymous";
  return v;
}

function waitForMetadata(video, timeoutMs = 8000) {
  if (video.readyState >= 1 && video.duration > 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Timed out loading video metadata."));
    }, timeoutMs);
    const onLoaded = () => {
      cleanup();
      resolve();
    };
    const onErr = () => {
      cleanup();
      reject(new Error("Could not decode this video format in the browser."));
    };
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener("loadedmetadata", onLoaded);
      video.removeEventListener("error", onErr);
    };
    video.addEventListener("loadedmetadata", onLoaded, { once: true });
    video.addEventListener("error", onErr, { once: true });
  });
}

function safeSeek(video, targetTime, timeoutMs = 400) {
  const maxT = Number.isFinite(video.duration) && video.duration > 0 ? Math.max(0, video.duration - 0.02) : targetTime;
  const t = clamp(targetTime, 0, maxT);
  if (Math.abs(video.currentTime - t) < 0.002 && video.readyState >= 2) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeEventListener("seeked", finish);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    video.addEventListener("seeked", finish, { once: true });
    try {
      video.currentTime = t;
    } catch {
      finish();
    }
  });
}

async function decodeAudioTrack(blob, fallbackDuration) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!AudioCtx || !OfflineCtx) {
    return { audioBuffer: null, pcm16k: new Float32Array(0), silent: true };
  }
  const tmpCtx = new AudioCtx();
  try {
    const ab = await blob.arrayBuffer();
    const decoded = await tmpCtx.decodeAudioData(ab.slice(0));
    const dur = Math.max(0.5, decoded.duration);

    // Resample to mono 16kHz for Whisper + RMS curve
    const off16 = new OfflineCtx(1, Math.ceil(dur * 16000), 16000);
    const src16 = off16.createBufferSource();
    src16.buffer = decoded;
    src16.connect(off16.destination);
    src16.start(0);
    const rendered16 = await off16.startRendering();
    const pcm16k = rendered16.getChannelData(0).slice();

    // Ensure 48kHz buffer for crisp WebCodecs export
    let audioBuffer = decoded;
    if (decoded.sampleRate !== 48000) {
      const ch = Math.min(2, Math.max(1, decoded.numberOfChannels));
      const off48 = new OfflineCtx(ch, Math.ceil(dur * 48000), 48000);
      const src48 = off48.createBufferSource();
      src48.buffer = decoded;
      src48.connect(off48.destination);
      src48.start(0);
      audioBuffer = await off48.startRendering();
    }
    return { audioBuffer, pcm16k, silent: false };
  } catch {
    const dur = Math.max(1, fallbackDuration || 6);
    const silentBuf = tmpCtx.createBuffer(1, Math.ceil(dur * 48000), 48000);
    return { audioBuffer: silentBuf, pcm16k: new Float32Array(Math.ceil(dur * 16000)), silent: true };
  } finally {
    tmpCtx.close().catch(() => {});
  }
}

function makeStarterWords(duration) {
  const tokens = ["Watch", "this", "clip", "and", "edit", "your", "captions", "right", "here"];
  const span = clamp((duration || 6) / tokens.length, 0.35, 0.9);
  return tokens.map((w, i) => ({
    id: shortId(6),
    word: w,
    display_word: w,
    start: round3(i * span),
    end: round3(Math.min(duration || 6, (i + 0.9) * span)),
    probability: 1,
    deleted: false,
  }));
}

async function negotiateVideoEncoder(width, height, fps = 24, bitrate = 4_000_000) {
  if (!state.caps.webcodecs) return null;
  const w = width & ~1;
  const h = height & ~1;
  const candidates = [
    { codec: "avc1.640028", muxerCodec: "avc", avc: { format: "avc" } },
    { codec: "avc1.4d0028", muxerCodec: "avc", avc: { format: "avc" } },
    { codec: "avc1.420028", muxerCodec: "avc", avc: { format: "avc" } },
    { codec: "vp09.00.10.08", muxerCodec: "vp9" },
  ];
  for (const c of candidates) {
    try {
      const cfg = {
        codec: c.codec,
        width: w,
        height: h,
        bitrate,
        framerate: fps,
        ...(c.avc ? { avc: c.avc } : {}),
      };
      const support = await VideoEncoder.isConfigSupported(cfg);
      if (support?.supported) {
        return { config: cfg, muxerCodec: c.muxerCodec };
      }
    } catch {}
  }
  return null;
}

async function negotiateAudioEncoder(sampleRate = 48000, channels = 1) {
  if (!state.caps.audioEncoder) return null;
  const ch = Math.min(2, Math.max(1, channels));
  const candidates = [
    { codec: "mp4a.40.2", muxerCodec: "aac", bitrate: 128_000 },
    { codec: "opus", muxerCodec: "opus", bitrate: 96_000 },
  ];
  for (const c of candidates) {
    try {
      const cfg = {
        codec: c.codec,
        sampleRate,
        numberOfChannels: ch,
        bitrate: c.bitrate,
      };
      const support = await AudioEncoder.isConfigSupported(cfg);
      if (support?.supported) {
        return { config: cfg, muxerCodec: c.muxerCodec };
      }
    } catch {}
  }
  return null;
}

function buildSampleWordsAndAudio(sampleRate = 48000) {
  const segDur = 7.4;
  const gapDur = 0.6;
  const totalDur = SAMPLE_SEGMENTS.length * segDur + (SAMPLE_SEGMENTS.length - 1) * gapDur;
  const words = [];
  const windows = [];

  const totalSamples = Math.ceil(totalDur * sampleRate);
  const pcm = new Float32Array(totalSamples);
  const pcm16k = new Float32Array(Math.ceil(totalDur * 16000));

  SAMPLE_SEGMENTS.forEach((seg, si) => {
    const segStart = si * (segDur + gapDur);
    const segEnd = segStart + segDur;
    const rawTokens = seg.text.split(/\s+/);
    const step = (segDur - 0.5) / rawTokens.length;
    const segWords = rawTokens.map((tok, wi) => {
      const ws = round3(segStart + 0.25 + wi * step);
      const we = round3(ws + step * 0.86);
      const item = {
        id: shortId(6),
        word: tok,
        display_word: tok,
        start: ws,
        end: we,
        probability: 0.99,
        deleted: false,
      };
      words.push(item);
      return item;
    });
    windows.push({
      start: round3(segStart),
      end: round3(segEnd),
      words: segWords,
      text: seg.text,
      chapter: seg.chapter,
      title: seg.title,
      cx: seg.cx,
    });

    // Warm synthesized speech-cadence tone bed per word so playback & RMS curve feel alive
    segWords.forEach((w, wi) => {
      const baseHz = 135 + si * 18 + (wi % 5) * 14;
      const s0 = Math.floor(w.start * sampleRate);
      const s1 = Math.min(totalSamples, Math.floor(w.end * sampleRate));
      const len = Math.max(1, s1 - s0);
      for (let i = s0; i < s1; i++) {
        const t = i / sampleRate;
        const p = (i - s0) / len;
        const env = Math.sin(Math.PI * p) ** 0.7;
        const mod = 0.65 + 0.35 * Math.sin(2 * Math.PI * 5.2 * t);
        const val = (Math.sin(2 * Math.PI * baseHz * t) * 0.14 + Math.sin(2 * Math.PI * baseHz * 2 * t) * 0.05) * env * mod;
        pcm[i] += val;
      }

      const k0 = Math.floor(w.start * 16000);
      const k1 = Math.min(pcm16k.length, Math.floor(w.end * 16000));
      const klen = Math.max(1, k1 - k0);
      for (let i = k0; i < k1; i++) {
        const t = i / 16000;
        const p = (i - k0) / klen;
        const env = Math.sin(Math.PI * p) ** 0.7;
        pcm16k[i] += (0.42 + 0.25 * Math.sin(2 * Math.PI * 4.5 * t)) * env * Math.sin(2 * Math.PI * baseHz * t);
      }
    });
  });

  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const ctx = new AudioCtx();
  const audioBuffer = ctx.createBuffer(1, totalSamples, sampleRate);
  audioBuffer.copyToChannel(pcm, 0);
  ctx.close().catch(() => {});

  return { totalDur, words, windows, audioBuffer, pcm16k };
}

function drawCover(ctx, img, dx, dy, dw, dh) {
  if (!img || !img.naturalWidth) {
    ctx.fillStyle = "#101326";
    ctx.fillRect(dx, dy, dw, dh);
    return;
  }
  const ir = img.naturalWidth / img.naturalHeight;
  const dr = dw / dh;
  let sx = 0; let sy = 0; let sw = img.naturalWidth; let sh = img.naturalHeight;
  if (ir > dr) {
    sw = img.naturalHeight * dr;
    sx = (img.naturalWidth - sw) / 2;
  } else {
    sh = img.naturalWidth / dr;
    sy = (img.naturalHeight - sh) / 2;
  }
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

function drawSampleFrame(ctx, w, h, t, imgs, sampleData) {
  const segLen = 8.0;
  const si = Math.min(SAMPLE_SEGMENTS.length - 1, Math.floor(t / segLen));
  const seg = SAMPLE_SEGMENTS[si];
  const img = imgs[si];

  drawCover(ctx, img, 0, 0, w, h);
  ctx.fillStyle = "rgba(7, 9, 19, 0.42)";
  ctx.fillRect(0, 0, w, h);

  // Subtle top studio badge
  ctx.fillStyle = "rgba(7, 9, 19, 0.82)";
  roundRectPath(ctx, 28, 24, 178, 36, 18);
  ctx.fill();
  ctx.font = `800 15px "${FONT_FAMILY}", sans-serif`;
  ctx.fillStyle = "#67e8f9";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(`SAMPLE · ${seg.chapter}`, 46, 42);

  ctx.fillStyle = "#f8f7ff";
  ctx.font = `800 22px "${FONT_FAMILY}", sans-serif`;
  ctx.fillText(seg.title, 224, 42);

  // Moving speaker card to exercise smart face/motion tracking across chapters
  let cx = seg.cx;
  const localT = t - si * segLen;
  if (si > 0 && localT < 0.7) {
    const prevCx = SAMPLE_SEGMENTS[si - 1].cx;
    cx = prevCx + (seg.cx - prevCx) * (localT / 0.7);
  }
  const cardX = Math.round(cx * w);
  const cardY = Math.round(h * 0.54);
  const cw = 216;
  const ch = 264;
  ctx.save();
  ctx.shadowColor = "rgba(34, 211, 238, 0.25)";
  ctx.shadowBlur = 24;
  ctx.fillStyle = "rgba(18, 22, 42, 0.9)";
  roundRectPath(ctx, cardX - cw / 2, cardY - ch / 2, cw, ch, 22);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = "rgba(167, 139, 250, 0.65)";
  ctx.lineWidth = 2;
  roundRectPath(ctx, cardX - cw / 2, cardY - ch / 2, cw, ch, 22);
  ctx.stroke();

  // Warm skin-tone avatar silhouette so YCbCr tracker locks onto it
  const pulse = 1 + 0.04 * Math.sin(t * 9.5);
  ctx.fillStyle = "#d99d76";
  ctx.beginPath();
  ctx.arc(cardX, cardY - 46, 42 * pulse, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#4f46e5";
  roundRectPath(ctx, cardX - 60, cardY + 6, 120, 74, 28);
  ctx.fill();

  // Animated audio waveform inside card
  const barCount = 14;
  const bw = 5;
  const gap = 4;
  const startX = cardX - ((barCount * (bw + gap) - gap) / 2);
  const wordActive = sampleData.words.some((wd) => t >= wd.start && t <= wd.end);
  for (let b = 0; b < barCount; b++) {
    const bh = wordActive ? 8 + Math.abs(Math.sin(t * 11 + b * 0.7)) * 24 : 5;
    ctx.fillStyle = b % 2 === 0 ? "#fde047" : "#22d3ee";
    roundRectPath(ctx, startX + b * (bw + gap), cardY + 104 - bh / 2, bw, bh, 3);
    ctx.fill();
  }
}

async function synthesizeSampleVideoBlob() {
  const sampleData = buildSampleWordsAndAudio(48000);
  const imgs = await Promise.all(SAMPLE_SEGMENTS.map((s) => loadImage(s.image)));
  const w = 960;
  const h = 540;
  const fps = 16;
  const totalFrames = Math.ceil(sampleData.totalDur * fps);

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");

  const vCfg = await negotiateVideoEncoder(w, h, fps, 2_400_000);
  if (vCfg) {
    const { Muxer, ArrayBufferTarget } = await loadMuxerModule();
    const aCfg = await negotiateAudioEncoder(48000, 1);
    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
      target,
      video: { codec: vCfg.muxerCodec, width: w, height: h },
      ...(aCfg ? { audio: { codec: aCfg.muxerCodec, numberOfChannels: 1, sampleRate: 48000 } } : {}),
      fastStart: "in-memory",
    });

    const vEnc = new VideoEncoder({
      output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
      error: (e) => console.error("sample vEnc", e),
    });
    vEnc.configure(vCfg.config);

    let aEnc = null;
    if (aCfg) {
      aEnc = new AudioEncoder({
        output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
        error: (e) => console.error("sample aEnc", e),
      });
      aEnc.configure(aCfg.config);
      await encodeAudioBuffer(aEnc, sampleData.audioBuffer, 48000);
      await aEnc.flush();
      aEnc.close();
    }

    for (let i = 0; i < totalFrames; i++) {
      const t = i / fps;
      drawSampleFrame(ctx, w, h, t, imgs, sampleData);
      const frame = new VideoFrame(canvas, { timestamp: Math.round(t * 1_000_000), duration: Math.round(1_000_000 / fps) });
      vEnc.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      frame.close();
      if (i % 16 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    await vEnc.flush();
    vEnc.close();
    muxer.finalize();
    const blob = new Blob([target.buffer], { type: "video/mp4" });
    return { blob, ...sampleData };
  }

  // Fallback for browsers without WebCodecs: create a short silent MediaRecorder sample
  const stream = canvas.captureStream(16);
  const rec = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported("video/webm") ? "video/webm" : undefined });
  const chunks = [];
  rec.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };
  const done = new Promise((res) => { rec.onstop = res; });
  rec.start();
  const startWall = performance.now();
  await new Promise((res) => {
    const tick = () => {
      const elapsed = (performance.now() - startWall) / 1000;
      const mappedT = Math.min(sampleData.totalDur - 0.1, elapsed * 4.0);
      drawSampleFrame(ctx, w, h, mappedT, imgs, sampleData);
      if (elapsed >= 2.2) {
        rec.stop();
        res();
      } else {
        requestAnimationFrame(tick);
      }
    };
    tick();
  });
  await done;
  const blob = new Blob(chunks, { type: "video/webm" });
  return { blob, ...sampleData };
}

async function encodeAudioBuffer(audioEncoder, audioBuffer, sampleRate = 48000) {
  const numCh = Math.min(2, Math.max(1, audioBuffer.numberOfChannels));
  const totalFrames = audioBuffer.length;
  const chunkSize = 4096;
  const channels = [];
  for (let c = 0; c < numCh; c++) channels.push(audioBuffer.getChannelData(c));

  for (let offset = 0; offset < totalFrames; offset += chunkSize) {
    const len = Math.min(chunkSize, totalFrames - offset);
    const planar = new Float32Array(len * numCh);
    for (let c = 0; c < numCh; c++) {
      planar.set(channels[c].subarray(offset, offset + len), c * len);
    }
    const ad = new AudioData({
      format: "f32-planar",
      sampleRate,
      numberOfFrames: len,
      numberOfChannels: numCh,
      timestamp: Math.round((offset / sampleRate) * 1_000_000),
      data: planar,
    });
    audioEncoder.encode(ad);
    ad.close();
  }
}

async function transcribeWithWhisper(pcm16k, modelSize, spokenLang, translateToEn, onProgress) {
  const { pipeline } = await loadTransformersModule();
  const size = modelSize === "base" ? "base" : "tiny";
  const wantWebGpu = state.caps.webgpu && !state.caps.webgpuFallback;

  const loadPipe = async (useWebGpu) => {
    const repo = useWebGpu ? `onnx-community/whisper-${size}` : `Xenova/whisper-${size}`;
    const key = `${repo}:${useWebGpu ? "webgpu" : "wasm"}`;
    if (state.whisperCache.has(key)) return state.whisperCache.get(key);
    onProgress?.(12, `Loading Whisper ${size} (${useWebGpu ? "WebGPU" : "WASM"})…`);
    const opts = {
      device: useWebGpu ? "webgpu" : "wasm",
      dtype: useWebGpu ? { encoder_model: "fp32", decoder_model_merged: "q4" } : "q8",
      progress_callback: (ev) => {
        if (ev?.status === "progress" && typeof ev.progress === "number") {
          const pct = 12 + (ev.progress / 100) * 30;
          const file = ev.file ? ` ${ev.file.split("/").pop()}` : "";
          onProgress?.(pct, `Downloading Whisper ${size}${file}: ${Math.round(ev.progress)}%`);
        }
      },
    };
    const p = await pipeline("automatic-speech-recognition", repo, opts);
    state.whisperCache.set(key, p);
    return p;
  };

  let asr;
  try {
    asr = await loadPipe(wantWebGpu);
  } catch (err) {
    if (wantWebGpu) {
      onProgress?.(16, "WebGPU unavailable — falling back to WASM Whisper…");
      asr = await loadPipe(false);
    } else {
      throw err;
    }
  }

  onProgress?.(46, "Transcribing audio with word-level timestamps…");
  const out = await asr(pcm16k, {
    return_timestamps: "word",
    chunk_length_s: 30,
    stride_length_s: 5,
    language: spokenLang && spokenLang !== "auto" ? spokenLang : undefined,
    task: translateToEn ? "translate" : "transcribe",
  });

  const chunks = Array.isArray(out?.chunks) ? out.chunks : [];
  const words = [];
  chunks.forEach((ch) => {
    const raw = String(ch.text || "").trim();
    if (!raw) return;
    const ts = Array.isArray(ch.timestamp) ? ch.timestamp : [0, 0];
    const start = Number.isFinite(ts[0]) ? Math.max(0, ts[0]) : (words.at(-1)?.end || 0);
    const end = Number.isFinite(ts[1]) && ts[1] > start ? ts[1] : start + 0.35;
    words.push({
      id: shortId(6),
      word: raw,
      display_word: raw,
      start: round3(start),
      end: round3(end),
      probability: 0.96,
      deleted: false,
    });
  });

  if (!words.length && out?.text?.trim()) {
    const tokens = out.text.trim().split(/\s+/);
    const totalDur = pcm16k.length / 16000;
    const step = Math.max(0.25, totalDur / tokens.length);
    tokens.forEach((tok, i) => {
      words.push({
        id: shortId(6),
        word: tok,
        display_word: tok,
        start: round3(i * step),
        end: round3((i + 0.88) * step),
        probability: 0.9,
        deleted: false,
      });
    });
  }
  return words;
}

// --- Viral Clip Curator (JS port of src-tauri/src/curator.rs) ---
function computeRmsCurve(pcm16k, binSec = 0.25) {
  if (!pcm16k || !pcm16k.length) return new Array(10).fill(0.5);
  const binSize = Math.max(1, Math.floor(16000 * binSec));
  const bins = [];
  for (let i = 0; i < pcm16k.length; i += binSize) {
    const end = Math.min(pcm16k.length, i + binSize);
    let sumSq = 0;
    for (let j = i; j < end; j++) sumSq += pcm16k[j] * pcm16k[j];
    bins.push(Math.sqrt(sumSq / Math.max(1, end - i)));
  }
  const sorted = bins.slice().sort((a, b) => a - b);
  const p98 = Math.max(1e-4, sorted[Math.floor(((sorted.length - 1) * 98) / 100)] || 1e-4);
  return bins.map((v) => clamp(v / p98, 0, 1));
}

function groupSentences(words) {
  const out = [];
  let cur = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    cur.push(w);
    const nextGap = i + 1 < words.length ? words[i + 1].start - w.end : 9.9;
    const t = w.word.replace(/["')]+$/, "");
    const endPunct = /[.!?]$/.test(t);
    if (endPunct || nextGap >= 0.72 || cur.length >= 34) {
      out.push({
        start: cur[0].start,
        end: cur[cur.length - 1].end,
        words: cur,
        text: cur.map((x) => x.display_word).join(" "),
      });
      cur = [];
    }
  }
  if (cur.length) {
    out.push({
      start: cur[0].start,
      end: cur[cur.length - 1].end,
      words: cur,
      text: cur.map((x) => x.display_word).join(" "),
    });
  }
  return out;
}

function scoreWindow(text, winWords, start, end, rmsCurve, binSec = 0.25) {
  const dur = Math.max(1, end - start);
  const lower = text.toLowerCase();
  const tokens = lower.match(/[a-z0-9']+/g) || [];
  const opener = text.split(/\s+/).slice(0, 16).join(" ").toLowerCase();
  const openerTokens = new Set(opener.match(/[a-z0-9']+/g) || []);

  // 1. Hook opener (0..35)
  let hook = 12;
  if (opener.includes("?")) hook += 9;
  if (/\b(\d+|percent|million|billion|three|two|ten|ninety|hundred)\b/.test(opener)) hook += 7;
  let hits = 0;
  HOOK_TRIGGERS.forEach((tr) => { if (openerTokens.has(tr)) hits++; });
  hook += Math.min(10, hits * 3);
  if (openerTokens.has("you") || openerTokens.has("your")) hook += 4;
  hook = Math.min(35, hook);

  // 2. Energy (0..25)
  const b0 = Math.min(Math.max(0, rmsCurve.length - 1), Math.floor(start / binSec));
  const b1 = Math.min(rmsCurve.length, Math.max(b0 + 1, Math.floor(end / binSec)));
  const seg = rmsCurve.slice(b0, b1);
  const meanE = seg.length ? seg.reduce((a, b) => a + b, 0) / seg.length : 0.5;
  const varE = seg.length ? seg.reduce((a, v) => a + (v - meanE) ** 2, 0) / seg.length : 0.02;
  const energy = Math.min(25, Math.round(10 + 10 * meanE + 18 * Math.sqrt(varE)));

  // 3. Pacing (0..25)
  const wps = winWords.length / dur;
  let pace = 14;
  if (wps >= 2.1 && wps <= 3.9) pace += 7;
  else if (wps >= 1.6 && wps <= 4.4) pace += 4;
  if (/[.!?]["')]*$/.test(text.trim())) pace += 4;
  pace = Math.min(25, pace);

  // 4. Payoff density (0..15)
  const content = tokens.filter((t) => t.length > 3 && !STOPWORDS.has(t));
  const uniq = new Set(content);
  const richness = uniq.size / Math.max(1, content.length);
  const payoff = Math.min(15, Math.round(7 + 8 * richness));

  const total = hook + energy + pace + payoff;
  const score = Math.round(clamp(58 + total * 0.41, 64, 98));
  return { score, breakdown: { hook, energy, pace, payoff } };
}

function buildHookTitle(text, index) {
  const first = String(text || "").split(/[.!?]/)[0].trim();
  const ws = first.split(/\s+/).filter(Boolean);
  const joined = ws.length > 9 ? `${ws.slice(0, 9).join(" ").replace(/[,;:]+$/, "")}...` : ws.join(" ");
  if (!joined) return `Highlight Clip #${index + 1}`;
  return joined[0].toUpperCase() + joined.slice(1);
}

function extractHashtags(text) {
  const freq = new Map();
  (String(text || "").toLowerCase().match(/[a-z]{4,}/g) || []).forEach((w) => {
    if (!STOPWORDS.has(w)) freq.set(w, (freq.get(w) || 0) + 1);
  });
  const top = Array.from(freq.entries()).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([w]) => `#${w}`);
  return top.length ? [...top, "#shorts"] : ["#shorts", "#viral", "#clips"];
}

function curateClips(words, totalDuration, pcm16k, preferredLength, maxClips, presetWindows = null) {
  const rmsCurve = computeRmsCurve(pcm16k, 0.25);
  const makeClip = (win, idx) => {
    const start = round3(Math.max(0, win.start));
    const end = round3(Math.min(totalDuration || win.end, Math.max(start + 0.8, win.end)));
    const { score, breakdown } = scoreWindow(win.text, win.words, start, end, rmsCurve, 0.25);
    const title = win.title || buildHookTitle(win.text, idx);
    const hookText = win.title
      ? win.title.toUpperCase()
      : buildHookTitle(win.text, idx).replace(/\.\.\.$/, "").toUpperCase();
    return {
      clip_id: shortId(8),
      index: idx,
      title,
      hook_text: hookText,
      hashtags: extractHashtags(win.text),
      viral_score: score,
      score_breakdown: breakdown,
      start,
      end,
      words: win.words.map((w) => ({ ...w })),
      track: win.cx != null ? [{ t: 0, cx: win.cx }, { t: round3(end - start), cx: win.cx }] : [{ t: 0, cx: 0.5 }],
      facecam: null,
      style: currentStyleConfig(),
    };
  };

  if (presetWindows && presetWindows.length) {
    return presetWindows
      .slice(0, Math.max(1, maxClips))
      .map((win, idx) => makeClip(win, idx))
      .sort((a, b) => b.viral_score - a.viral_score)
      .map((c, i) => ({ ...c, index: i }));
  }

  if (preferredLength === "original" || totalDuration <= 12) {
    const text = words.map((w) => w.display_word).join(" ");
    return [makeClip({ start: 0, end: totalDuration, words, text }, 0)];
  }

  const [minD, maxD] = preferredLength === "short"
    ? [8, 28]
    : preferredLength === "long"
      ? [45, 90]
      : [20, 58];

  const sentences = groupSentences(words);
  const candidates = [];
  for (let i = 0; i < sentences.length; i++) {
    let accWords = [];
    const st = sentences[i].start;
    for (let j = i; j < sentences.length; j++) {
      accWords = accWords.concat(sentences[j].words);
      const en = sentences[j].end;
      const d = en - st;
      if (d >= minD && d <= maxD) {
        const text = accWords.map((w) => w.display_word).join(" ");
        const { score } = scoreWindow(text, accWords, st, en, rmsCurve, 0.25);
        candidates.push({ start: st, end: en, words: accWords, text, score });
      }
      if (d > maxD) break;
    }
  }

  if (!candidates.length && sentences.length) {
    const text = words.map((w) => w.display_word).join(" ");
    return [makeClip({ start: words[0]?.start || 0, end: Math.max(totalDuration, words.at(-1)?.end || 1), words, text }, 0)];
  }

  candidates.sort((a, b) => b.score - a.score);
  const picked = [];
  for (const c of candidates) {
    if (picked.length >= maxClips) break;
    const overlaps = picked.some((p) => {
      const ov = Math.min(p.end, c.end) - Math.max(p.start, c.start);
      return ov > Math.min(p.end - p.start, c.end - c.start) * 0.35;
    });
    if (!overlaps) picked.push(c);
  }
  if (!picked.length && candidates.length) picked.push(candidates[0]);
  return picked.map((win, idx) => makeClip(win, idx));
}

// --- Smart Framing Tracker (JS port of src-tauri/src/tracker.rs) ---
function isSkinRgb(r, g, b) {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  if (y < 45) return false;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return cb >= 77 && cb <= 127 && cr >= 133 && cr <= 175;
}

function smoothAndThin(samples, maxKfs = 24, deadband = 0.032) {
  if (!samples.length) return [{ t: 0, cx: 0.5 }];
  if (samples.length === 1) return [{ t: round3(samples[0].t), cx: round4(clamp(samples[0].cx, 0.12, 0.88)) }];

  const alpha = 0.28;
  const fwd = [samples[0].cx];
  for (let i = 1; i < samples.length; i++) {
    fwd.push(alpha * samples[i].cx + (1 - alpha) * fwd[i - 1]);
  }
  const bwd = new Array(fwd.length).fill(0);
  bwd[fwd.length - 1] = fwd[fwd.length - 1];
  for (let i = fwd.length - 2; i >= 0; i--) {
    bwd[i] = alpha * fwd[i] + (1 - alpha) * bwd[i + 1];
  }

  const smoothed = samples.map((s, i) => ({ t: s.t, cx: clamp(bwd[i], 0.12, 0.88) }));
  let kept = [smoothed[0]];
  for (let i = 1; i < smoothed.length - 1; i++) {
    if (Math.abs(smoothed[i].cx - kept[kept.length - 1].cx) >= deadband) {
      kept.push(smoothed[i]);
    }
  }
  kept.push(smoothed[smoothed.length - 1]);

  if (kept.length > maxKfs) {
    const thinned = [];
    for (let i = 0; i < maxKfs; i++) {
      thinned.push(kept[Math.floor((i * (kept.length - 1)) / (maxKfs - 1))]);
    }
    kept = thinned;
  }
  return kept.map((k) => ({ t: round3(k.t), cx: round4(k.cx) }));
}

async function trackClipSubject(videoEl, clip, videoMode) {
  const SW = 320;
  const SH = 180;
  const canvas = document.createElement("canvas");
  canvas.width = SW;
  canvas.height = SH;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  const dur = Math.max(0.5, clip.end - clip.start);
  const fps = videoMode === "sports" ? 2 : 1.5;
  const count = Math.min(32, Math.max(2, Math.floor(dur * fps)));
  const roiH = videoMode === "sports" ? SH : Math.floor(SH * 0.78);

  let prevGray = null;
  let lastCx = 0.5;
  const samples = [];
  const cornerScores = [0, 0, 0, 0]; // tl, tr, bl, br

  for (let i = 0; i < count; i++) {
    const tRel = (i / Math.max(1, count - 1)) * dur;
    await safeSeek(videoEl, clip.start + tRel);
    ctx.drawImage(videoEl, 0, 0, SW, SH);
    const data = ctx.getImageData(0, 0, SW, SH).data;
    const gray = new Uint8Array(SW * SH);

    let skinW = 0; let skinX = 0;
    let motW = 0; let motX = 0;

    for (let y = 0; y < SH; y++) {
      const row = y * SW;
      for (let x = 0; x < SW; x++) {
        const pi = (row + x) * 4;
        const r = data[pi];
        const g = data[pi + 1];
        const b = data[pi + 2];
        const lum = (r * 77 + g * 150 + b * 29) >> 8;
        gray[row + x] = lum;

        const isSkin = isSkinRgb(r, g, b);
        if (y < roiH) {
          if (isSkin) {
            skinW += 1;
            skinX += x;
          }
          if (prevGray) {
            const diff = Math.abs(lum - prevGray[row + x]);
            if (diff > 20) {
              motW += diff;
              motX += x * diff;
            }
          }
        }
        // 4-corner webcam activity score
        if (videoMode === "game" || clip.style.crop_mode === "game_split") {
          const isLeft = x < SW * 0.3;
          const isRight = x > SW * 0.7;
          const isTop = y < SH * 0.38;
          const isBot = y > SH * 0.62;
          const hit = isSkin ? 2 : 0;
          if (isTop && isLeft) cornerScores[0] += hit;
          else if (isTop && isRight) cornerScores[1] += hit;
          else if (isBot && isLeft) cornerScores[2] += hit;
          else if (isBot && isRight) cornerScores[3] += hit;
        }
      }
    }

    const skinCx = skinW > 140 ? (skinX / skinW) / SW : null;
    const motCx = motW > 2400 ? (motX / motW) / SW : null;
    if (videoMode === "sports") {
      lastCx = motCx !== null ? 0.75 * motCx + 0.25 * lastCx : lastCx;
    } else if (skinCx !== null && motCx !== null) {
      lastCx = 0.68 * skinCx + 0.32 * motCx;
    } else if (skinCx !== null) {
      lastCx = skinCx;
    } else if (motCx !== null) {
      lastCx = 0.62 * motCx + 0.38 * lastCx;
    }
    samples.push({ t: tRel, cx: lastCx });
    prevGray = gray;
  }

  const corners = [
    { x: 0.0, y: 0.0, w: 0.28, h: 0.35 },
    { x: 0.72, y: 0.0, w: 0.28, h: 0.35 },
    { x: 0.0, y: 0.65, w: 0.28, h: 0.35 },
    { x: 0.72, y: 0.65, w: 0.28, h: 0.35 },
  ];
  let bestCorner = 3;
  for (let c = 0; c < 4; c++) {
    if (cornerScores[c] > cornerScores[bestCorner]) bestCorner = c;
  }

  return {
    track: smoothAndThin(samples, 24, 0.032),
    facecam: corners[bestCorner],
  };
}

function interpolateTrack(track, tRel) {
  if (!track || !track.length) return 0.5;
  if (tRel <= track[0].t) return track[0].cx;
  for (let i = 1; i < track.length; i++) {
    if (tRel <= track[i].t) {
      const a = track[i - 1];
      const b = track[i];
      const span = Math.max(0.001, b.t - a.t);
      const frac = clamp((tRel - a.t) / span, 0, 1);
      return a.cx + (b.cx - a.cx) * frac;
    }
  }
  return track[track.length - 1].cx;
}

// --- Shared Kept-Intervals Logic (port of src-tauri/src/renderer.rs) ---
function computeKeptIntervals(clipStart, clipEnd, words, autoCut) {
  const maxGap = 0.55;
  const pad = 0.14;
  const active = words
    .filter((w) => !w.deleted && w.end > clipStart && w.start < clipEnd)
    .map((w) => ({ ...w }))
    .sort((a, b) => a.start - b.start);

  if (!active.length) {
    return { kept: [[clipStart, Math.max(clipStart + 0.5, clipEnd)]], remapped: [], totalDuration: Math.max(0.5, clipEnd - clipStart) };
  }

  const totalInWin = words.filter((w) => w.end > clipStart && w.start < clipEnd).length;
  if (!autoCut && active.length === totalInWin) {
    const remapped = active.map((w) => ({
      ...w,
      start: round3(Math.max(0, w.start - clipStart)),
      end: round3(Math.max(0.05, Math.min(clipEnd, w.end) - clipStart)),
    }));
    const dur = Math.max(0.5, clipEnd - clipStart);
    return { kept: [[clipStart, Math.max(clipStart + 0.5, clipEnd)]], remapped, totalDuration: dur };
  }

  const intervals = [];
  for (const w of active) {
    const ws = Math.max(clipStart, w.start - pad);
    const we = Math.min(clipEnd, w.end + pad);
    const last = intervals[intervals.length - 1];
    if (last && ws - last[1] <= maxGap) {
      last[1] = Math.max(last[1], we);
      continue;
    }
    intervals.push([ws, we]);
  }

  while (intervals.length > 18) {
    let minIdx = 0;
    let minGap = Infinity;
    for (let i = 0; i < intervals.length - 1; i++) {
      const g = intervals[i + 1][0] - intervals[i][1];
      if (g < minGap) { minGap = g; minIdx = i; }
    }
    intervals[minIdx][1] = intervals[minIdx + 1][1];
    intervals.splice(minIdx + 1, 1);
  }

  const kept = intervals
    .filter(([a, b]) => b - a >= 0.08)
    .map(([a, b]) => [round3(a), round3(b)]);
  if (!kept.length) kept.push([clipStart, Math.max(clipStart + 0.5, clipEnd)]);

  const offsets = [];
  let cursor = 0;
  for (const [a, b] of kept) {
    offsets.push(cursor);
    cursor += b - a;
  }

  const remapped = active.map((w) => {
    const mid = (w.start + w.end) / 2;
    let bestI = 0;
    let bestD = Infinity;
    for (let i = 0; i < kept.length; i++) {
      const [a, b] = kept[i];
      if (mid >= a && mid <= b) { bestI = i; break; }
      const d = Math.min(Math.abs(mid - a), Math.abs(mid - b));
      if (d < bestD) { bestD = d; bestI = i; }
    }
    const [a, b] = kept[bestI];
    const off = offsets[bestI];
    const rs = off + Math.max(0, w.start - a);
    const re = off + Math.min(b - a, Math.max(rs - off + 0.04, w.end - a));
    return { ...w, start: round3(rs), end: round3(re) };
  });

  return { kept, offsets, remapped, totalDuration: Math.max(0.5, round3(cursor)) };
}

function remappedToSource(keptData, remappedT) {
  const { kept } = keptData;
  let cursor = 0;
  for (const [a, b] of kept) {
    const d = b - a;
    if (remappedT <= cursor + d) {
      return a + Math.max(0, remappedT - cursor);
    }
    cursor += d;
  }
  return kept[kept.length - 1][1];
}

// --- Shared 2D Canvas Compositor (Preview + Export) ---
function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function wrapLines(ctx, text, maxW) {
  const ws = String(text || "").split(/\s+/).filter(Boolean);
  if (!ws.length) return [];
  const lines = [];
  let cur = ws[0];
  for (let i = 1; i < ws.length; i++) {
    const test = `${cur} ${ws[i]}`;
    if (ctx.measureText(test).width <= maxW) {
      cur = test;
    } else {
      lines.push(cur);
      cur = ws[i];
    }
  }
  lines.push(cur);
  return lines;
}

function groupWordsIntoChunks(words, wordsPerLine = 3) {
  const active = words.filter((w) => !w.deleted && w.display_word.trim());
  if (!active.length) return [];
  const maxW = clamp(wordsPerLine || 3, 1, 6);
  const chunks = [];
  let cur = [];
  for (let i = 0; i < active.length; i++) {
    cur.push(active[i]);
    const gap = i + 1 < active.length ? active[i + 1].start - active[i].end : 0;
    if (cur.length >= maxW || gap > 0.6 || /[.!?]$/.test(active[i].display_word.trim())) {
      chunks.push(cur);
      cur = [];
    }
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

function pickKeywordBadge(chunk) {
  for (const w of chunk) {
    const tok = w.display_word.toLowerCase().replace(/[^a-z]/g, "");
    for (const [kws, label] of KEYWORD_BADGES) {
      if (kws.includes(tok)) return label;
    }
  }
  return null;
}

function renderCompositeFrame(ctx, videoEl, outW, outH, clip, sourceTime, remappedTime, keptData) {
  const style = clip.style;
  const vw = videoEl.videoWidth || 1280;
  const vh = videoEl.videoHeight || 720;
  const totalDur = keptData.totalDuration;
  const isVertical = outH > outW;

  ctx.save();
  ctx.fillStyle = "#060812";
  ctx.fillRect(0, 0, outW, outH);

  // Dynamic punch-in zoom on alternating ~2.6s beats
  const zoomScale = style.auto_zoom && Math.floor(remappedTime / 2.6) % 2 === 1 ? 1.09 : 1.0;
  const filterCss = FILTER_CSS[style.color_filter || "none"] || "none";
  ctx.filter = filterCss;

  const cropMode = style.crop_mode || "auto";
  if (cropMode === "fit_blur") {
    // Blurred full-bleed backdrop + centered crisp frame
    ctx.save();
    ctx.filter = `${filterCss === "none" ? "" : filterCss + " "}blur(22px) brightness(0.55)`.trim();
    const bgScale = Math.max(outW / vw, outH / vh);
    const bw = vw * bgScale;
    const bh = vh * bgScale;
    ctx.drawImage(videoEl, (outW - bw) / 2, (outH - bh) / 2, bw, bh);
    ctx.restore();

    ctx.filter = filterCss;
    const fgScale = Math.min(outW / vw, outH / vh) * zoomScale;
    const fw = vw * fgScale;
    const fh = vh * fgScale;
    ctx.drawImage(videoEl, (outW - fw) / 2, (outH - fh) / 2, fw, fh);
  } else if (cropMode === "game_split" && isVertical) {
    // Top 36%: facecam corner; Bottom 64%: gameplay center
    const cam = clip.facecam || { x: 0.72, y: 0.65, w: 0.28, h: 0.35 };
    const topH = Math.round(outH * 0.36);
    const botH = outH - topH;
    ctx.drawImage(videoEl, cam.x * vw, cam.y * vh, cam.w * vw, cam.h * vh, 0, 0, outW, topH);
    const gScale = Math.max(outW / vw, botH / vh) * zoomScale;
    const gw = vw * gScale;
    const gh = vh * gScale;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, topH, outW, botH);
    ctx.clip();
    ctx.drawImage(videoEl, (outW - gw) / 2, topH + (botH - gh) / 2, gw, gh);
    ctx.restore();
    ctx.fillStyle = "rgba(0,0,0,0.65)";
    ctx.fillRect(0, topH - 2, outW, 4);
  } else {
    // Smart Track ("auto") or Center Fill ("fill")
    const cx = cropMode === "auto"
      ? interpolateTrack(clip.track, Math.max(0, sourceTime - clip.start))
      : 0.5;
    const outRatio = outW / outH;
    const vidRatio = vw / vh;
    let sw = vw;
    let sh = vh;
    if (vidRatio > outRatio) {
      sw = vh * outRatio;
    } else {
      sh = vw / outRatio;
    }
    sw /= zoomScale;
    sh /= zoomScale;
    const sx = clamp(cx * vw - sw / 2, 0, Math.max(0, vw - sw));
    const sy = clamp(vh / 2 - sh / 2, 0, Math.max(0, vh - sh));
    ctx.drawImage(videoEl, sx, sy, sw, sh, 0, 0, outW, outH);
  }

  ctx.filter = "none";

  // Subtle bottom readability gradient
  const grad = ctx.createLinearGradient(0, outH * 0.55, 0, outH);
  grad.addColorStop(0, "rgba(0,0,0,0)");
  grad.addColorStop(1, "rgba(0,0,0,0.42)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, outH * 0.55, outW, outH * 0.45);

  const tpl = style.template || "hormozi";
  const primaryRgb = hexToRgb(style.primary_color, [255, 255, 255]);
  let highlightRgb = hexToRgb(style.highlight_color, [255, 230, 0]);
  if (tpl === "mrbeast" && String(style.highlight_color || "").toUpperCase() === "#FFE600") {
    highlightRgb = [0, 240, 255];
  }

  const endStart = style.end_screen_text?.trim() && totalDur > 3.5 ? totalDur - 1.8 : totalDur + 10;
  if (remappedTime >= endStart) {
    drawEndScreen(ctx, style.end_screen_text, outW, outH, highlightRgb);
    ctx.restore();
    return;
  }

  // Hook banner
  const hookEnd = style.hook_title_overlay && clip.hook_text?.trim() ? Math.min(totalDur * 0.4, 3.2) : 0;
  if (remappedTime < hookEnd) {
    drawHookBanner(ctx, clip.hook_text, outW, outH, highlightRgb);
  }

  // Captions
  const chunks = groupWordsIntoChunks(keptData.remapped, style.words_per_line);
  let activeChunk = null;
  let activeIdx = 0;
  for (const ch of chunks) {
    const cStart = ch[0].start;
    const cEnd = ch[ch.length - 1].end;
    if (remappedTime >= cStart - 0.25 && remappedTime <= cEnd + 0.25) {
      activeChunk = ch;
      activeIdx = 0;
      for (let i = 0; i < ch.length; i++) {
        if (remappedTime >= ch[i].start - 0.04) activeIdx = i;
      }
      break;
    }
  }
  if (activeChunk) {
    drawCaptionChunk(ctx, activeChunk, activeIdx, outW, outH, style, primaryRgb, highlightRgb);
  }

  // CTA pill
  if (style.cta_text?.trim()) {
    drawCtaBadge(ctx, style.cta_text, outW, outH, highlightRgb);
  }
  ctx.restore();
}

function drawHookBanner(ctx, hookText, outW, outH, highlightRgb) {
  const clean = stripEmojiLike(hookText).toUpperCase();
  if (!clean) return;
  const px = clamp(Math.round(outW * 0.042), 20, 50);
  ctx.font = `800 ${px}px "${FONT_FAMILY}", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const lines = wrapLines(ctx, clean, outW * 0.78).slice(0, 3);
  const lh = Math.round(px * 1.24);
  const maxW = lines.reduce((m, l) => Math.max(m, ctx.measureText(l).width), 0);
  const padX = Math.round(px * 0.85);
  const padY = Math.round(px * 0.45);
  const bw = Math.min(Math.round(outW * 0.88), Math.round(maxW + padX * 2));
  const bh = lines.length * lh + padY * 2;
  const bx = Math.round((outW - bw) / 2);
  const by = Math.round(outH * (outH > outW ? 0.085 : 0.06));

  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.45)";
  ctx.shadowBlur = 16;
  ctx.fillStyle = rgbaStr(highlightRgb, 1);
  roundRectPath(ctx, bx - 3, by - 3, bw + 6, bh + 6, 22);
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = "rgba(250, 250, 252, 0.96)";
  roundRectPath(ctx, bx, by, bw, bh, 19);
  ctx.fill();

  ctx.fillStyle = rgbaStr(highlightRgb, 1);
  roundRectPath(ctx, bx + 10, by + 12, Math.max(5, Math.round(outW * 0.008)), bh - 24, 4);
  ctx.fill();

  ctx.fillStyle = "#0c0c10";
  lines.forEach((ln, i) => {
    ctx.fillText(ln, outW / 2 + 4, by + padY + lh * i + lh / 2);
  });
}

function drawCtaBadge(ctx, ctaText, outW, outH, highlightRgb) {
  const clean = stripEmojiLike(ctaText).toUpperCase();
  if (!clean) return;
  const px = clamp(Math.round(outW * 0.028), 14, 30);
  ctx.font = `800 ${px}px "${FONT_FAMILY}", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const tw = ctx.measureText(clean).width;
  const padX = Math.round(px * 0.95);
  const padY = Math.round(px * 0.45);
  const bw = tw + padX * 2;
  const bh = px + padY * 2;
  const bx = (outW - bw) / 2;
  const by = outH * (outH > outW ? 0.895 : 0.885);

  ctx.fillStyle = rgbaStr(highlightRgb, 0.95);
  roundRectPath(ctx, bx, by, bw, bh, bh / 2);
  ctx.fill();
  ctx.fillStyle = contrastInk(highlightRgb);
  ctx.fillText(clean, outW / 2, by + bh / 2 + 1);
}

function drawEndScreen(ctx, endText, outW, outH, highlightRgb) {
  const clean = stripEmojiLike(endText).toUpperCase();
  ctx.fillStyle = "rgba(9, 9, 11, 0.82)";
  ctx.fillRect(0, 0, outW, outH);
  if (!clean) return;
  const px = clamp(Math.round(outW * 0.056), 24, 68);
  ctx.font = `800 ${px}px "${FONT_FAMILY}", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const lines = wrapLines(ctx, clean, outW * 0.82).slice(0, 3);
  const lh = px * 1.28;
  const startY = (outH - lines.length * lh) / 2 + lh / 2;
  ctx.lineWidth = Math.max(4, px * 0.14);
  ctx.strokeStyle = "rgba(0,0,0,0.9)";
  ctx.lineJoin = "round";
  ctx.fillStyle = rgbaStr(highlightRgb, 1);
  lines.forEach((ln, i) => {
    const y = startY + i * lh;
    ctx.strokeText(ln, outW / 2, y);
    ctx.fillText(ln, outW / 2, y);
  });
}

function drawCaptionChunk(ctx, chunk, activeIdx, outW, outH, style, primaryRgb, highlightRgb) {
  const tpl = style.template || "hormozi";
  const isVertical = outH > outW;
  const scaleFactor = outW / 1080;
  let basePx = (isVertical ? 72 : 54) * scaleFactor * (Number(style.font_scale) || 1);
  if (tpl === "hormozi") basePx *= 1.08;
  else if (tpl === "minimal") basePx *= 0.78;
  else if (tpl === "letterbox" || tpl === "box") basePx *= 0.86;
  basePx = Math.max(16, basePx);

  const upper = ["hormozi", "mrbeast", "neon", "box"].includes(tpl);
  const tokens = chunk.map((w) => {
    const s = stripEmojiLike(w.display_word);
    return (upper ? s.toUpperCase() : s) || "...";
  });

  const spaceW = Math.max(6, basePx * 0.30);
  const maxRowW = outW * 0.88;
  const strokePx = (tpl === "hormozi" || tpl === "mrbeast" ? 12 : tpl === "karaoke" || tpl === "neon" ? 8 : 4) * scaleFactor;

  const rows = [];
  let curRow = [];
  let curW = 0;
  tokens.forEach((tok, i) => {
    const px = i === activeIdx && (tpl === "hormozi" || tpl === "mrbeast") ? basePx * 1.12 : basePx;
    ctx.font = `800 ${px}px "${FONT_FAMILY}", sans-serif`;
    const tw = ctx.measureText(tok).width;
    const addW = curRow.length ? spaceW + tw : tw;
    if (curRow.length && curW + addW > maxRowW) {
      rows.push(curRow);
      curRow = [{ i, tok, tw, px }];
      curW = tw;
    } else {
      curRow.push({ i, tok, tw, px });
      curW += addW;
    }
  });
  if (curRow.length) rows.push(curRow);

  const lineH = basePx * 1.28;
  const totalH = rows.length * lineH;
  let anchorY = style.caption_position === "top"
    ? outH * (isVertical ? 0.22 : 0.14)
    : style.caption_position === "center"
      ? (outH - totalH) / 2
      : outH * (isVertical ? 0.71 : 0.76) - totalH / 2;
  anchorY = clamp(anchorY, outH * 0.08, outH - totalH - outH * 0.09);

  // Keyword badge
  if (style.ai_emojis) {
    const badge = pickKeywordBadge(chunk);
    if (badge) {
      const bp = Math.max(11, Math.round(22 * scaleFactor));
      ctx.font = `800 ${bp}px "${FONT_FAMILY}", sans-serif`;
      const btw = ctx.measureText(badge).width;
      const bw = btw + bp * 1.5;
      const bh = bp * 1.75;
      const bx = (outW - bw) / 2;
      const by = Math.max(14, anchorY - bh - 12 * scaleFactor);
      ctx.fillStyle = rgbaStr(highlightRgb, 0.94);
      roundRectPath(ctx, bx, by, bw, bh, bh / 2);
      ctx.fill();
      ctx.fillStyle = contrastInk(highlightRgb);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(badge, outW / 2, by + bh / 2 + 1);
    }
  }

  // Letterbox bar
  if (tpl === "letterbox") {
    const maxRw = rows.reduce((m, r) => {
      const rw = r.reduce((s, it) => s + it.tw, 0) + spaceW * Math.max(0, r.length - 1);
      return Math.max(m, rw);
    }, 0);
    const padX = Math.round(32 * scaleFactor);
    const padY = Math.round(16 * scaleFactor);
    const bw = Math.min(outW - 24, maxRw + padX * 2);
    ctx.fillStyle = "rgba(10, 10, 14, 0.85)";
    roundRectPath(ctx, (outW - bw) / 2, anchorY - padY, bw, totalH + padY * 2, 18 * scaleFactor);
    ctx.fill();
  }

  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";

  rows.forEach((row, ri) => {
    const rowW = row.reduce((s, it) => s + it.tw, 0) + spaceW * Math.max(0, row.length - 1);
    let x = (outW - rowW) / 2;
    const cy = anchorY + ri * lineH + lineH / 2;

    row.forEach(({ i, tok, tw, px }) => {
      const isAct = i === activeIdx;
      const isSpoken = i <= activeIdx;
      ctx.font = `800 ${px}px "${FONT_FAMILY}", sans-serif`;

      if (tpl === "box" && isAct) {
        const pxPad = Math.round(14 * scaleFactor);
        const pyPad = Math.round(8 * scaleFactor);
        ctx.fillStyle = rgbaStr(highlightRgb, 1);
        roundRectPath(ctx, x - pxPad, cy - px / 2 - pyPad, tw + pxPad * 2, px + pyPad * 2, 14 * scaleFactor);
        ctx.fill();
        ctx.fillStyle = contrastInk(highlightRgb);
        ctx.fillText(tok, x, cy + 1);
      } else {
        const fillRgb = tpl === "karaoke"
          ? (isSpoken ? highlightRgb : primaryRgb)
          : isAct ? highlightRgb : primaryRgb;

        ctx.save();
        if (tpl === "neon" && isAct) {
          ctx.shadowColor = rgbaStr(highlightRgb, 0.9);
          ctx.shadowBlur = 22 * scaleFactor;
        } else {
          ctx.shadowColor = "rgba(0,0,0,0.68)";
          ctx.shadowOffsetX = 0;
          ctx.shadowOffsetY = Math.max(2, 4 * scaleFactor);
          ctx.shadowBlur = 6 * scaleFactor;
        }
        ctx.lineWidth = Math.max(2, strokePx);
        ctx.strokeStyle = "#000";
        ctx.strokeText(tok, x, cy);
        ctx.fillStyle = rgbaStr(fillRgb, 1);
        ctx.fillText(tok, x, cy);
        ctx.restore();
      }
      x += tw + spaceW;
    });
  });
}

// --- SRT / VTT Exporters ---
function formatSubTime(sec, sep = ",") {
  const s = Math.max(0, sec);
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = Math.floor(s % 60);
  const ms = Math.round((s % 1) * 1000);
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}${sep}${String(ms % 1000).padStart(3, "0")}`;
}

function buildSrtText(clip) {
  const keptData = computeKeptIntervals(clip.start, clip.end, clip.words, clip.style.auto_cut);
  const chunks = groupWordsIntoChunks(keptData.remapped, clip.style.words_per_line);
  return chunks.map((ch, i) => {
    const line = ch.map((w) => w.display_word).join(" ");
    return `${i + 1}\n${formatSubTime(ch[0].start, ",")} --> ${formatSubTime(ch[ch.length - 1].end, ",")}\n${line}\n`;
  }).join("\n");
}

function buildVttText(clip) {
  const keptData = computeKeptIntervals(clip.start, clip.end, clip.words, clip.style.auto_cut);
  const chunks = groupWordsIntoChunks(keptData.remapped, clip.style.words_per_line);
  const body = chunks.map((ch) => {
    const line = ch.map((w) => w.display_word).join(" ");
    return `${formatSubTime(ch[0].start, ".")} --> ${formatSubTime(ch[ch.length - 1].end, ".")}\n${line}\n`;
  }).join("\n");
  return `WEBVTT\n\n${body}`;
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function slugName(title) {
  return String(title || "clip").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "clip";
}

function sliceAudioForKept(audioBuffer, kept) {
  if (!audioBuffer) return null;
  const sr = audioBuffer.sampleRate;
  const numCh = Math.min(2, Math.max(1, audioBuffer.numberOfChannels));
  const totalLen = kept.reduce((acc, [a, b]) => acc + Math.max(0, Math.round((b - a) * sr)), 0);
  if (totalLen <= 0) return null;

  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const tmpCtx = new AudioCtx();
  const out = tmpCtx.createBuffer(numCh, totalLen, sr);
  const fadeSamples = Math.min(Math.floor(sr * 0.015), 720);

  let writePos = 0;
  for (const [a, b] of kept) {
    const s0 = clamp(Math.floor(a * sr), 0, audioBuffer.length);
    const s1 = clamp(Math.floor(b * sr), s0, audioBuffer.length);
    const len = s1 - s0;
    for (let c = 0; c < numCh; c++) {
      const src = audioBuffer.getChannelData(c);
      const dst = out.getChannelData(c);
      for (let i = 0; i < len && writePos + i < totalLen; i++) {
        let gain = 1;
        if (i < fadeSamples) gain = i / fadeSamples;
        else if (i > len - fadeSamples) gain = Math.max(0, (len - i) / fadeSamples);
        dst[writePos + i] = src[s0 + i] * gain;
      }
    }
    writePos += len;
  }
  tmpCtx.close().catch(() => {});
  return out;
}

async function exportClipToMp4(project, clip, maxShortSide = 1080, onProgress = null) {
  const [outW, outH] = aspectDimensions(clip.style.aspect_ratio, maxShortSide);
  const fps = 24;
  const keptData = computeKeptIntervals(clip.start, clip.end, clip.words, clip.style.auto_cut);
  const totalFrames = Math.max(1, Math.ceil(keptData.totalDuration * fps));

  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");

  const expVideo = createVideoElement(project.objectUrl);
  await waitForMetadata(expVideo);

  const vCfg = await negotiateVideoEncoder(outW, outH, fps, outW >= 1080 || outH >= 1080 ? 5_000_000 : 2_800_000);
  if (vCfg) {
    onProgress?.(5, `Preparing ${outW}×${outH} MP4 encoder (${vCfg.muxerCodec.toUpperCase()})…`);
    const { Muxer, ArrayBufferTarget } = await loadMuxerModule();
    const slicedAudio = sliceAudioForKept(project.audioBuffer, keptData.kept);
    const aCfg = slicedAudio ? await negotiateAudioEncoder(slicedAudio.sampleRate, slicedAudio.numberOfChannels) : null;

    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
      target,
      video: { codec: vCfg.muxerCodec, width: outW, height: outH },
      ...(aCfg ? { audio: { codec: aCfg.muxerCodec, numberOfChannels: aCfg.config.numberOfChannels, sampleRate: aCfg.config.sampleRate } } : {}),
      fastStart: "in-memory",
    });

    const vEnc = new VideoEncoder({
      output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
      error: (err) => console.error("VideoEncoder error", err),
    });
    vEnc.configure(vCfg.config);

    if (aCfg && slicedAudio) {
      onProgress?.(10, `Encoding audio (${aCfg.muxerCodec.toUpperCase()})…`);
      const aEnc = new AudioEncoder({
        output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
        error: (err) => console.error("AudioEncoder error", err),
      });
      aEnc.configure(aCfg.config);
      await encodeAudioBuffer(aEnc, slicedAudio, aCfg.config.sampleRate);
      await aEnc.flush();
      aEnc.close();
    }

    for (let i = 0; i < totalFrames; i++) {
      const remappedT = i / fps;
      const srcT = remappedToSource(keptData, remappedT);
      await safeSeek(expVideo, srcT);
      renderCompositeFrame(ctx, expVideo, outW, outH, clip, srcT, remappedT, keptData);

      const frame = new VideoFrame(canvas, {
        timestamp: Math.round(remappedT * 1_000_000),
        duration: Math.round(1_000_000 / fps),
      });
      vEnc.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      frame.close();

      if (i % 4 === 0 || i === totalFrames - 1) {
        onProgress?.(15 + ((i + 1) / totalFrames) * 80, `Rendering frame ${i + 1}/${totalFrames}…`);
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    await vEnc.flush();
    vEnc.close();
    muxer.finalize();
    expVideo.src = "";
    const blob = new Blob([target.buffer], { type: "video/mp4" });
    onProgress?.(100, "Export complete");
    return { blob, ext: "mp4" };
  }

  // MediaRecorder fallback if WebCodecs VideoEncoder is unavailable
  onProgress?.(10, "WebCodecs unavailable — recording via MediaRecorder…");
  const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
    ? "video/webm;codecs=vp9"
    : "video/webm";
  const rec = new MediaRecorder(canvas.captureStream(fps), { mimeType });
  const chunks = [];
  rec.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };
  const stopDone = new Promise((res) => { rec.onstop = res; });
  rec.start();
  for (let i = 0; i < totalFrames; i++) {
    const remappedT = i / fps;
    const srcT = remappedToSource(keptData, remappedT);
    await safeSeek(expVideo, srcT);
    renderCompositeFrame(ctx, expVideo, outW, outH, clip, srcT, remappedT, keptData);
    onProgress?.(15 + ((i + 1) / totalFrames) * 80, `Recording frame ${i + 1}/${totalFrames}…`);
    await new Promise((r) => setTimeout(r, 1000 / fps));
  }
  rec.stop();
  await stopDone;
  expVideo.src = "";
  return { blob: new Blob(chunks, { type: mimeType }), ext: "webm" };
}

// --- Read UI Style Config ---
function currentStyleConfig() {
  return {
    template: state.template,
    aspect_ratio: $("#cfg-aspect").value || "9:16",
    crop_mode: $("#opt-crop-mode").value || "auto",
    color_filter: $("#opt-filter").value || "none",
    primary_color: "#FFFFFF",
    highlight_color: $("#opt-highlight-color").value || "#FFE600",
    caption_position: "bottom",
    words_per_line: 3,
    font_scale: 1.0,
    auto_cut: $("#opt-autocut").checked,
    auto_zoom: $("#opt-autozoom").checked,
    ai_emojis: $("#opt-emojis").checked,
    hook_title_overlay: $("#opt-hook").checked,
    cta_text: $("#opt-cta").value.trim(),
    end_screen_text: "",
  };
}

// --- Main Pipeline ---
async function runPipeline(sourceBlob, title, sampleBundle = null) {
  if (state.busy) {
    toast("Another job is currently running.", true);
    return;
  }
  state.busy = true;
  $("#btn-generate-file").disabled = true;
  $("#btn-try-demo").disabled = true;
  stopCardPlayback();

  const objectUrl = URL.createObjectURL(sourceBlob);
  try {
    setPipelineProgress("ingest", 6, title, "Loading video metadata & audio track…");
    const probeVideo = createVideoElement(objectUrl);
    await waitForMetadata(probeVideo);
    const duration = sampleBundle?.totalDur || probeVideo.duration || 10;

    let audioBuffer;
    let pcm16k;
    let words;
    let silentNote = "";

    if (sampleBundle) {
      audioBuffer = sampleBundle.audioBuffer;
      pcm16k = sampleBundle.pcm16k;
      words = sampleBundle.words;
      setPipelineProgress("whisper", 48, title, "Using built-in word timestamps for instant sample preview…");
      await new Promise((r) => setTimeout(r, 120));
    } else {
      const decoded = await decodeAudioTrack(sourceBlob, duration);
      audioBuffer = decoded.audioBuffer;
      pcm16k = decoded.pcm16k;
      if (decoded.silent) {
        silentNote = " (no audio track detected — starter captions added)";
        words = makeStarterWords(duration);
        setPipelineProgress("whisper", 52, title, "No audio track detected — skipping Whisper & adding starter captions.");
        toast("No audio track found. Starter captions added so you can still edit & export.");
      } else {
        const modelSize = $("#cfg-whisper").value;
        const lang = $("#cfg-spoken-lang").value;
        const translateEn = $("#cfg-translate-en").value === "en";
        words = await transcribeWithWhisper(pcm16k, modelSize, lang, translateEn, (p, m) => {
          setPipelineProgress("whisper", p, title, m);
        });
      }
    }

    setPipelineProgress("score", 64, title, "Scoring hooks, audio energy, pacing & payoff…");
    const maxClips = clamp(parseInt($("#max-clips").value || "3", 10), 1, 8);
    const clips = curateClips(
      words,
      duration,
      pcm16k,
      state.preferredLength,
      maxClips,
      sampleBundle ? sampleBundle.windows : null,
    );

    setPipelineProgress("frame", 78, title, `Smart tracking ${clips.length} clip(s) (${state.videoMode} mode)…`);
    if (!sampleBundle) {
      for (let i = 0; i < clips.length; i++) {
        setPipelineProgress("frame", 78 + (i / Math.max(1, clips.length)) * 16, title, `Tracking subject in clip ${i + 1}/${clips.length}…`);
        const tracked = await trackClipSubject(probeVideo, clips[i], state.videoMode);
        clips[i].track = tracked.track;
        clips[i].facecam = tracked.facecam;
      }
    } else {
      await new Promise((r) => setTimeout(r, 120));
    }

    setPipelineProgress("export", 96, title, "Preparing live canvas previews & export pipeline…");
    const project = {
      id: shortId(8),
      title: `${title}${silentNote}`,
      objectUrl,
      duration,
      audioBuffer,
      videoMode: state.videoMode,
      createdAt: Date.now(),
      clips,
    };
    state.projects.unshift(project);
    state.activeProjectId = project.id;

    renderProjectsRail();
    await renderClipsGrid(project);
    setPipelineProgress("done", 100, title, `Ready — ${clips.length} clip(s) generated locally in your browser.`);
    toast(`${clips.length} clip(s) ready!`);
    probeVideo.src = "";
  } catch (err) {
    console.error(err);
    URL.revokeObjectURL(objectUrl);
    setPipelineProgress("ingest", 0, title, `Error: ${err.message || err}`);
    toast(err.message || "Processing failed.", true);
  } finally {
    state.busy = false;
    $("#btn-generate-file").disabled = !state.selectedFile;
    $("#btn-try-demo").disabled = false;
  }
}

// --- Rendering Projects & Live Clip Cards ---
function getActiveProject() {
  return state.projects.find((p) => p.id === state.activeProjectId) || null;
}

function renderProjectsRail() {
  const list = $("#jobs-list");
  $("#projects-count").textContent = String(state.projects.length);
  if (!state.projects.length) {
    list.innerHTML = `<p class="empty-note">Drop a video or click Run sample clip to start.</p>`;
    return;
  }
  list.innerHTML = "";
  state.projects.forEach((p) => {
    const row = document.createElement("div");
    row.className = `job-item ${p.id === state.activeProjectId ? "active" : ""}`;
    row.innerHTML = `
      <div class="job-item-meta">
        <strong>${escapeHtml(p.title)}</strong>
        <span class="mono">${p.clips.length} clips · ${formatDuration(p.duration)}</span>
      </div>
      <button class="icon-btn" type="button" title="Remove project">×</button>
    `;
    row.querySelector(".job-item-meta").addEventListener("click", async () => {
      stopCardPlayback();
      state.activeProjectId = p.id;
      renderProjectsRail();
      await renderClipsGrid(p);
    });
    row.querySelector("button").addEventListener("click", (e) => {
      e.stopPropagation();
      stopCardPlayback();
      URL.revokeObjectURL(p.objectUrl);
      state.projects = state.projects.filter((x) => x.id !== p.id);
      if (state.activeProjectId === p.id) {
        state.activeProjectId = state.projects[0]?.id || null;
      }
      renderProjectsRail();
      renderClipsGrid(getActiveProject());
    });
    list.appendChild(row);
  });
}

function stopCardPlayback() {
  if (!state.cardPlayback) return;
  const pb = state.cardPlayback;
  cancelAnimationFrame(pb.rafId);
  try { pb.video.pause(); } catch {}
  pb.video.src = "";
  pb.mediaEl?.classList.remove("playing");
  state.cardPlayback = null;
}

async function paintClipThumbnail(canvas, project, clip) {
  const [tw, th] = aspectDimensions(clip.style.aspect_ratio, 720);
  const scale = 0.5;
  canvas.width = (Math.round(tw * scale)) & ~1;
  canvas.height = (Math.round(th * scale)) & ~1;
  const ctx = canvas.getContext("2d");
  const v = createVideoElement(project.objectUrl);
  try {
    await waitForMetadata(v);
    const keptData = computeKeptIntervals(clip.start, clip.end, clip.words, clip.style.auto_cut);
    const previewRel = Math.min(keptData.totalDuration * 0.22, 1.1);
    const srcT = remappedToSource(keptData, previewRel);
    await safeSeek(v, srcT);
    renderCompositeFrame(ctx, v, canvas.width, canvas.height, clip, srcT, previewRel, keptData);
  } finally {
    v.src = "";
  }
}

function toggleCardPlay(mediaEl, canvas, project, clip) {
  if (state.cardPlayback && state.cardPlayback.clipId === clip.clip_id) {
    stopCardPlayback();
    return;
  }
  stopCardPlayback();

  const ctx = canvas.getContext("2d");
  const keptData = computeKeptIntervals(clip.start, clip.end, clip.words, clip.style.auto_cut);
  const video = document.createElement("video");
  video.src = project.objectUrl;
  video.muted = false;
  video.playsInline = true;
  video.crossOrigin = "anonymous";
  video.currentTime = keptData.kept[0][0];

  mediaEl.classList.add("playing");
  let segIdx = 0;
  let rafId = 0;

  const renderLoop = () => {
    if (!state.cardPlayback || state.cardPlayback.clipId !== clip.clip_id) return;
    const t = video.currentTime;
    const [segA, segB] = keptData.kept[segIdx] || keptData.kept[0];
    if (t >= segB - 0.03) {
      segIdx++;
      if (segIdx >= keptData.kept.length) {
        stopCardPlayback();
        return;
      }
      video.currentTime = keptData.kept[segIdx][0];
    }
    const baseOff = keptData.offsets?.[segIdx] || 0;
    const remappedT = baseOff + Math.max(0, video.currentTime - (keptData.kept[segIdx]?.[0] || segA));
    if (video.readyState >= 2) {
      renderCompositeFrame(ctx, video, canvas.width, canvas.height, clip, video.currentTime, remappedT, keptData);
    }
    rafId = requestAnimationFrame(renderLoop);
    if (state.cardPlayback) state.cardPlayback.rafId = rafId;
  };

  state.cardPlayback = { clipId: clip.clip_id, rafId: 0, video, canvas, ctx, mediaEl };
  video.play().then(() => {
    rafId = requestAnimationFrame(renderLoop);
    if (state.cardPlayback) state.cardPlayback.rafId = rafId;
  }).catch(() => {
    stopCardPlayback();
  });
}

async function renderClipsGrid(project) {
  const grid = $("#clips-grid");
  if (!project) {
    $("#active-project-title").textContent = "Clips";
    $("#active-project-meta").textContent = "Select or generate a project";
    grid.innerHTML = `<div class="empty-stage"><p class="muted">Generated clips appear here with live animated captions, viral score breakdowns, and 1-click MP4 / SRT / VTT export.</p></div>`;
    return;
  }

  $("#active-project-title").textContent = project.title;
  $("#active-project-meta").textContent = `${project.clips.length} curated clips · ${project.videoMode}`;
  grid.innerHTML = "";

  for (const clip of project.clips) {
    const keptData = computeKeptIntervals(clip.start, clip.end, clip.words, clip.style.auto_cut);
    const card = document.createElement("article");
    card.className = "clip-card";
    card.innerHTML = `
      <div class="clip-media">
        <canvas width="360" height="640"></canvas>
        <div class="clip-badge-row">
          <span class="score-pill mono">🔥 ${clip.viral_score}</span>
          <span class="dur-pill mono">${formatDuration(keptData.totalDuration)}</span>
        </div>
        <div class="play-overlay"><span class="play-circle">▶</span></div>
      </div>
      <h3 class="clip-title">${escapeHtml(clip.title)}</h3>
      <div class="clip-tags mono">${escapeHtml(clip.hashtags.join(" "))}</div>
      <div class="clip-metrics">
        <span>HOOK ${clip.score_breakdown.hook}</span>
        <span>ENERGY ${clip.score_breakdown.energy}</span>
        <span>PACE ${clip.score_breakdown.pace}</span>
        <span>PAYOFF ${clip.score_breakdown.payoff}</span>
      </div>
      <div class="clip-actions">
        <button class="btn-primary btn-edit" type="button">Edit</button>
        <button class="btn-secondary btn-mp4" type="button">MP4</button>
        <button class="btn-secondary btn-srt" type="button">SRT</button>
        <button class="btn-secondary btn-vtt" type="button">VTT</button>
      </div>
    `;
    const mediaEl = card.querySelector(".clip-media");
    const canvas = card.querySelector("canvas");
    canvas.addEventListener("click", () => toggleCardPlay(mediaEl, canvas, project, clip));
    card.querySelector(".btn-edit").addEventListener("click", () => openEditor(project, clip));
    card.querySelector(".btn-srt").addEventListener("click", () => {
      triggerDownload(new Blob([buildSrtText(clip)], { type: "text/plain" }), `${slugName(clip.title)}.srt`);
      toast("SRT downloaded");
    });
    card.querySelector(".btn-vtt").addEventListener("click", () => {
      triggerDownload(new Blob([buildVttText(clip)], { type: "text/vtt" }), `${slugName(clip.title)}.vtt`);
      toast("VTT downloaded");
    });
    card.querySelector(".btn-mp4").addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      const orig = btn.textContent;
      btn.disabled = true;
      btn.textContent = "…";
      stopCardPlayback();
      try {
        const res = await exportClipToMp4(project, clip, 1080, (pct, msg) => {
          btn.textContent = `${Math.round(pct)}%`;
          setPipelineProgress("export", pct, clip.title, msg);
        });
        triggerDownload(res.blob, `${slugName(clip.title)}.${res.ext}`);
        toast(`Exported .${res.ext.toUpperCase()}!`);
      } catch (err) {
        toast(err.message || "Export failed.", true);
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });

    grid.appendChild(card);
    paintClipThumbnail(canvas, project, clip).catch(() => {});
  }
}

// --- 3-Pane No-Timeline Cinema Editor ---
function openEditor(project, clip) {
  stopCardPlayback();
  const draft = {
    ...clip,
    style: { ...clip.style },
    words: clip.words.map((w) => ({ ...w })),
  };
  state.editing = { project, clipId: clip.clip_id, draft };

  $("#ed-clip-title").textContent = draft.title;
  $("#ed-start").value = draft.start.toFixed(1);
  $("#ed-end").value = draft.end.toFixed(1);
  $("#ed-hook").value = draft.hook_text || "";
  $("#ed-template").value = draft.style.template;
  $("#ed-primary").value = draft.style.primary_color || "#FFFFFF";
  $("#ed-highlight").value = draft.style.highlight_color || "#FFE600";
  $("#ed-position").value = draft.style.caption_position || "bottom";
  $("#ed-wpl").value = String(draft.style.words_per_line || 3);
  $("#ed-wpl-val").textContent = String(draft.style.words_per_line || 3);
  $("#ed-scale").value = String(draft.style.font_scale || 1.0);
  $("#ed-scale-val").textContent = Number(draft.style.font_scale || 1.0).toFixed(2).replace(/0$/, "");
  $("#ed-emojis").checked = Boolean(draft.style.ai_emojis);
  $("#ed-show-hook").checked = Boolean(draft.style.hook_title_overlay);
  $("#ed-aspect").value = draft.style.aspect_ratio || "9:16";
  $("#ed-crop").value = draft.style.crop_mode || "auto";
  $("#ed-filter").value = draft.style.color_filter || "none";
  $("#ed-autocut").checked = Boolean(draft.style.auto_cut);
  $("#ed-autozoom").checked = Boolean(draft.style.auto_zoom);
  $("#ed-cta").value = draft.style.cta_text || "";
  $("#ed-end-screen").value = draft.style.end_screen_text || "";
  $("#ed-export-progress").classList.add("hidden");
  $("#ed-status").textContent = "";

  const v = document.createElement("video");
  v.src = project.objectUrl;
  v.muted = false;
  v.playsInline = true;
  v.crossOrigin = "anonymous";
  state.editorPlayback = { playing: false, rafId: 0, video: v, remappedTime: 0, segIdx: 0 };
  $("#btn-ed-play").textContent = "▶ Play";

  waitForMetadata(v).then(() => {
    seekEditorToRemapped(0);
  }).catch(() => {});

  renderEditorWords();
  $("#editor-modal").classList.remove("hidden");
}

function commitEditorChanges() {
  if (!state.editing) return;
  const { project, clipId, draft } = state.editing;
  const idx = project.clips.findIndex((c) => c.clip_id === clipId);
  if (idx >= 0) {
    project.clips[idx] = {
      ...draft,
      style: { ...draft.style },
      words: draft.words.map((w) => ({ ...w })),
    };
  }
}

function closeEditor() {
  stopEditorPlayback();
  if (state.editorPlayback.video) {
    state.editorPlayback.video.src = "";
    state.editorPlayback.video = null;
  }
  commitEditorChanges();
  $("#editor-modal").classList.add("hidden");
  state.editing = null;
  renderClipsGrid(getActiveProject());
}

function stopEditorPlayback() {
  state.editorPlayback.playing = false;
  cancelAnimationFrame(state.editorPlayback.rafId);
  try { state.editorPlayback.video?.pause(); } catch {}
  $("#btn-ed-play").textContent = "▶ Play";
}

function getEditorKept() {
  const d = state.editing?.draft;
  if (!d) return null;
  return computeKeptIntervals(d.start, d.end, d.words, d.style.auto_cut);
}

function drawEditorFrame(remappedT) {
  if (!state.editing || !state.editorPlayback.video) return;
  const d = state.editing.draft;
  const keptData = getEditorKept();
  const [tw, th] = aspectDimensions(d.style.aspect_ratio, 720);
  const canvas = $("#ed-canvas");
  if (canvas.width !== tw / 2 || canvas.height !== th / 2) {
    canvas.width = (tw / 2) & ~1;
    canvas.height = (th / 2) & ~1;
  }
  const srcT = remappedToSource(keptData, remappedT);
  const ctx = canvas.getContext("2d");
  renderCompositeFrame(ctx, state.editorPlayback.video, canvas.width, canvas.height, d, srcT, remappedT, keptData);

  $("#ed-time").textContent = `${remappedT.toFixed(1)}s / ${keptData.totalDuration.toFixed(1)}s`;
  $("#ed-scrub").value = String(Math.round((remappedT / Math.max(0.1, keptData.totalDuration)) * 1000));
  highlightCurrentEditorWord(remappedT, keptData);
}

function highlightCurrentEditorWord(remappedT, keptData) {
  const activeWord = keptData.remapped.find((w) => remappedT >= w.start - 0.04 && remappedT <= w.end + 0.06);
  const activeId = activeWord?.id || "";
  $$("#ed-words-grid .word-chip").forEach((el) => {
    el.classList.toggle("current", el.dataset.wid === activeId);
  });
}

async function seekEditorToRemapped(remappedT) {
  if (!state.editing || !state.editorPlayback.video) return;
  const keptData = getEditorKept();
  const clamped = clamp(remappedT, 0, keptData.totalDuration);
  state.editorPlayback.remappedTime = clamped;
  const srcT = remappedToSource(keptData, clamped);
  let cursor = 0;
  let segIdx = 0;
  for (let i = 0; i < keptData.kept.length; i++) {
    const len = keptData.kept[i][1] - keptData.kept[i][0];
    if (clamped <= cursor + len) { segIdx = i; break; }
    cursor += len;
    segIdx = i;
  }
  state.editorPlayback.segIdx = segIdx;
  await safeSeek(state.editorPlayback.video, srcT);
  drawEditorFrame(clamped);
}

function toggleEditorPlay() {
  if (!state.editing || !state.editorPlayback.video) return;
  if (state.editorPlayback.playing) {
    stopEditorPlayback();
    return;
  }
  const v = state.editorPlayback.video;
  const keptData = getEditorKept();
  if (state.editorPlayback.remappedTime >= keptData.totalDuration - 0.08) {
    state.editorPlayback.remappedTime = 0;
    state.editorPlayback.segIdx = 0;
  }
  v.currentTime = remappedToSource(keptData, state.editorPlayback.remappedTime);
  state.editorPlayback.playing = true;
  $("#btn-ed-play").textContent = "⏸ Pause";

  const tick = () => {
    if (!state.editorPlayback.playing || !state.editing) return;
    const kd = getEditorKept();
    let si = state.editorPlayback.segIdx;
    const seg = kd.kept[si] || kd.kept[0];
    if (v.currentTime >= seg[1] - 0.03) {
      si++;
      if (si >= kd.kept.length) {
        stopEditorPlayback();
        seekEditorToRemapped(0);
        return;
      }
      state.editorPlayback.segIdx = si;
      v.currentTime = kd.kept[si][0];
    }
    const baseOff = kd.offsets?.[si] || 0;
    const rt = baseOff + Math.max(0, v.currentTime - (kd.kept[si]?.[0] || seg[0]));
    state.editorPlayback.remappedTime = rt;
    drawEditorFrame(rt);
    state.editorPlayback.rafId = requestAnimationFrame(tick);
  };
  v.play().then(() => {
    state.editorPlayback.rafId = requestAnimationFrame(tick);
  }).catch(() => stopEditorPlayback());
}

function renderEditorWords() {
  if (!state.editing) return;
  const d = state.editing.draft;
  const grid = $("#ed-words-grid");
  const keptData = getEditorKept();
  const remappedMap = new Map(keptData.remapped.map((w) => [w.id, w]));

  const visible = d.words.filter((w) => w.end > d.start && w.start < d.end);
  grid.innerHTML = "";
  visible.forEach((w) => {
    const chip = document.createElement("span");
    chip.className = `word-chip ${w.deleted ? "deleted" : ""}`;
    chip.dataset.wid = w.id;
    chip.innerHTML = `<span class="w-text" title="Click to seek · Double-click to edit">${escapeHtml(w.display_word)}</span><button class="w-del" type="button" aria-label="${w.deleted ? "Restore word" : "Cut word"}">${w.deleted ? "↺" : "×"}</button>`;

    chip.querySelector(".w-text").addEventListener("click", () => {
      const rw = remappedMap.get(w.id);
      if (rw) seekEditorToRemapped(rw.start);
    });
    chip.querySelector(".w-text").addEventListener("dblclick", () => {
      const next = prompt("Edit caption word:", w.display_word);
      if (next !== null && next.trim()) {
        w.display_word = next.trim();
        renderEditorWords();
        drawEditorFrame(state.editorPlayback.remappedTime);
        commitEditorChanges();
      }
    });
    chip.querySelector(".w-del").addEventListener("click", () => {
      w.deleted = !w.deleted;
      renderEditorWords();
      const kd = getEditorKept();
      drawEditorFrame(Math.min(state.editorPlayback.remappedTime, kd.totalDuration));
      commitEditorChanges();
    });
    grid.appendChild(chip);
  });
  $("#ed-status").textContent = `Kept duration: ${keptData.totalDuration.toFixed(1)}s · ${visible.filter((w) => !w.deleted).length} active words`;
}

// --- Wire Up UI Events ---
function bindEvents() {
  // Mode cards
  $$("#video-mode-cards .mode-card").forEach((card) => {
    card.addEventListener("click", () => {
      $$("#video-mode-cards .mode-card").forEach((c) => c.classList.remove("active"));
      card.classList.add("active");
      state.videoMode = card.dataset.mode;
      if (state.videoMode === "game") {
        $("#opt-crop-mode").value = "game_split";
      } else if ($("#opt-crop-mode").value === "game_split") {
        $("#opt-crop-mode").value = "auto";
      }
    });
  });

  // Template cards
  $$("#template-cards .phone-card").forEach((card) => {
    card.addEventListener("click", () => {
      $$("#template-cards .phone-card").forEach((c) => c.classList.remove("active"));
      card.classList.add("active");
      state.template = card.dataset.tpl;
    });
  });

  // Length segmented control
  $$("#length-group .seg").forEach((seg) => {
    seg.addEventListener("click", () => {
      $$("#length-group .seg").forEach((s) => s.classList.remove("active"));
      seg.classList.add("active");
      state.preferredLength = seg.dataset.length;
    });
  });

  // Toggle parameters bar
  $("#btn-toggle-params").addEventListener("click", (e) => {
    const hidden = $("#params-bar").classList.toggle("hidden");
    e.currentTarget.setAttribute("aria-expanded", String(!hidden));
  });

  // File dropzone
  const setSelectedFile = (file, name = null) => {
    if (!file) return;
    state.selectedFile = file;
    state.selectedFileName = name || file.name || "uploaded-video.mp4";
    const pill = $("#selected-file-pill");
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    pill.textContent = `${state.selectedFileName} · ${mb} MB`;
    pill.classList.remove("hidden");
    $("#dz-label").textContent = "Video selected — ready to clip";
    $("#dz-sub").textContent = "Click to swap video file or press Generate Clips";
    $("#btn-generate-file").disabled = state.busy;
    $("#url-notice").classList.add("hidden");
  };

  $("#file-input").addEventListener("change", (e) => {
    const f = e.target.files?.[0];
    if (f) setSelectedFile(f);
  });

  const dz = $("#dropzone");
  dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("dragover"); });
  dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
  dz.addEventListener("drop", (e) => {
    e.preventDefault();
    dz.classList.remove("dragover");
    const f = e.dataTransfer?.files?.[0];
    if (f && f.type.startsWith("video/")) setSelectedFile(f);
    else toast("Please drop a valid video file (MP4, MOV, WebM).", true);
  });

  $("#btn-generate-file").addEventListener("click", () => {
    if (!state.selectedFile) return;
    runPipeline(state.selectedFile, state.selectedFileName);
  });

  // 1-click sample clip
  $("#btn-try-demo").addEventListener("click", async () => {
    if (state.busy) return;
    setPipelineProgress("ingest", 4, "Built-in Sample Clip", "Synthesizing 3-chapter sample video in your browser…");
    try {
      const sample = await synthesizeSampleVideoBlob();
      await runPipeline(sample.blob, "Built-in Sample Clip", sample);
    } catch (err) {
      toast(err.message || "Could not create sample clip.", true);
    }
  });

  // Direct URL loader with YouTube/Twitch/Kick/Vimeo guidance
  $("#btn-load-url").addEventListener("click", async () => {
    const raw = $("#url-input").value.trim();
    const notice = $("#url-notice");
    const noticeText = $("#url-notice-text");
    if (!raw) return;

    const socialHost = /(youtube\.com|youtu\.be|twitch\.tv|kick\.com|vimeo\.com|tiktok\.com|instagram\.com)/i;
    if (socialHost.test(raw)) {
      noticeText.textContent = "Browsers block direct YouTube/Twitch/Kick/Vimeo downloads due to CORS. Drop a local video file above, or use the free macOS/Windows Desktop App (bundled with yt-dlp) for URL clipping.";
      notice.classList.remove("hidden");
      return;
    }

    try {
      notice.classList.add("hidden");
      setPipelineProgress("ingest", 5, raw, "Fetching direct video URL…");
      const res = await fetch(raw);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const name = raw.split("/").pop()?.split("?")[0] || "direct-video.mp4";
      setSelectedFile(blob, name);
      await runPipeline(blob, name);
    } catch {
      noticeText.textContent = "Could not fetch that URL directly (the host likely blocks browser CORS). Download the file and drop it above, or use the free Desktop App.";
      notice.classList.remove("hidden");
      $("#active-job-card").classList.add("hidden");
    }
  });

  // Editor modal controls
  $("#btn-ed-close").addEventListener("click", closeEditor);
  $("#btn-ed-play").addEventListener("click", toggleEditorPlay);
  $("#ed-scrub").addEventListener("input", (e) => {
    if (!state.editing) return;
    const kd = getEditorKept();
    const t = (Number(e.target.value) / 1000) * kd.totalDuration;
    seekEditorToRemapped(t);
  });

  $$(".ins-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      $$(".ins-tab").forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      $$(".ins-pane").forEach((p) => p.classList.toggle("active", p.dataset.pane === tab.dataset.ins));
    });
  });

  const syncEditorStyle = () => {
    if (!state.editing) return;
    const d = state.editing.draft;
    d.start = Math.max(0, parseFloat($("#ed-start").value) || 0);
    d.end = Math.max(d.start + 0.5, parseFloat($("#ed-end").value) || d.start + 1);
    d.hook_text = $("#ed-hook").value;
    d.style.template = $("#ed-template").value;
    d.style.primary_color = $("#ed-primary").value;
    d.style.highlight_color = $("#ed-highlight").value;
    d.style.caption_position = $("#ed-position").value;
    d.style.words_per_line = parseInt($("#ed-wpl").value, 10);
    $("#ed-wpl-val").textContent = String(d.style.words_per_line);
    d.style.font_scale = parseFloat($("#ed-scale").value);
    $("#ed-scale-val").textContent = d.style.font_scale.toFixed(2).replace(/0$/, "");
    d.style.ai_emojis = $("#ed-emojis").checked;
    d.style.hook_title_overlay = $("#ed-show-hook").checked;
    d.style.aspect_ratio = $("#ed-aspect").value;
    d.style.crop_mode = $("#ed-crop").value;
    d.style.color_filter = $("#ed-filter").value;
    d.style.auto_cut = $("#ed-autocut").checked;
    d.style.auto_zoom = $("#ed-autozoom").checked;
    d.style.cta_text = $("#ed-cta").value;
    d.style.end_screen_text = $("#ed-end-screen").value;

    commitEditorChanges();
    renderEditorWords();
    drawEditorFrame(state.editorPlayback.remappedTime);
  };

  [
    "#ed-start", "#ed-end", "#ed-hook", "#ed-template", "#ed-primary", "#ed-highlight",
    "#ed-position", "#ed-wpl", "#ed-scale", "#ed-emojis", "#ed-show-hook",
    "#ed-aspect", "#ed-crop", "#ed-filter", "#ed-autocut", "#ed-autozoom",
    "#ed-cta", "#ed-end-screen",
  ].forEach((sel) => {
    $(sel).addEventListener("input", syncEditorStyle);
    $(sel).addEventListener("change", syncEditorStyle);
  });

  $("#btn-ed-srt").addEventListener("click", () => {
    if (!state.editing) return;
    triggerDownload(new Blob([buildSrtText(state.editing.draft)], { type: "text/plain" }), `${slugName(state.editing.draft.title)}.srt`);
    toast("SRT downloaded");
  });
  $("#btn-ed-vtt").addEventListener("click", () => {
    if (!state.editing) return;
    triggerDownload(new Blob([buildVttText(state.editing.draft)], { type: "text/vtt" }), `${slugName(state.editing.draft.title)}.vtt`);
    toast("VTT downloaded");
  });
  $("#btn-ed-export").addEventListener("click", async (e) => {
    if (!state.editing) return;
    stopEditorPlayback();
    commitEditorChanges();
    const btn = e.currentTarget;
    btn.disabled = true;
    const prog = $("#ed-export-progress");
    prog.classList.remove("hidden");
    const resPx = parseInt($("#ed-export-res").value || "1080", 10);
    try {
      const out = await exportClipToMp4(state.editing.project, state.editing.draft, resPx, (pct, msg) => {
        $("#ed-export-bar").style.width = `${clamp(pct, 0, 100)}%`;
        $("#ed-export-label").textContent = `${Math.round(pct)}% · ${msg}`;
      });
      triggerDownload(out.blob, `${slugName(state.editing.draft.title)}.${out.ext}`);
      toast(`Exported ${out.ext.toUpperCase()}!`);
    } catch (err) {
      $("#ed-export-label").textContent = `Export failed: ${err.message || err}`;
      toast(err.message || "Export failed.", true);
    } finally {
      btn.disabled = false;
    }
  });

  // Feature request modal
  $("#btn-feature-request").addEventListener("click", () => $("#feature-modal").classList.remove("hidden"));
  $("#btn-close-feature").addEventListener("click", () => $("#feature-modal").classList.add("hidden"));
  const issuePayload = () => {
    const title = ($("#fr-title").value || "Web Studio feature request").trim();
    const body = ($("#fr-body").value || "Describe the workflow you want.").trim();
    const text = `### Feature request\n\n${body}\n\n---\nSubmitted from OpenSsemble Web Studio`;
    return {
      title, text,
      url: `https://github.com/juned77/OpenSsemble/issues/new?labels=feature-request&title=${encodeURIComponent(title)}&body=${encodeURIComponent(text)}`,
    };
  };
  $("#btn-fr-github").addEventListener("click", () => window.open(issuePayload().url, "_blank", "noopener"));
  $("#btn-fr-copy").addEventListener("click", async () => {
    const p = issuePayload();
    await navigator.clipboard.writeText(`${p.title}\n\n${p.text}`);
    toast("Feature request copied");
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!$("#editor-modal").classList.contains("hidden")) closeEditor();
      else $("#feature-modal").classList.add("hidden");
    }
  });
}

async function init() {
  await Promise.all([detectCapabilities(), ensureFontLoaded()]);
  bindEvents();
}

init();
