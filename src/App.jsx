import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import terms from './data/terms.json';
import subjects from './data/subjects.json';
import AiAssistant from './AiAssistant.jsx';

/* runtime-added vocabulary (kept in sync with React state) so lookups see them too */
const STORAGE_KEY = 'kotodama_v1';
let RUNTIME_TERMS = [];
const findTermById = (id) => terms.find(t => t.id === id) || RUNTIME_TERMS.find(t => t.id === id);
const allTerms = () => terms.concat(RUNTIME_TERMS);

/* ──────────── value-noise (self-contained, cheap) ──────────── */
const _perm = (() => {
  const seed = [151,160,137,91,90,15,131,13,201,95,96,53,194,233,7,225,140,36,103,30,69,142,8,99,37,240,21,10,23,
    190,6,148,247,120,234,75,0,26,197,62,94,252,219,203,117,35,11,32,57,177,33,88,237,149,56,87,174,20,125,136,171,
    168,68,175,74,165,71,134,139,48,27,166,77,146,158,231,83,111,229,122,60,211,133,230,220,105,92,41,55,46,245,40,244,
    102,143,54,65,25,63,161,1,216,80,73,209,76,132,187,208,89,18,169,200,196,135,130,116,188,159,86,164,100,109,198,173,
    186,3,64,52,217,226,250,124,123,5,202,38,147,118,126,255,82,85,212,207,206,59,227,47,16,58,17,182,189,28,42,223,183,
    170,213,119,248,152,2,44,154,163,70,221,153,101,155,167,43,172,9,129,22,39,253,19,98,108,110,79,113,224,232,178,185,
    112,104,218,246,97,228,251,34,242,193,238,210,144,12,191,179,162,241,81,51,145,235,249,14,239,107,49,192,214,31,181,
    199,106,157,184,84,204,176,115,121,50,45,127,4,150,254,138,236,205,93,222,114,67,29,24,72,243,141,128,195,78,66,215,61,156,180];
  const p = new Uint8Array(512);
  for (let i = 0; i < 256; i++) p[i] = p[i + 256] = seed[i];
  return p;
})();
function noise3D(x, y, z) {
  const p = _perm;
  const X = Math.floor(x) & 255, Y = Math.floor(y) & 255, Z = Math.floor(z) & 255;
  const xf = x - Math.floor(x), yf = y - Math.floor(y), zf = z - Math.floor(z);
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const A = p[X] + Y, AA = p[A] + Z, AB = p[A + 1] + Z;
  const B = p[X + 1] + Y, BA = p[B] + Z, BB = p[B + 1] + Z;
  const lerp = (a, b, t) => a + t * (b - a);
  const hash = (vv) => ((p[vv & 255] / 255) - 0.5);
  return lerp(
    lerp(lerp(hash(AA), hash(BA), u), lerp(hash(AB), hash(BB), u), v),
    lerp(lerp(hash(AA + 1), hash(BA + 1), u), lerp(hash(AB + 1), hash(BB + 1), u), v),
    w
  );
}

/* ──────────── tunables ──────────── */
const PHYSICS = {
  SPRING_K: 0.022,
  REPULSE_RADIUS: 130,
  REPULSE_RADIUS_SQ: 130 * 130,
  REPULSE_STRENGTH: 3400,
  DAMPING: 0.86,
  NOISE_AMP: 0.22,
  NOISE_SCALE: 0.0016,
  NOISE_SPEED: 0.00035,
};
const CELL = 40;
const HOVER_RADIUS_SQ = 16 * 16;
const DUST_COUNT = 1100;        // total decorative "stardust" pool (dense enough to render a face)
const DUST_FILL = 950;          // dust points used to flesh out a silhouette / portrait
const STAGGER_FRAMES = 26;      // spread of the reformation "wave"
const RAMP_FRAMES = 34;         // ease-in length once a particle is armed

/* ──────────── k-means colour extraction ──────────── */
function kmeansColors(pixels, k, maxIter = 12) {
  if (pixels.length <= k) return pixels.map(([r, g, b]) => '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join(''));
  let centroids = [];
  const used = new Set();
  while (centroids.length < k) {
    const idx = Math.floor(Math.random() * pixels.length);
    if (!used.has(idx)) { used.add(idx); centroids.push([...pixels[idx]]); }
  }
  for (let iter = 0; iter < maxIter; iter++) {
    const clusters = Array.from({ length: k }, () => []);
    for (const px of pixels) {
      let best = 0, bestDist = Infinity;
      for (let c = 0; c < k; c++) {
        const dr = px[0] - centroids[c][0], dg = px[1] - centroids[c][1], db = px[2] - centroids[c][2];
        const d = dr * dr + dg * dg + db * db;
        if (d < bestDist) { bestDist = d; best = c; }
      }
      clusters[best].push(px);
    }
    let changed = false;
    for (let c = 0; c < k; c++) {
      if (clusters[c].length === 0) continue;
      const sum = clusters[c].reduce((a, px) => [a[0] + px[0], a[1] + px[1], a[2] + px[2]], [0, 0, 0]);
      const nc = sum.map(v => Math.round(v / clusters[c].length));
      if (nc[0] !== centroids[c][0] || nc[1] !== centroids[c][1] || nc[2] !== centroids[c][2]) changed = true;
      centroids[c] = nc;
    }
    if (!changed) break;
  }
  const lum = ([r, g, b]) => r * 0.299 + g * 0.587 + b * 0.114;
  centroids.sort((a, b) => lum(b) - lum(a));
  return centroids.map(([r, g, b]) => '#' + [r, g, b].map(v => Math.min(255, Math.max(0, v)).toString(16).padStart(2, '0')).join(''));
}

/* ──────────── background detection (so opaque uploads work too) ──────────── */
/** Sample the four corners to guess the background colour + whether it's transparent. */
function analyzeBackground(data, w, h) {
  const idxs = [0, (w - 1) * 4, (h - 1) * w * 4, ((h - 1) * w + (w - 1)) * 4];
  let r = 0, g = 0, b = 0, a = 0;
  for (const i of idxs) { r += data[i]; g += data[i + 1]; b += data[i + 2]; a += data[i + 3]; }
  return { r: r / 4, g: g / 4, b: b / 4, transparent: a / 4 < 40 };
}
/** Is pixel i part of the subject (not background)? Works for transparent PNG and solid-colour bg. */
function isSolidPixel(data, i, bg) {
  if (data[i + 3] < 110) return false;                 // mostly-transparent → background
  if (bg.transparent) return true;                     // transparent-bg image → alpha decides
  const diff = Math.abs(data[i] - bg.r) + Math.abs(data[i + 1] - bg.g) + Math.abs(data[i + 2] - bg.b);
  return diff > 72;                                    // solid-colour bg → colour-distance decides
}

async function extractPalette(svgUrl, k = 4) {
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = svgUrl; });
    const off = document.createElement('canvas');
    const scale = Math.min(1, 200 / Math.max(img.width, img.height));
    off.width = Math.round(img.width * scale);
    off.height = Math.round(img.height * scale);
    const ctx = off.getContext('2d');
    ctx.drawImage(img, 0, 0, off.width, off.height);
    const data = ctx.getImageData(0, 0, off.width, off.height).data;
    const bg = analyzeBackground(data, off.width, off.height);
    const pixels = [];
    for (let i = 0; i < data.length; i += 16) {
      if (isSolidPixel(data, i, bg)) pixels.push([data[i], data[i + 1], data[i + 2]]);
    }
    if (pixels.length < k) return null;
    return kmeansColors(pixels, k);
  } catch { return null; }
}

/* ──────────── silhouette → target points ──────────── */
/** Returns `n` points sampled across the solid area, mapped into the canvas. */
function sampleSilhouette(svgUrl, n, canvasW, canvasH) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const off = document.createElement('canvas');
      const scale = Math.min(1, 320 / Math.max(img.width, img.height));
      const ow = Math.round(img.width * scale);
      const oh = Math.round(img.height * scale);
      off.width = ow; off.height = oh;
      const ctx = off.getContext('2d');
      ctx.drawImage(img, 0, 0, ow, oh);
      const data = ctx.getImageData(0, 0, ow, oh).data;
      const bg = analyzeBackground(data, ow, oh);
      const solid = [];
      for (let y = 0; y < oh; y += 1) {
        for (let x = 0; x < ow; x += 1) {
          if (isSolidPixel(data, (y * ow + x) * 4, bg)) solid.push([x, y]);
        }
      }
      if (solid.length === 0) { resolve([]); return; }
      // shuffle solid pixels then take n → even spatial coverage without clumping
      for (let i = solid.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [solid[i], solid[j]] = [solid[j], solid[i]];
      }
      // fit silhouette into ~70%H, centred
      const aspect = ow / oh;
      const drawH = canvasH * 0.74;
      const drawW = drawH * aspect;
      const ox = canvasW * 0.5 - drawW / 2;
      const oy = canvasH * 0.5 - drawH / 2 + canvasH * 0.02;
      const points = [];
      for (let i = 0; i < n; i++) {
        const [sx, sy] = solid[i % solid.length];
        points.push({ x: ox + (sx / ow) * drawW, y: oy + (sy / oh) * drawH });
      }
      resolve(points);
    };
    img.onerror = () => reject(new Error(`Failed to load silhouette: ${svgUrl}`));
    img.src = svgUrl;
  });
}

/* ──────────── character image → COLOURED points + background-removed cut-out ──────────── */
const _h2 = (v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0');
/** Map normalised points {u,v,color} into the canvas region used for silhouettes. */
function fitNorm(norm, aspect, W, H) {
  const drawH = H * 0.74, drawW = drawH * aspect;
  const ox = W * 0.5 - drawW / 2, oy = H * 0.5 - drawH / 2 + H * 0.02;
  return norm.map(p => ({ x: ox + p.u * drawW, y: oy + p.v * drawH, color: p.color }));
}
/** Region rectangle for drawing the cut-out backdrop (matches fitNorm). */
function fitRect(aspect, W, H) {
  const drawH = H * 0.74, drawW = drawH * aspect;
  return { x: W * 0.5 - drawW / 2, y: H * 0.5 - drawH / 2 + H * 0.02, w: drawW, h: drawH };
}
/**
 * Load an uploaded image, remove its background, and return:
 *  - norm:    normalised {u,v,color} sample points (colour taken from the real pixel)
 *  - cutout:  an offscreen canvas with the background erased (for a ghost backdrop)
 *  - palette: k-means palette of the subject's real colours
 *  - aspect:  w/h of the working bitmap
 */
function processCharacterImage(url, n) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const scale = Math.min(1, 380 / Math.max(img.width, img.height));
      const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
      const off = document.createElement('canvas');
      off.width = w; off.height = h;
      const ctx = off.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, w, h);
      const id = ctx.getImageData(0, 0, w, h);
      const data = id.data;
      const bg = analyzeBackground(data, w, h);
      const solid = [];
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          if (isSolidPixel(data, i, bg)) {
            solid.push({ u: x / w, v: y / h, color: `#${_h2(data[i])}${_h2(data[i + 1])}${_h2(data[i + 2])}` });
          } else {
            data[i + 3] = 0; // erase background → transparent cut-out
          }
        }
      }
      ctx.putImageData(id, 0, 0); // `off` is now the clean cut-out
      if (solid.length === 0) { resolve(null); return; }
      for (let i = solid.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [solid[i], solid[j]] = [solid[j], solid[i]]; }
      const norm = [];
      for (let i = 0; i < n; i++) norm.push(solid[i % solid.length]);
      const sampleCols = (solid.length > 1200 ? solid.filter((_, idx) => idx % 5 === 0) : solid)
        .map(s => [parseInt(s.color.slice(1, 3), 16), parseInt(s.color.slice(3, 5), 16), parseInt(s.color.slice(5, 7), 16)]);
      const palette = kmeansColors(sampleCols, 4);
      resolve({ norm, cutout: off, palette, aspect: w / h });
    };
    img.onerror = () => reject(new Error('Failed to load character image'));
    img.src = url;
  });
}

/** Downscale an uploaded File to a compact PNG data URL (persists in localStorage; keeps transparency). */
function fileToDataURL(file, maxDim = 512) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      try { resolve(c.toDataURL('image/png')); } catch (e) { reject(e); }
    };
    img.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
    img.src = url;
  });
}

/** Spiral-galaxy layout for the "all" view. */
function generateGalaxy(n, canvasW, canvasH, spread = 1) {
  const points = [];
  const cx = canvasW * 0.5, cy = canvasH * 0.5;
  const rx = canvasW * 0.40 * spread, ry = canvasH * 0.42 * spread;
  const arms = 3;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const arm = i % arms;
    const angle = t * Math.PI * 3.2 + (arm / arms) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
    const r = Math.pow(0.12 + t * 0.88, 0.85) * (0.85 + 0.15 * Math.sin(t * 11));
    const jitter = (1 - r) * 26 + 8;
    points.push({
      x: cx + Math.cos(angle) * rx * r + (Math.random() - 0.5) * jitter,
      y: cy + Math.sin(angle) * ry * r * 0.82 + (Math.random() - 0.5) * jitter,
    });
  }
  return points;
}

/* ──────────── colour helpers ──────────── */
function hexToRgb(hex) {
  hex = hex.replace('#', '');
  if (hex.length === 3) hex = hex[0]+hex[0]+hex[1]+hex[1]+hex[2]+hex[2];
  return { r: parseInt(hex.substring(0, 2), 16), g: parseInt(hex.substring(2, 4), 16), b: parseInt(hex.substring(4, 6), 16) };
}
function hexToRgba(hex, alpha) { const { r, g, b } = hexToRgb(hex); return `rgba(${r},${g},${b},${alpha})`; }

function buildGrid(particles) {
  const grid = new Map();
  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];
    const k = `${(p.x / CELL) | 0},${(p.y / CELL) | 0}`;
    const bucket = grid.get(k);
    if (bucket) bucket.push(i); else grid.set(k, [i]);
  }
  return grid;
}
function pickParticle(mx, my, particles, grid) {
  let best = -1, bd = HOVER_RADIUS_SQ;
  const cx = (mx / CELL) | 0, cy = (my / CELL) | 0;
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
    const bucket = grid.get(`${cx + dx},${cy + dy}`);
    if (!bucket) continue;
    for (const i of bucket) {
      const p = particles[i];
      const d = (p.x - mx) ** 2 + (p.y - my) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
  }
  return best;
}

/* ──────────── particle factories ──────────── */
function newKinematic(x, y) {
  return {
    x, y,
    vel: { x: 0, y: 0 },
    target: { x, y },
    z: Math.random(),                       // depth 0(far)..1(near)
    twPhase: Math.random() * Math.PI * 2,   // twinkle phase
    twSpeed: 1.4 + Math.random() * 2.2,
    springScale: 0.8 + Math.random() * 0.5, // per-particle settle variety
    armAt: 0,                               // frame when this particle starts moving to a new target
  };
}

function createParticles(W, H) {
  const cx = W / 2, cy = H / 2;
  return terms.map((t, i) => {
    const sub = subjects[t.subject];
    const palette = sub?.palette ?? ['#7BD389'];
    const k = newKinematic(cx + (Math.random() - 0.5) * 30, cy + (Math.random() - 0.5) * 30);
    const angle = (i / terms.length) * Math.PI * 2 + Math.random() * 0.5;
    const speed = 4 + Math.random() * 12;
    k.vel = { x: Math.cos(angle) * speed, y: Math.sin(angle) * speed };
    const col = palette[Math.floor(Math.random() * palette.length)];
    return {
      ...k,
      id: t.id,
      term: t,
      r: 2.6 + (3 - (t.difficulty ?? 2)) * 1.1,
      baseColor: col,
      origColor: col,        // restored when leaving a custom-character view
      paletteIdx: i,
      subject: t.subject,
      isDust: false,
    };
  });
}

/** Build one term particle (for user-added vocabulary). Spawns at centre, flies to its target. */
function makeTermParticle(t, W, H, idx) {
  const cx = W / 2, cy = H / 2;
  const k = newKinematic(cx + (Math.random() - 0.5) * 30, cy + (Math.random() - 0.5) * 30);
  const ang = Math.random() * Math.PI * 2, sp = 4 + Math.random() * 10;
  k.vel = { x: Math.cos(ang) * sp, y: Math.sin(ang) * sp };
  const palette = subjects[t.subject]?.palette ?? ['#7BD389'];
  const col = palette[Math.floor(Math.random() * palette.length)];
  return { ...k, id: t.id, term: t, r: 2.6 + (3 - (t.difficulty ?? 2)) * 1.1,
    baseColor: col, origColor: col, paletteIdx: idx, subject: t.subject, isDust: false, isUserTerm: true };
}

function createDust(W, H, count) {
  const cx = W / 2, cy = H / 2;
  const arr = [];
  for (let i = 0; i < count; i++) {
    const k = newKinematic(cx + (Math.random() - 0.5) * W, cy + (Math.random() - 0.5) * H);
    arr.push({
      ...k,
      r: 0.7 + Math.random() * 1.4,
      baseColor: '#9fb6d6',
      active: false,        // whether currently part of a silhouette/galaxy
      isDust: true,
    });
  }
  return arr;
}

/* ──────────── term card ──────────── */
function TermCard({ term, style, isMastered, onToggleMaster, onDelete }) {
  const sub = subjects[term.subject];
  const canDelete = typeof term.id === 'string' && term.id.startsWith('extra_');
  return (
    <div className="term-card" style={{ ...style, '--card-accent': sub?.accent ?? '#8ea2c8' }}>
      <div className="card-header">
        <span className="card-subject-tag" style={{ background: sub?.accent + '22', color: sub?.accent, borderColor: sub?.accent + '55' }}>
          {sub?.labelZh ?? term.subject}
        </span>
        <span className="card-difficulty">
          {'●'.repeat(term.difficulty ?? 2)}{'○'.repeat(3 - (term.difficulty ?? 2))}
        </span>
      </div>
      <h2 className="card-term-en">{term.term}</h2>
      <p className="card-phonetic">
        {term.phonetic}
        <button className="speak-btn"
          onClick={(e) => { e.stopPropagation();
            const u = new SpeechSynthesisUtterance(term.term); u.lang = 'en-US'; u.rate = 0.9; speechSynthesis.speak(u); }}
          title="发音" aria-label={`发音 ${term.term}`}>🔊</button>
      </p>
      <p className="card-zh">{term.zh}</p>
      <p className="card-definition">{term.definition}</p>
      <p className="card-scenario"><span className="card-label">使用场景</span>{term.scenario}</p>
      {term.related?.length > 0 && (
        <div className="card-related">
          <span className="card-label">关联术语</span>
          <div className="related-chips">
            {term.related.map(rid => {
              const rel = findTermById(rid);
              return rel ? <span key={rid} className="related-chip" style={{ borderColor: sub?.accent + '55' }}>{rel.term}</span> : null;
            })}
          </div>
        </div>
      )}
      <div className="card-btn-row">
        <button className={`master-btn ${isMastered ? 'mastered' : ''}`}
          onClick={(e) => { e.stopPropagation(); onToggleMaster(term.id); }}
          style={isMastered ? { background: sub?.accent + '1f', borderColor: sub?.accent, color: sub?.accent } : {}}>
          {isMastered ? '★ 已掌握' : '☆ 标记已掌握'}
        </button>
        {canDelete && onDelete && (
          <button className="delete-btn" title="删除该词汇"
            onClick={(e) => { e.stopPropagation(); onDelete(term.id); }}>🗑 删除</button>
        )}
      </div>
    </div>
  );
}

/* ──────────── main app ──────────── */
export default function App() {
  const canvasRef = useRef(null);
  const stateRef = useRef({
    particles: [], dust: [], grid: new Map(),
    mouse: { x: -9999, y: -9999 }, smoothMouse: { x: -9999, y: -9999 },
    hoveredIdx: -1, W: window.innerWidth, H: window.innerHeight, time: 0,
    stars: [], nebulae: [], lineProgress: 0, prevHover: -1,
    meteors: [], bursts: [], ripples: [], grainPattern: null,
  });

  const [hoveredTerm, setHoveredTerm] = useState(null);
  const [cardPos, setCardPos] = useState({ x: 0, y: 0 });
  const [cardVisible, setCardVisible] = useState(false);
  const [pinnedTerm, setPinnedTerm] = useState(null);
  const [pinnedPos, setPinnedPos] = useState({ x: 0, y: 0 });
  const [activeSubject, setActiveSubject] = useState(null);
  const [query, setQuery] = useState('');
  const [showList, setShowList] = useState(false);
  const [focusIdx, setFocusIdx] = useState(-1);
  const [customSubjects, setCustomSubjects] = useState([]); // keys of uploaded character subjects
  const [uploadBusy, setUploadBusy] = useState(false);
  // upload naming modal (replaces window.prompt for reliability)
  // (file picker is triggered via <label htmlFor> — no JS click / ref needed)
  const [uploadModal, setUploadModal] = useState(null); // { url, name } | null
  const [uploadError, setUploadError] = useState('');
  // backdrop (uploaded character ghost) opacity — stored per character key
  const [backdropOpacities, setBackdropOpacities] = useState({}); // { [key]: 0..0.9 }
  const backdropOpacitiesRef = useRef(backdropOpacities); backdropOpacitiesRef.current = backdropOpacities;
  const DEFAULT_BACKDROP = 0.45;
  // delete confirmation modal: { kind:'term'|'character', id, name } | null
  const [confirmModal, setConfirmModal] = useState(null);
  // AI assistant panel
  const [aiOpen, setAiOpen] = useState(false);
  // user-added vocabulary terms (live)
  const [extraTerms, setExtraTerms] = useState([]);
  const [termModal, setTermModal] = useState(null); // form object | null
  const [intro, setIntro] = useState(true);
  const [reducedMotion, setReducedMotion] = useState(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
  const reducedMotionRef = useRef(reducedMotion); reducedMotionRef.current = reducedMotion;
  const queryRef = useRef(query); queryRef.current = query;
  const silhouetteTargetsRef = useRef({});
  const customDataRef = useRef({}); // { [key]: { norm, cutout, aspect } }
  const [masteredSet, setMasteredSet] = useState(new Set());
  const masteredRef = useRef(masteredSet); masteredRef.current = masteredSet;
  const hoverTimerRef = useRef(null);
  const rafRef = useRef(null);
  const focusIdxRef = useRef(-1);
  const activeSubjectRef = useRef(activeSubject); activeSubjectRef.current = activeSubject;
  const loadedRef = useRef(false); // don't persist until initial load finishes

  /* ---- persistence (localStorage) ---- */
  const saveState = useCallback(() => {
    if (!loadedRef.current) return;
    try {
      const characters = Object.keys(customDataRef.current)
        .map(key => ({ key, name: subjects[key]?.labelZh, palette: subjects[key]?.palette, imageData: customDataRef.current[key].imageData, opacity: backdropOpacitiesRef.current[key] ?? DEFAULT_BACKDROP }))
        .filter(c => c.imageData);
      const payload = { v: 1, extraTerms: RUNTIME_TERMS, characters, mastered: [...masteredRef.current] };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (e) { console.warn('persist failed (storage full?)', e); }
  }, []);

  /* ---- build the decorative starfield + nebula seeds ---- */
  const buildBackdrop = useCallback((W, H) => {
    const s = stateRef.current;
    const starCount = Math.round((W * H) / 9000);
    const stars = [];
    for (let i = 0; i < starCount; i++) {
      stars.push({
        x: Math.random() * W, y: Math.random() * H,
        r: Math.random() < 0.92 ? Math.random() * 0.9 + 0.2 : Math.random() * 1.6 + 0.9,
        a: 0.25 + Math.random() * 0.5,
        ph: Math.random() * Math.PI * 2, sp: 0.4 + Math.random() * 1.4,
      });
    }
    s.stars = stars;
    s.nebulae = [
      { x: W * 0.26, y: H * 0.34, r: Math.max(W, H) * 0.42, nx: Math.random() * 100, ny: Math.random() * 100 },
      { x: W * 0.74, y: H * 0.60, r: Math.max(W, H) * 0.46, nx: Math.random() * 100, ny: Math.random() * 100 },
      { x: W * 0.52, y: H * 0.78, r: Math.max(W, H) * 0.36, nx: Math.random() * 100, ny: Math.random() * 100 },
    ];
  }, []);

  /* ---- assign targets for the active subject ---- */
  const assignTargets = useCallback((subj, W, H, silData, frame) => {
    const s = stateRef.current;
    const stagger = (i, n) => frame + Math.floor((i / Math.max(1, n)) * STAGGER_FRAMES * (0.6 + Math.random() * 0.8));
    const isCustom = subj && subjects[subj]?.custom;

    // always restore term stars to their own subject colour; the active character re-tints its own
    s.particles.forEach(p => { p.baseColor = p.origColor; });

    if (isCustom && silData[subj]) {
      // CUSTOM CHARACTER → only THIS character's own words become bright stars on its outline;
      // dust fills the portrait (real image colours); other characters' words drift to the edge.
      const pts = silData[subj];
      const pal = subjects[subj].palette ?? ['#9fb6d6'];
      const subjTerms = s.particles.filter(p => p.subject === subj);
      const otherTerms = s.particles.filter(p => p.subject !== subj);
      subjTerms.forEach((p, i) => {
        const t = pts[i % pts.length];
        p.target.x = t.x; p.target.y = t.y; p.armAt = stagger(i, subjTerms.length);
        p.baseColor = t.color || pal[(p.paletteIdx ?? i) % pal.length];
      });
      s.dust.forEach((p, i) => {
        if (i < DUST_FILL) {
          const t = pts[(subjTerms.length + i) % pts.length];
          p.target.x = t.x; p.target.y = t.y; p.active = true;
          p.baseColor = t.color || pal[i % pal.length];
          p.armAt = stagger(i, DUST_FILL);
        } else {
          p.target.x = Math.random() * W; p.target.y = Math.random() * H;
          p.active = false; p.baseColor = '#7d8fb0'; p.armAt = frame;
        }
      });
      otherTerms.forEach((p, i) => {
        const a = (i / Math.max(1, otherTerms.length)) * Math.PI * 2;
        p.target.x = W * 0.5 + Math.cos(a) * W * 0.46;
        p.target.y = H * 0.5 + Math.sin(a) * H * 0.46;
        p.armAt = frame;
      });
    } else if (subj && silData[subj]) {
      const pts = silData[subj];
      const subjTerms = s.particles.filter(p => p.subject === subj);
      const otherTerms = s.particles.filter(p => p.subject !== subj);
      // term particles claim the first slots (bright stars embedded in the shape)
      subjTerms.forEach((p, i) => { const t = pts[i % pts.length]; p.target.x = t.x; p.target.y = t.y; p.armAt = stagger(i, subjTerms.length); });
      // dust fills the rest of the silhouette
      const pal = subjects[subj]?.palette ?? ['#9fb6d6'];
      const accent = subjects[subj]?.accent ?? '#9fb6d6';
      s.dust.forEach((p, i) => {
        if (i < DUST_FILL) {
          const t = pts[(subjTerms.length + i) % pts.length];
          p.target.x = t.x; p.target.y = t.y; p.active = true;
          p.baseColor = (i % 7 === 0) ? accent : pal[i % pal.length];
          p.armAt = stagger(i, DUST_FILL);
        } else {
          // park leftover dust as faint distant field
          p.target.x = Math.random() * W; p.target.y = Math.random() * H;
          p.active = false; p.baseColor = '#7d8fb0'; p.armAt = frame;
        }
      });
      // non-subject terms drift to a faint peripheral ring
      otherTerms.forEach((p, i) => {
        const a = (i / Math.max(1, otherTerms.length)) * Math.PI * 2;
        p.target.x = W * 0.5 + Math.cos(a) * W * 0.46;
        p.target.y = H * 0.5 + Math.sin(a) * H * 0.46;
        p.armAt = frame;
      });
    } else {
      // ALL view → galaxy
      const galaxyTerms = generateGalaxy(s.particles.length, W, H, 0.9);
      s.particles.forEach((p, i) => { p.target.x = galaxyTerms[i].x; p.target.y = galaxyTerms[i].y; p.armAt = stagger(i, s.particles.length); });
      const galaxyDust = generateGalaxy(s.dust.length, W, H, 1.05);
      s.dust.forEach((p, i) => {
        p.target.x = galaxyDust[i].x; p.target.y = galaxyDust[i].y;
        p.active = true; p.baseColor = '#9fb6d6'; p.armAt = stagger(i, s.dust.length);
      });
    }
  }, []);

  /* ---- init ---- */
  useEffect(() => {
    const s = stateRef.current;
    s.W = window.innerWidth; s.H = window.innerHeight;
    s.particles = createParticles(s.W, s.H);
    s.dust = createDust(s.W, s.H, DUST_COUNT);
    buildBackdrop(s.W, s.H);

    (async () => {
      const subKeys = Object.keys(subjects);
      const silResults = {};
      const palResults = {};
      await Promise.all(subKeys.map(async (key) => {
        const termCount = s.particles.filter(p => p.subject === key).length;
        try {
          const pts = await sampleSilhouette(subjects[key].silhouette, termCount + DUST_FILL, s.W, s.H);
          if (pts.length > 0) silResults[key] = pts;
        } catch (e) { console.warn(`Silhouette ${key}:`, e); }
        try {
          const pal = await extractPalette(subjects[key].silhouette, 4);
          if (pal && pal.length > 0) palResults[key] = pal;
        } catch (e) { console.warn(`Palette ${key}:`, e); }
      }));
      silhouetteTargetsRef.current = silResults;
      for (const [key, pal] of Object.entries(palResults)) {
        if (subjects[key] && pal.length >= 4) {
          subjects[key].accent = pal[0];
          subjects[key].palette = pal;
          s.particles.forEach(p => { if (p.subject === key) { const c = pal[Math.floor(Math.random() * pal.length)]; p.baseColor = c; p.origColor = c; } });
        }
      }

      /* ---- restore persisted characters + vocabulary ---- */
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const data = JSON.parse(raw);
          const savedTerms = Array.isArray(data.extraTerms) ? data.extraTerms : [];
          const n = savedTerms.length + DUST_FILL;
          const restoredOpacities = {};
          // rebuild each character subject from its stored image
          for (const ch of (data.characters || [])) {
            if (!ch?.imageData || !ch.key) continue;
            try {
              const res = await processCharacterImage(ch.imageData, n);
              if (!res) continue;
              const pal = ch.palette || res.palette || ['#9ec5ff', '#5a8de0', '#2c4a80', '#dce9ff'];
              customDataRef.current[ch.key] = { norm: res.norm, cutout: res.cutout, aspect: res.aspect, imageData: ch.imageData, name: ch.name };
              silhouetteTargetsRef.current[ch.key] = fitNorm(res.norm, res.aspect, s.W, s.H);
              subjects[ch.key] = { labelZh: ch.name || '角色', labelEn: ch.name || 'Char', silhouette: ch.imageData, palette: pal, accent: pal[0], custom: true };
              if (typeof ch.opacity === 'number') restoredOpacities[ch.key] = ch.opacity;
            } catch (e) { console.warn('restore character failed', e); }
          }
          if (Object.keys(restoredOpacities).length) setBackdropOpacities(restoredOpacities);
          // recreate term particles
          savedTerms.forEach((t, i) => s.particles.push(makeTermParticle(t, s.W, s.H, i)));
          RUNTIME_TERMS = savedTerms;
          if (savedTerms.length) setExtraTerms(savedTerms);
          const restoredKeys = (data.characters || []).map(c => c.key).filter(k => subjects[k]);
          if (restoredKeys.length) setCustomSubjects(restoredKeys);
          if (Array.isArray(data.mastered) && data.mastered.length) setMasteredSet(new Set(data.mastered));
        }
      } catch (e) { console.warn('restore failed', e); }

      loadedRef.current = true; // saving enabled from here on
      assignTargets(activeSubjectRef.current, s.W, s.H, silResults, s.time);
    })();

    const handleResize = () => {
      s.W = window.innerWidth; s.H = window.innerHeight;
      buildBackdrop(s.W, s.H);
      // resample silhouettes for the new size
      (async () => {
        const subKeys = Object.keys(subjects);
        const silResults = {};
        await Promise.all(subKeys.map(async (key) => {
          if (subjects[key].custom) {
            const cd = customDataRef.current[key];
            if (cd) silResults[key] = fitNorm(cd.norm, cd.aspect, s.W, s.H); // re-fit coloured points, keep colours
            return;
          }
          const need = s.particles.filter(p => p.subject === key).length + DUST_FILL;
          try {
            const pts = await sampleSilhouette(subjects[key].silhouette, need, s.W, s.H);
            if (pts.length > 0) silResults[key] = pts;
          } catch {}
        }));
        silhouetteTargetsRef.current = silResults;
        assignTargets(activeSubjectRef.current, s.W, s.H, silResults, s.time);
      })();
    };
    const introTimer = setTimeout(() => setIntro(false), 3000);
    window.addEventListener('resize', handleResize);
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handleMQ = (e) => setReducedMotion(e.matches);
    mq.addEventListener('change', handleMQ);
    return () => { clearTimeout(introTimer); window.removeEventListener('resize', handleResize); mq.removeEventListener('change', handleMQ); };
  }, [assignTargets, buildBackdrop]);

  /* ---- integrate one kinematic particle ---- */
  const stepParticle = (p, mx, my, ntick, usePhysics) => {
    let fx = 0, fy = 0;
    // ease-in spring after the particle is "armed" (creates the reformation wave)
    const since = ntick - p.armAt;
    const ramp = since <= 0 ? 0 : since >= RAMP_FRAMES ? 1 : (since / RAMP_FRAMES) * (since / RAMP_FRAMES);
    const k = PHYSICS.SPRING_K * p.springScale * ramp;
    fx += (p.target.x - p.x) * k;
    fy += (p.target.y - p.y) * k;
    if (usePhysics) {
      const dx = p.x - mx, dy = p.y - my, distSq = dx * dx + dy * dy;
      if (distSq < PHYSICS.REPULSE_RADIUS_SQ && distSq > 1) {
        const dist = Math.sqrt(distSq);
        const force = PHYSICS.REPULSE_STRENGTH / distSq;
        fx += (dx / dist) * force; fy += (dy / dist) * force;
      }
      const ns = PHYSICS.NOISE_SCALE, nt = ntick * PHYSICS.NOISE_SPEED;
      fx += noise3D(p.x * ns, p.y * ns, nt) * PHYSICS.NOISE_AMP;
      fy += noise3D(p.x * ns + 31.4, p.y * ns + 12.7, nt) * PHYSICS.NOISE_AMP;
    }
    p.vel.x = (p.vel.x + fx) * PHYSICS.DAMPING;
    p.vel.y = (p.vel.y + fy) * PHYSICS.DAMPING;
    p.x += p.vel.x; p.y += p.vel.y;
  };

  /* ---- render loop ---- */
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    const s = stateRef.current;

    const loop = () => {
      const { particles, dust, W, H } = s;
      if (cv.width !== W) cv.width = W;
      if (cv.height !== H) cv.height = H;
      const usePhysics = !reducedMotionRef.current;
      s.time += 1;
      const ntick = s.time;
      const tSec = ntick / 60;

      // smoothed mouse for parallax
      s.smoothMouse.x += (s.mouse.x - s.smoothMouse.x) * 0.08;
      s.smoothMouse.y += (s.mouse.y - s.smoothMouse.y) * 0.08;
      const par = usePhysics ? ((s.smoothMouse.x - W / 2) / W) : 0;
      const parY = usePhysics ? ((s.smoothMouse.y - H / 2) / H) : 0;

      /* ── background ── */
      const g = ctx.createRadialGradient(W * 0.5, H * 0.46, W * 0.04, W * 0.5, H * 0.5, W * 0.9);
      g.addColorStop(0, '#11182f'); g.addColorStop(0.55, '#0a0f20'); g.addColorStop(1, '#05070f');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

      /* nebula clouds (additive) */
      ctx.globalCompositeOperation = 'lighter';
      const subj = activeSubjectRef.current;
      const customActive = subj && subjects[subj]?.custom; // dense, bright portrait mode
      const nebColors = subj
        ? (subjects[subj]?.palette ?? ['#3a5a8a']).slice(0, 3)
        : Object.values(subjects).map(x => x.accent);
      for (let i = 0; i < s.nebulae.length; i++) {
        const n = s.nebulae[i];
        const drift = usePhysics ? noise3D(n.nx, n.ny, ntick * 0.0006) : 0;
        const nx = n.x + drift * 60 + par * 26;
        const ny = n.y + noise3D(n.ny, n.nx, ntick * 0.0006) * 50 + parY * 18;
        const col = hexToRgb(nebColors[i % nebColors.length] || '#3a5a8a');
        const ng = ctx.createRadialGradient(nx, ny, 0, nx, ny, n.r);
        ng.addColorStop(0, `rgba(${col.r},${col.g},${col.b},0.10)`);
        ng.addColorStop(0.5, `rgba(${col.r},${col.g},${col.b},0.04)`);
        ng.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = ng; ctx.fillRect(0, 0, W, H);
      }

      /* aurora ribbons (additive, noise-driven) */
      if (usePhysics) {
        const auroraCols = subj ? (subjects[subj]?.palette ?? ['#4a7a9a']) : ['#4a7a9a', '#5a6aaa'];
        const SEG = 22;
        for (let band = 0; band < 2; band++) {
          const ac = hexToRgb(auroraCols[band % auroraCols.length] || '#4a7a9a');
          const baseY = H * (0.13 + band * 0.075);
          ctx.beginPath();
          for (let sx = 0; sx <= SEG; sx++) {
            const x = (sx / SEG) * W;
            const y = baseY + noise3D(sx * 0.33 + band * 9, ntick * 0.0017, band * 5) * H * 0.055;
            sx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
          }
          for (let sx = SEG; sx >= 0; sx--) {
            const x = (sx / SEG) * W;
            ctx.lineTo(x, baseY + H * 0.11 + noise3D(sx * 0.29 + band * 9 + 40, ntick * 0.0014, band * 5) * H * 0.045);
          }
          ctx.closePath();
          const ag = ctx.createLinearGradient(0, baseY - H * 0.04, 0, baseY + H * 0.13);
          ag.addColorStop(0, 'rgba(0,0,0,0)');
          ag.addColorStop(0.45, `rgba(${ac.r},${ac.g},${ac.b},${0.045 + 0.02 * Math.sin(tSec * 0.4 + band * 2)})`);
          ag.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = ag; ctx.fill();
        }
      }

      /* distant starfield (additive) */
      for (let i = 0; i < s.stars.length; i++) {
        const st = s.stars[i];
        const tw = usePhysics ? (0.6 + 0.4 * Math.sin(tSec * st.sp + st.ph)) : 1;
        ctx.globalAlpha = st.a * tw;
        ctx.fillStyle = '#cdd9f0';
        ctx.beginPath(); ctx.arc(st.x + par * 6 * st.r, st.y + parY * 6 * st.r, st.r, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;

      /* shooting stars */
      if (usePhysics && Math.random() < 0.005 && s.meteors.length < 3) {
        const sp = 7 + Math.random() * 7;
        const a = Math.PI * (0.72 + Math.random() * 0.16); // down-left arc
        s.meteors.push({
          x: W * (0.25 + Math.random() * 0.85), y: -20 + Math.random() * H * 0.3,
          vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
          life: 1, decay: 0.012 + Math.random() * 0.01, len: 9 + Math.random() * 8,
        });
      }
      for (let i = s.meteors.length - 1; i >= 0; i--) {
        const m = s.meteors[i];
        m.x += m.vx; m.y += m.vy; m.life -= m.decay;
        if (m.life <= 0 || m.x < -120 || m.y > H + 120) { s.meteors.splice(i, 1); continue; }
        const tx = m.x - m.vx * m.len, ty = m.y - m.vy * m.len;
        const mg = ctx.createLinearGradient(m.x, m.y, tx, ty);
        mg.addColorStop(0, `rgba(215,232,255,${0.85 * m.life})`);
        mg.addColorStop(1, 'rgba(215,232,255,0)');
        ctx.strokeStyle = mg; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(tx, ty); ctx.stroke();
        ctx.fillStyle = `rgba(240,248,255,${0.95 * m.life})`;
        ctx.beginPath(); ctx.arc(m.x, m.y, 1.7, 0, Math.PI * 2); ctx.fill();
      }

      /* ── ghost backdrop: the uploaded character, faint, behind the particles ── */
      if (subj && subjects[subj]?.custom) {
        const cd = customDataRef.current[subj];
        if (cd?.cutout) {
          const rc = fitRect(cd.aspect, W, H);
          ctx.globalCompositeOperation = 'source-over';
          ctx.globalAlpha = backdropOpacitiesRef.current[subj] ?? DEFAULT_BACKDROP;
          ctx.drawImage(cd.cutout, rc.x + par * 14, rc.y + parY * 10, rc.w, rc.h);
          ctx.globalAlpha = 1;
        }
      }

      /* ── physics ── */
      const mx = s.mouse.x, my = s.mouse.y;
      for (let i = 0; i < dust.length; i++) stepParticle(dust[i], mx, my, ntick, usePhysics);
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        stepParticle(p, mx, my, ntick, usePhysics);
        const margin = 18;
        if (p.x < margin) { p.x = margin; p.vel.x *= -0.3; }
        if (p.x > W - margin) { p.x = W - margin; p.vel.x *= -0.3; }
        if (p.y < margin) { p.y = margin; p.vel.y *= -0.3; }
        if (p.y > H - margin) { p.y = H - margin; p.vel.y *= -0.3; }
      }

      s.grid = buildGrid(particles);
      if (!s.particleMap || s.particleMap.size !== particles.length) s.particleMap = new Map(particles.map(p => [p.id, p]));
      else for (const p of particles) s.particleMap.set(p.id, p);

      /* ── dust (additive, cheap solid dots → supports thousands of points) ── */
      ctx.globalCompositeOperation = 'lighter';
      const portrait = customActive; // dense, bright when rendering a character
      for (let i = 0; i < dust.length; i++) {
        const p = dust[i];
        if (p.x < -20 || p.x > W + 20 || p.y < -20 || p.y > H + 20) continue;
        const depth = 0.5 + p.z * 0.5;
        const tw = usePhysics ? (0.75 + 0.25 * Math.sin(tSec * p.twSpeed + p.twPhase)) : 1;
        const px = p.x + par * 10 * p.z, py = p.y + parY * 10 * p.z;
        const a = (p.active ? (portrait ? 0.92 : 0.5) : 0.16) * depth * tw;
        const c = hexToRgb(p.baseColor);
        // core dot
        ctx.fillStyle = `rgba(${c.r},${c.g},${c.b},${a})`;
        const cr = p.active && portrait ? Math.max(0.9, p.r * 0.9) : Math.max(0.6, p.r * 0.7);
        ctx.beginPath(); ctx.arc(px, py, cr, 0, Math.PI * 2); ctx.fill();
        // soft bloom only for active points (cheap second arc, no gradient)
        if (p.active) {
          ctx.fillStyle = `rgba(${c.r},${c.g},${c.b},${a * 0.3})`;
          ctx.beginPath(); ctx.arc(px, py, cr * 2.4, 0, Math.PI * 2); ctx.fill();
        }
      }

      /* ── related constellation lines ── */
      if (s.hoveredIdx >= 0) {
        if (s.prevHover !== s.hoveredIdx) { s.lineProgress = 0; s.prevHover = s.hoveredIdx; }
        s.lineProgress = Math.min(1, s.lineProgress + 0.06);
        const hp = particles[s.hoveredIdx];
        const related = hp.term.related;
        if (related && related.length) {
          const accent = subjects[hp.subject]?.accent ?? hp.baseColor;
          const c = hexToRgb(accent);
          ctx.lineWidth = 1; ctx.lineCap = 'round';
          for (const rid of related) {
            const rp = s.particleMap.get(rid);
            if (!rp || rp === hp) continue;
            const ex = hp.x + (rp.x - hp.x) * s.lineProgress;
            const ey = hp.y + (rp.y - hp.y) * s.lineProgress;
            const lg = ctx.createLinearGradient(hp.x, hp.y, rp.x, rp.y);
            lg.addColorStop(0, `rgba(${c.r},${c.g},${c.b},0.55)`);
            lg.addColorStop(1, `rgba(${c.r},${c.g},${c.b},0.05)`);
            ctx.strokeStyle = lg;
            ctx.beginPath(); ctx.moveTo(hp.x, hp.y); ctx.lineTo(ex, ey); ctx.stroke();
            // travelling spark
            const sp = (tSec * 0.6) % 1;
            ctx.fillStyle = `rgba(${c.r},${c.g},${c.b},${0.6 * (1 - sp)})`;
            ctx.beginPath();
            ctx.arc(hp.x + (rp.x - hp.x) * sp * s.lineProgress, hp.y + (rp.y - hp.y) * sp * s.lineProgress, 2, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      } else { s.prevHover = -1; s.lineProgress = 0; }

      /* ── term particles ── */
      const q = queryRef.current.toLowerCase();
      const searchActive = q.length >= 1;
      const mastered = masteredRef.current;
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        const isHovered = s.hoveredIdx === i;
        const isMastered = mastered.has(p.id);
        const sub = subjects[p.subject];
        let match = 1;
        if (searchActive) {
          const t = p.term;
          const m = t.term.toLowerCase().includes(q) || t.zh.includes(q) || (t.phonetic && t.phonetic.toLowerCase().includes(q));
          match = m ? 1.9 : 0.14;
        }
        const depth = 0.55 + p.z * 0.45;
        const tw = usePhysics && !isHovered ? (0.78 + 0.22 * Math.sin(tSec * p.twSpeed + p.twPhase)) : 1;
        const pulse = isMastered ? 1 + 0.22 * Math.sin(tSec * 2.4 + i * 0.7) : 1;
        const px = p.x + par * 14 * p.z, py = p.y + parY * 14 * p.z;
        const baseR = p.r * depth;
        const cBoost = customActive ? 1.6 : 1; // term stars sit larger than portrait dust
        const drawR = isHovered ? baseR * 2.4 : baseR * (0.75 + 0.32 * match) * pulse * cBoost;
        const c = hexToRgb(isHovered ? (sub?.accent ?? p.baseColor) : p.baseColor);

        const haloA = (isHovered ? 0.9 : isMastered ? 0.5 * pulse : 0.34 * match) * depth * tw;
        const haloR = drawR * (isHovered ? 6 : isMastered ? 4.5 : 3.2);
        const grd = ctx.createRadialGradient(px, py, 0, px, py, haloR);
        grd.addColorStop(0, `rgba(${c.r},${c.g},${c.b},${haloA})`);
        grd.addColorStop(0.4, `rgba(${c.r},${c.g},${c.b},${haloA * 0.35})`);
        grd.addColorStop(1, `rgba(${c.r},${c.g},${c.b},0)`);
        ctx.fillStyle = grd; ctx.beginPath(); ctx.arc(px, py, haloR, 0, Math.PI * 2); ctx.fill();

        // star spikes for hovered / mastered
        if (isHovered || isMastered) {
          const len = drawR * (isHovered ? 7 : 4.2) * pulse;
          const sa = (isHovered ? 0.5 : 0.28) * tw;
          const sg = ctx.createLinearGradient(px - len, py, px + len, py);
          sg.addColorStop(0, 'rgba(0,0,0,0)'); sg.addColorStop(0.5, `rgba(${c.r},${c.g},${c.b},${sa})`); sg.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.strokeStyle = sg; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(px - len, py); ctx.lineTo(px + len, py); ctx.stroke();
          const sg2 = ctx.createLinearGradient(px, py - len, px, py + len);
          sg2.addColorStop(0, 'rgba(0,0,0,0)'); sg2.addColorStop(0.5, `rgba(${c.r},${c.g},${c.b},${sa})`); sg2.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.strokeStyle = sg2;
          ctx.beginPath(); ctx.moveTo(px, py - len); ctx.lineTo(px, py + len); ctx.stroke();
        }

        // bright core (normal blend for crispness)
        ctx.globalCompositeOperation = 'source-over';
        let coreA = isHovered ? 1 : isMastered ? Math.max(0.8, match) : Math.max(0.18, 0.7 * match) * (0.7 + 0.3 * depth);
        if (customActive && !isHovered) coreA = Math.max(coreA, 0.95); // keep clickable points bright over the picture
        ctx.fillStyle = `rgba(${Math.min(255, c.r + 70)},${Math.min(255, c.g + 70)},${Math.min(255, c.b + 70)},${coreA})`;
        ctx.beginPath(); ctx.arc(px, py, Math.max(0.6, drawR), 0, Math.PI * 2); ctx.fill();

        // crisp white outline so term stars read as "clickable" over the colour portrait
        if (customActive && match > 0.5) {
          ctx.strokeStyle = `rgba(255,255,255,${isHovered ? 0.95 : 0.8})`;
          ctx.lineWidth = isHovered ? 1.6 : 1.1;
          ctx.beginPath(); ctx.arc(px, py, Math.max(1.2, drawR) + 1, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.globalCompositeOperation = 'lighter';

        p._screenX = px; p._screenY = py; // for focus ring
      }

      /* mastery bursts (expanding ring + sparks) */
      for (let i = s.bursts.length - 1; i >= 0; i--) {
        const b = s.bursts[i]; b.t += 1;
        const pr = b.t / 46;
        if (pr >= 1) { s.bursts.splice(i, 1); continue; }
        const ease = 1 - Math.pow(1 - pr, 3);
        const c = hexToRgb(b.color);
        ctx.strokeStyle = `rgba(${c.r},${c.g},${c.b},${0.7 * (1 - pr)})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(b.x, b.y, 6 + ease * 56, 0, Math.PI * 2); ctx.stroke();
        for (let k2 = 0; k2 < 10; k2++) {
          const a = (k2 / 10) * Math.PI * 2 + b.seed;
          const rr = 6 + ease * 46;
          ctx.fillStyle = `rgba(${c.r},${c.g},${c.b},${0.85 * (1 - pr)})`;
          ctx.beginPath(); ctx.arc(b.x + Math.cos(a) * rr, b.y + Math.sin(a) * rr * 0.92, 1.7 * (1 - pr) + 0.4, 0, Math.PI * 2); ctx.fill();
        }
      }

      /* subject-switch ripple */
      for (let i = s.ripples.length - 1; i >= 0; i--) {
        const rp = s.ripples[i]; rp.t += 1;
        const pr = rp.t / 70;
        if (pr >= 1) { s.ripples.splice(i, 1); continue; }
        const ease = 1 - Math.pow(1 - pr, 2.5);
        const c = hexToRgb(rp.color);
        ctx.strokeStyle = `rgba(${c.r},${c.g},${c.b},${0.32 * (1 - pr)})`;
        ctx.lineWidth = 1.5 + 4 * (1 - pr);
        ctx.beginPath(); ctx.arc(W / 2, H / 2, 20 + ease * Math.max(W, H) * 0.62, 0, Math.PI * 2); ctx.stroke();
      }

      /* keyboard focus ring */
      ctx.globalCompositeOperation = 'source-over';
      const fi = focusIdxRef.current;
      if (fi >= 0 && fi < particles.length) {
        const fp = particles[fi];
        ctx.beginPath(); ctx.arc(fp._screenX ?? fp.x, fp._screenY ?? fp.y, fp.r * 3.2, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,255,255,0.4)'; ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 4]); ctx.lineDashOffset = -ntick * 2; ctx.stroke(); ctx.setLineDash([]);
      }

      /* vignette */
      const vg = ctx.createRadialGradient(W * 0.5, H * 0.5, H * 0.4, W * 0.5, H * 0.5, H * 0.95);
      vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.55)');
      ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);

      /* film grain (pre-rendered tile, jittered each frame) */
      if (!s.grainPattern) {
        const gC = document.createElement('canvas'); gC.width = 160; gC.height = 160;
        const gx = gC.getContext('2d'); const gd = gx.createImageData(160, 160);
        for (let i = 0; i < gd.data.length; i += 4) {
          const v = Math.random() * 255;
          gd.data[i] = gd.data[i + 1] = gd.data[i + 2] = v; gd.data[i + 3] = 13;
        }
        gx.putImageData(gd, 0, 0);
        s.grainPattern = ctx.createPattern(gC, 'repeat');
      }
      if (usePhysics) {
        ctx.save();
        ctx.translate(-((ntick * 7) % 160), -((ntick * 13) % 160));
        ctx.fillStyle = s.grainPattern;
        ctx.fillRect(0, 0, W + 160, H + 160);
        ctx.restore();
      }

      rafRef.current = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(rafRef.current);
  }, []);

  /* ---- mouse → spatial-hash pick ---- */
  const handleMouseMove = useCallback((e) => {
    const s = stateRef.current;
    s.mouse.x = e.clientX; s.mouse.y = e.clientY;
    if (pinnedTerm) return;
    s.hoveredIdx = pickParticle(e.clientX, e.clientY, s.particles, s.grid);
    clearTimeout(hoverTimerRef.current);
    if (s.hoveredIdx >= 0) {
      const p = s.particles[s.hoveredIdx];
      hoverTimerRef.current = setTimeout(() => {
        setHoveredTerm(p.term); setCardPos({ x: p._screenX ?? p.x, y: p._screenY ?? p.y }); setCardVisible(true);
      }, 320);
    } else {
      setCardVisible(false);
      hoverTimerRef.current = setTimeout(() => setHoveredTerm(null), 240);
    }
  }, [pinnedTerm]);

  const handleMouseLeave = useCallback(() => {
    const s = stateRef.current;
    s.mouse.x = -9999; s.mouse.y = -9999;
    if (pinnedTerm) return;
    s.hoveredIdx = -1; clearTimeout(hoverTimerRef.current); setCardVisible(false);
    setTimeout(() => setHoveredTerm(null), 200);
  }, [pinnedTerm]);

  const handleCanvasClick = useCallback((e) => {
    const s = stateRef.current;
    const idx = pickParticle(e.clientX, e.clientY, s.particles, s.grid);
    if (idx >= 0) {
      const p = s.particles[idx];
      if (pinnedTerm?.id === p.term.id) setPinnedTerm(null);
      else { setPinnedTerm(p.term); setPinnedPos({ x: p._screenX ?? p.x, y: p._screenY ?? p.y }); setHoveredTerm(null); setCardVisible(false); }
    } else setPinnedTerm(null);
  }, [pinnedTerm]);

  /* ---- keyboard navigation ---- */
  useEffect(() => {
    const handleKey = (e) => {
      if (showList) return;
      const s = stateRef.current;
      if (s.particles.length === 0) return;
      const updateFocus = (next) => { focusIdxRef.current = next; setFocusIdx(next); return next; };
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault();
        const prev = focusIdxRef.current;
        const ref = prev >= 0 ? s.particles[prev] : { x: s.W / 2, y: s.H / 2 };
        let best = prev, bestDist = Infinity;
        for (let i = 0; i < s.particles.length; i++) {
          if (i === prev) continue;
          const p = s.particles[i];
          const dx = p.x - ref.x, dy = p.y - ref.y;
          const dot = e.key === 'ArrowRight' ? dx : e.key === 'ArrowLeft' ? -dx : e.key === 'ArrowDown' ? dy : -dy;
          if (dot <= 0) continue;
          const dist = dx * dx + dy * dy;
          if (dist < bestDist) { bestDist = dist; best = i; }
        }
        updateFocus(best);
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        const prev = focusIdxRef.current;
        if (prev >= 0 && prev < s.particles.length) {
          const p = s.particles[prev];
          setPinnedTerm(pt => pt?.id === p.term.id ? null : p.term);
          setPinnedPos({ x: p._screenX ?? p.x, y: p._screenY ?? p.y }); setHoveredTerm(null); setCardVisible(false);
        }
      } else if (e.key === 'Escape') { setPinnedTerm(null); updateFocus(-1); }
      else if (e.key === 'Tab') {
        e.preventDefault();
        const prev = focusIdxRef.current;
        const n = prev < 0 ? 0 : (prev + 1) % s.particles.length;
        updateFocus(n);
        const p = s.particles[n];
        setHoveredTerm(p.term); setCardPos({ x: p._screenX ?? p.x, y: p._screenY ?? p.y }); setCardVisible(true);
        setTimeout(() => { if (!pinnedTerm) setCardVisible(false); }, 1600);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [showList, pinnedTerm]);

  const cardStyle = useMemo(() => {
    if (!cardVisible) return { display: 'none' };
    const cx = cardPos.x, cy = cardPos.y, W = window.innerWidth, H = window.innerHeight, cardW = 320, cardH = 360;
    let left = cx + 24, top = cy - cardH / 2;
    if (left + cardW > W - 20) left = cx - cardW - 24;
    if (left < 20) left = 20;
    if (top < 70) top = 70;
    if (top + cardH > H - 20) top = H - cardH - 20;
    return { position: 'fixed', left, top, '--card-scale': 1, opacity: 1 };
  }, [cardVisible, cardPos]);

  /* ---- subject change → reassign targets ---- */
  useEffect(() => {
    const s = stateRef.current;
    if (s.particles.length === 0) return;
    assignTargets(activeSubject, s.W, s.H, silhouetteTargetsRef.current, s.time);
    if (s.time > 30) s.ripples.push({ t: 0, color: activeSubject ? (subjects[activeSubject]?.accent ?? '#8ea2c8') : '#8ea2c8' });
  }, [activeSubject, assignTargets]);

  /* ---- persist on any vocabulary / character / mastery change ---- */
  useEffect(() => { saveState(); }, [extraTerms, customSubjects, masteredSet, backdropOpacities, saveState]);

  const toggleMaster = useCallback((id) => {
    const adding = !masteredRef.current.has(id);
    if (adding) {
      const s = stateRef.current;
      const p = s.particles.find(pp => pp.id === id);
      if (p) s.bursts.push({
        x: p._screenX ?? p.x, y: p._screenY ?? p.y,
        color: subjects[p.subject]?.accent ?? p.baseColor, t: 0, seed: Math.random() * Math.PI * 2,
      });
    }
    setMasteredSet(prev => { const next = new Set(prev); adding ? next.add(id) : next.delete(id); return next; });
  }, []);

  /* ---- upload image → open naming modal (no window.prompt → reliable) ---- */
  const handleUpload = useCallback((e) => {
    const file = e.target.files?.[0];
    if (e.target) e.target.value = ''; // allow re-selecting the same file later
    setUploadError('');
    if (!file) return;
    if (!file.type.startsWith('image/')) { setUploadError('请选择图片文件'); return; }
    const url = URL.createObjectURL(file);
    setUploadModal({ url, file, name: `角色 ${customSubjects.length + 1}` });
  }, [customSubjects.length]);

  const confirmUpload = useCallback(async () => {
    if (!uploadModal) return;
    const { url, file } = uploadModal;
    const name = (uploadModal.name || '角色').trim().slice(0, 10) || '角色';
    setUploadBusy(true); setUploadError('');
    try {
      const key = `custom_${Date.now()}`;
      const s = stateRef.current;
      // compact data URL so the character survives a refresh (blob URLs do not)
      const imageData = file ? await fileToDataURL(file) : url;
      const result = await processCharacterImage(imageData, s.particles.length + DUST_FILL);
      if (!result) { setUploadError('没能识别出主体，换一张主体更清晰的图（透明或纯色背景最佳）。'); setUploadBusy(false); return; }
      const { norm, cutout, palette, aspect } = result;
      const pal = palette || ['#9ec5ff', '#5a8de0', '#2c4a80', '#dce9ff'];
      customDataRef.current[key] = { norm, cutout, aspect, imageData, name };
      silhouetteTargetsRef.current[key] = fitNorm(norm, aspect, s.W, s.H);
      subjects[key] = { labelZh: name, labelEn: name, silhouette: imageData, palette: pal, accent: pal[0], custom: true };
      if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
      setCustomSubjects(list => [...list, key]);
      setActiveSubject(key);
      setUploadModal(null);
    } catch (err) {
      console.warn('upload failed', err);
      setUploadError('处理图片时出错了，换一张图再试。');
    } finally {
      setUploadBusy(false);
    }
  }, [uploadModal]);

  const cancelUpload = useCallback(() => {
    if (uploadModal?.url?.startsWith('blob:')) URL.revokeObjectURL(uploadModal.url);
    setUploadModal(null); setUploadError(''); setUploadBusy(false);
  }, [uploadModal]);

  const removeCustomSubject = useCallback((key) => {
    const sub = subjects[key];
    if (sub?.silhouette?.startsWith('blob:')) URL.revokeObjectURL(sub.silhouette);
    delete subjects[key];
    delete silhouetteTargetsRef.current[key];
    delete customDataRef.current[key];
    setBackdropOpacities(m => { const n = { ...m }; delete n[key]; return n; });
    setCustomSubjects(list => list.filter(k => k !== key));
    setActiveSubject(cur => (cur === key ? null : cur));
  }, []);

  /* ---- add a vocabulary word → spawn a particle on the (character) outline ---- */
  const openTermModal = useCallback(() => {
    const cur = activeSubjectRef.current;
    const defSubject = (cur && subjects[cur]) ? cur : (customSubjects[0] || Object.keys(subjects)[0] || '');
    setTermModal({ term: '', zh: '', phonetic: '', definition: '', scenario: '', difficulty: 2, subject: defSubject });
  }, [customSubjects]);

  const confirmAddTerm = useCallback(() => {
    const f = termModal;
    if (!f || !f.term.trim() || !f.subject || !subjects[f.subject]) return;
    const s = stateRef.current;
    const t = {
      id: `extra_${Date.now()}`,
      term: f.term.trim(),
      phonetic: f.phonetic.trim(),
      subject: f.subject,
      zh: f.zh.trim(),
      definition: f.definition.trim() || '（自定义词汇，暂无释义）',
      scenario: f.scenario.trim() || '自定义添加的术语。',
      difficulty: Number(f.difficulty) || 2,
      related: [],
    };
    setExtraTerms(list => { const next = [...list, t]; RUNTIME_TERMS = next; return next; });
    // spawn the particle and fly it to the outline
    const idx = s.particles.length;
    s.particles.push(makeTermParticle(t, s.W, s.H, idx));
    // if added to a non-active subject, jump there so the user sees it land on the outline
    if (f.subject !== activeSubjectRef.current && subjects[f.subject]?.custom) setActiveSubject(f.subject);
    else assignTargets(activeSubjectRef.current, s.W, s.H, silhouetteTargetsRef.current, s.time);
    // confirmation card near centre (the particle spawns there and flies to the outline)
    setPinnedTerm(t); setPinnedPos({ x: s.W / 2, y: s.H / 2 });
    setTermModal(null);
  }, [termModal, assignTargets]);

  /* ---- delete a vocabulary word (and its particle) ---- */
  const deleteTerm = useCallback((id) => {
    const s = stateRef.current;
    s.particles = s.particles.filter(p => p.id !== id);
    s.hoveredIdx = -1; s.prevHover = -1; s.particleMap = null; // force rebuild
    focusIdxRef.current = -1; setFocusIdx(-1);
    setExtraTerms(list => { const next = list.filter(t => t.id !== id); RUNTIME_TERMS = next; return next; });
    setMasteredSet(prev => { if (!prev.has(id)) return prev; const n = new Set(prev); n.delete(id); return n; });
    setPinnedTerm(pt => (pt?.id === id ? null : pt));
    setHoveredTerm(ht => (ht?.id === id ? null : ht));
    setCardVisible(false);
    assignTargets(activeSubjectRef.current, s.W, s.H, silhouetteTargetsRef.current, s.time);
  }, [assignTargets]);

  /* ---- deletion safety: open a confirm dialog before removing anything ---- */
  const requestDeleteTerm = useCallback((id) => {
    const t = terms.concat(RUNTIME_TERMS).find(x => x.id === id);
    setConfirmModal({ kind: 'term', id, name: t?.term || '该词汇' });
  }, []);
  const requestDeleteCharacter = useCallback((key, name) => {
    setConfirmModal({ kind: 'character', id: key, name: name || subjects[key]?.labelZh || '该角色' });
  }, []);
  const cancelConfirm = useCallback(() => setConfirmModal(null), []);
  const performConfirm = useCallback(() => {
    if (!confirmModal) return;
    if (confirmModal.kind === 'term') deleteTerm(confirmModal.id);
    else removeCustomSubject(confirmModal.id);
    setConfirmModal(null);
  }, [confirmModal, deleteTerm, removeCustomSubject]);

  // list + progress are scoped to the active character (or全部 when in 星海 view)
  const listTerms = activeSubject
    ? terms.concat(extraTerms).filter(t => t.subject === activeSubject)
    : terms.concat(extraTerms);
  const totalCount = listTerms.length;
  const masteredCount = listTerms.reduce((n, t) => n + (masteredSet.has(t.id) ? 1 : 0), 0);
  const progressPct = totalCount > 0 ? Math.round((masteredCount / totalCount) * 100) : 0;
  const accentNow = activeSubject ? subjects[activeSubject]?.accent : '#8ea2c8';
  const handleCardEnter = useCallback(() => clearTimeout(hoverTimerRef.current), []);

  return (
    <div className="app-root" style={{ '--ui-accent': accentNow }} onMouseMove={handleMouseMove} onMouseLeave={handleMouseLeave}>
      <canvas ref={canvasRef} className="particle-canvas" onClick={handleCanvasClick} />

      {intro && (
        <div className="intro-overlay" aria-hidden="true">
          <div className="intro-inner">
            <span className="intro-kicker">KOTODAMA · PARTICLES</span>
            <h1 className="intro-title">言灵粒子</h1>
            <span className="intro-sub">每一个词，都是一颗星</span>
          </div>
        </div>
      )}

      <header className="top-bar">
        <h1 className="app-title">言灵粒子<span className="app-subtitle">Kotodama</span></h1>
        <nav className="subject-chips">
          <button className={`chip ${activeSubject === null ? 'chip-active' : ''}`}
            style={{ '--chip-accent': '#8ea2c8' }}
            onClick={() => setActiveSubject(null)}>星海</button>
          {Object.entries(subjects).map(([key, sub]) => (
            <span key={key} className={`chip-wrap ${sub.custom ? 'is-custom' : ''}`}>
              <button
                className={`chip ${activeSubject === key ? 'chip-active' : ''} ${sub.custom ? 'chip-custom' : ''}`}
                style={{ '--chip-accent': sub.accent, borderColor: activeSubject === key ? sub.accent : 'transparent' }}
                onClick={() => setActiveSubject(activeSubject === key ? null : key)}>
                {sub.custom && <span className="chip-dot" style={{ background: sub.accent }} />}
                {sub.labelZh}
              </button>
              {sub.custom && (
                <button className="chip-remove" title="移除该角色"
                  onClick={(e) => { e.stopPropagation(); requestDeleteCharacter(key, sub.labelZh); }}>×</button>
              )}
            </span>
          ))}
          {/* label+for triggers the native picker reliably (no JS .click / no window.prompt) */}
          <label className="chip chip-upload" htmlFor="char-upload-input" title="上传一张角色图片，自动生成一个新学科">
            {uploadBusy ? '处理中…' : '＋ 上传角色'}
          </label>
          <input id="char-upload-input" type="file" accept="image/*" onChange={handleUpload}
            style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }} />
          <button className="chip chip-add" onClick={openTermModal} title="添加一个词汇，粒子会落到角色轮廓上">
            ＋ 添加词汇
          </button>
        </nav>
        <div className="top-bar-right">
          {activeSubject && subjects[activeSubject]?.custom && (
            <label className="backdrop-slider" title={`「${subjects[activeSubject].labelZh}」背景图浓淡(每个角色独立)`}>
              <span>背景</span>
              <input type="range" min="0" max="0.9" step="0.02"
                value={backdropOpacities[activeSubject] ?? DEFAULT_BACKDROP}
                onChange={e => setBackdropOpacities(m => ({ ...m, [activeSubject]: Number(e.target.value) }))} />
              <span className="backdrop-val">{Math.round((backdropOpacities[activeSubject] ?? DEFAULT_BACKDROP) * 100)}%</span>
            </label>
          )}
          <div className="progress-wrap" title={`已掌握 ${masteredCount}/${totalCount}`}>
            <div className="progress-fill" style={{ width: `${progressPct}%`, background: `linear-gradient(90deg, ${accentNow}66, ${accentNow}cc)` }} />
            <span className="progress-label">★ {masteredCount}/{totalCount}</span>
          </div>
          <input className="search-input" type="text" placeholder="搜索术语…" value={query}
            onChange={e => setQuery(e.target.value)} onKeyDown={e => e.key === 'Escape' && setQuery('')} />
          <button className="motion-toggle" onClick={() => setReducedMotion(v => !v)}
            title={reducedMotion ? '开启动效' : '减弱动效'} aria-pressed={reducedMotion}>
            {reducedMotion ? '动效 关' : '动效 开'}
          </button>
        </div>
      </header>

      {hoveredTerm && !pinnedTerm && (
        <div onMouseEnter={handleCardEnter}>
          <TermCard term={hoveredTerm} style={cardStyle} isMastered={masteredSet.has(hoveredTerm.id)} onToggleMaster={toggleMaster} onDelete={requestDeleteTerm} />
        </div>
      )}
      {pinnedTerm && (
        <TermCard term={pinnedTerm}
          style={{ position: 'fixed', left: Math.min(Math.max(20, pinnedPos.x + 24), window.innerWidth - 340), top: Math.min(Math.max(70, pinnedPos.y - 180), window.innerHeight - 380), '--card-scale': 1, opacity: 1, pointerEvents: 'auto' }}
          isMastered={masteredSet.has(pinnedTerm.id)} onToggleMaster={toggleMaster} onDelete={requestDeleteTerm} />
      )}

      <div className="bottom-actions">
        <button className={`list-toggle ai-launch ${aiOpen ? 'active' : ''}`} onClick={() => setAiOpen(v => !v)}
          title="AI 助手:讲解术语 · 总结词汇 · 出题 · 自由问答">
          ✦ AI 助手
        </button>
        <button className="list-toggle" onClick={() => { setShowList(v => !v); setPinnedTerm(null); }}
          title={showList ? '星海视图' : '列表视图'}>
          {showList ? '✦ 星海' : '☰ 列表'}
        </button>
      </div>

      <AiAssistant
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        contextTerms={listTerms}
        subjectLabel={activeSubject ? (subjects[activeSubject]?.labelZh ?? '当前角色') : '全部'}
        pinnedTerm={pinnedTerm}
        accent={accentNow}
      />

      {/* delete confirmation */}
      {confirmModal && (
        <div className="modal-overlay" onClick={cancelConfirm}>
          <div className="modal modal-confirm" onClick={e => e.stopPropagation()}>
            <h3 className="modal-title">确认删除</h3>
            <p className="confirm-text">
              {confirmModal.kind === 'character'
                ? <>确定要删除角色 <b>「{confirmModal.name}」</b> 吗?该角色下的轮廓会一并移除,此操作不可撤销。</>
                : <>确定要删除词汇 <b>「{confirmModal.name}」</b> 吗?它的粒子会从星海中消失,此操作不可撤销。</>}
            </p>
            <div className="modal-actions">
              <button className="modal-btn ghost" onClick={cancelConfirm}>取消</button>
              <button className="modal-btn danger" onClick={performConfirm} autoFocus>删除</button>
            </div>
          </div>
        </div>
      )}

      {showList && (
        <div className="list-overlay" onClick={() => setShowList(false)}>
          <div className="list-panel" onClick={e => e.stopPropagation()}>
            <h2 className="list-title">
              术语列表
              {activeSubject && subjects[activeSubject] ? <span className="list-scope">· {subjects[activeSubject].labelZh}</span> : <span className="list-scope">· 全部</span>}
              <span className="list-count">{listTerms.length}</span>
            </h2>
            <div className="list-table-wrap">
              <table className="list-table">
                <thead><tr><th>术语</th><th>中文</th><th>角色</th><th>难度</th><th>状态</th><th></th></tr></thead>
                <tbody>
                  {listTerms.map(t => {
                    const sub = subjects[t.subject];
                    const canDelete = typeof t.id === 'string' && t.id.startsWith('extra_');
                    return (
                      <tr key={t.id} className={masteredSet.has(t.id) ? 'row-mastered' : ''}
                        onClick={() => {
                          setShowList(false); setPinnedTerm(t);
                          const p = stateRef.current.particles.find(pp => pp.id === t.id);
                          if (p) setPinnedPos({ x: p._screenX ?? p.x, y: p._screenY ?? p.y });
                        }}>
                        <td className="td-term">{t.term}</td>
                        <td className="td-zh">{t.zh}</td>
                        <td><span className="td-subject" style={{ color: sub?.accent }}>{sub?.labelZh ?? '—'}</span></td>
                        <td>{'●'.repeat(t.difficulty ?? 2)}</td>
                        <td>{masteredSet.has(t.id) ? '★' : '○'}</td>
                        <td className="td-action">
                          {canDelete && (
                            <button className="row-delete" title="删除该词汇"
                              onClick={(e) => { e.stopPropagation(); requestDeleteTerm(t.id); }}>×</button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {listTerms.length === 0 && (
                    <tr><td colSpan={6} className="list-empty">
                      {activeSubject ? '这个角色还没有词汇。点「＋ 添加词汇」给它加词。' : '还没有词汇。先上传一个角色，再点「＋ 添加词汇」。'}
                    </td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* upload naming modal */}
      {uploadModal && (
        <div className="modal-overlay" onClick={cancelUpload}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <h3 className="modal-title">新增角色学科</h3>
            <div className="modal-preview">
              <img src={uploadModal.url} alt="预览" />
            </div>
            <label className="modal-field">
              <span>名称</span>
              <input type="text" value={uploadModal.name} maxLength={10} autoFocus
                onChange={e => setUploadModal(m => ({ ...m, name: e.target.value }))}
                onKeyDown={e => { if (e.key === 'Enter') confirmUpload(); if (e.key === 'Escape') cancelUpload(); }} />
            </label>
            {uploadError && <p className="modal-error">{uploadError}</p>}
            <p className="modal-hint">透明背景或纯色背景的图效果最好；粒子会按真实颜色重组成这个角色。</p>
            <div className="modal-actions">
              <button className="modal-btn ghost" onClick={cancelUpload} disabled={uploadBusy}>取消</button>
              <button className="modal-btn primary" onClick={confirmUpload} disabled={uploadBusy}>
                {uploadBusy ? '生成中…' : '生成'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* add-vocabulary modal */}
      {termModal && (
        <div className="modal-overlay" onClick={() => setTermModal(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <h3 className="modal-title">添加词汇</h3>
            {Object.keys(subjects).length === 0 ? (
              <p className="modal-hint">还没有角色。请先点「＋ 上传角色」上传一张图，词汇会落到该角色的轮廓上。</p>
            ) : (
              <label className="modal-field">
                <span>归属哪个角色</span>
                <select value={termModal.subject} onChange={e => setTermModal(m => ({ ...m, subject: e.target.value }))}>
                  {Object.entries(subjects).map(([k, sub]) => (
                    <option key={k} value={k}>{sub.labelZh}</option>
                  ))}
                </select>
              </label>
            )}
            <label className="modal-field">
              <span>英文术语 *</span>
              <input type="text" value={termModal.term} autoFocus placeholder="e.g. Photosynthesis"
                onChange={e => setTermModal(m => ({ ...m, term: e.target.value }))}
                onKeyDown={e => { if (e.key === 'Enter') confirmAddTerm(); if (e.key === 'Escape') setTermModal(null); }} />
            </label>
            <div className="modal-row">
              <label className="modal-field"><span>中文</span>
                <input type="text" value={termModal.zh} placeholder="光合作用"
                  onChange={e => setTermModal(m => ({ ...m, zh: e.target.value }))} /></label>
              <label className="modal-field modal-field-sm"><span>难度</span>
                <select value={termModal.difficulty} onChange={e => setTermModal(m => ({ ...m, difficulty: Number(e.target.value) }))}>
                  <option value={1}>1</option><option value={2}>2</option><option value={3}>3</option>
                </select></label>
            </div>
            <label className="modal-field"><span>音标</span>
              <input type="text" value={termModal.phonetic} placeholder="/ˌfoʊtəˈsɪnθəsɪs/"
                onChange={e => setTermModal(m => ({ ...m, phonetic: e.target.value }))} /></label>
            <label className="modal-field"><span>释义</span>
              <textarea rows={2} value={termModal.definition} placeholder="中文释义（可留空）"
                onChange={e => setTermModal(m => ({ ...m, definition: e.target.value }))} /></label>
            <label className="modal-field"><span>使用场景</span>
              <textarea rows={2} value={termModal.scenario} placeholder="使用场景（可留空）"
                onChange={e => setTermModal(m => ({ ...m, scenario: e.target.value }))} /></label>
            <div className="modal-actions">
              <button className="modal-btn ghost" onClick={() => setTermModal(null)}>取消</button>
              <button className="modal-btn primary" onClick={confirmAddTerm}
                disabled={!termModal.term.trim() || !termModal.subject || !subjects[termModal.subject]}>添加</button>
            </div>
          </div>
        </div>
      )}

      <style>{`
        .app-root { width: 100vw; height: 100vh; position: relative; background: #05070f; overflow: hidden;
          font-family: "Fraunces", "Noto Serif SC", "Source Han Serif SC", serif; }
        .particle-canvas { display: block; position: absolute; inset: 0; cursor: crosshair; }

        .top-bar { position: fixed; top: 0; left: 0; right: 0; z-index: 10; display: flex; align-items: center;
          justify-content: space-between; flex-wrap: wrap; gap: 10px; padding: 16px 26px;
          background: linear-gradient(180deg, #05070fdd 0%, #05070f00 100%); pointer-events: none; }
        .top-bar > * { pointer-events: auto; }
        .app-title { font-family: "Fraunces", "Noto Serif SC", serif; font-size: 1.25rem; font-weight: 600; letter-spacing: 0.06em;
          display: flex; align-items: baseline; gap: 8px;
          background: linear-gradient(115deg, #f2f5fe 30%, color-mix(in srgb, var(--ui-accent, #8ea2c8) 75%, #fff) 85%);
          -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent;
          filter: drop-shadow(0 0 16px color-mix(in srgb, var(--ui-accent, #8ea2c8) 30%, transparent));
          transition: filter 600ms ease; }
        .app-subtitle { font-family: "Space Mono", monospace; font-size: 0.66rem; font-weight: 400; opacity: 0.45;
          letter-spacing: 0.26em; text-transform: uppercase; }

        /* intro sequence */
        .intro-overlay { position: fixed; inset: 0; z-index: 80; display: flex; align-items: center; justify-content: center;
          pointer-events: none; background: radial-gradient(ellipse at center, rgba(5,7,15,0.25) 0%, rgba(5,7,15,0.7) 100%);
          animation: introFade 3s ease forwards; }
        .intro-inner { display: flex; flex-direction: column; align-items: center; gap: 14px; }
        .intro-kicker { font-family: "Space Mono", monospace; font-size: 0.68rem; letter-spacing: 0.55em; color: #8ea2c8;
          text-indent: 0.55em; opacity: 0; animation: introRise 900ms cubic-bezier(.22,1,.36,1) 150ms forwards; }
        .intro-title { font-family: "Fraunces", "Noto Serif SC", serif; font-size: clamp(3rem, 9vw, 5.5rem); font-weight: 600;
          letter-spacing: 0.18em; text-indent: 0.18em; line-height: 1;
          background: linear-gradient(180deg, #ffffff 20%, #9eb4dd 90%);
          -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent;
          filter: drop-shadow(0 0 36px rgba(140,170,225,0.45));
          opacity: 0; animation: introRise 1100ms cubic-bezier(.22,1,.36,1) 350ms forwards; }
        .intro-sub { font-family: "Noto Serif SC", serif; font-size: 0.85rem; letter-spacing: 0.4em; text-indent: 0.4em;
          color: #aebfd9; opacity: 0; animation: introRise 900ms cubic-bezier(.22,1,.36,1) 650ms forwards; }
        @keyframes introRise { from { opacity: 0; transform: translateY(18px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes introFade { 0%, 70% { opacity: 1; } 100% { opacity: 0; } }

        .subject-chips { display: flex; gap: 8px; flex-wrap: wrap; }
        .chip { font-family: "Fraunces", serif; font-size: 0.74rem; font-weight: 500; padding: 6px 16px; border-radius: 18px;
          border: 1.5px solid rgba(255,255,255,0.08); background: rgba(255,255,255,0.025); color: #8595ab; cursor: pointer;
          transition: all 220ms cubic-bezier(.22,1,.36,1); letter-spacing: 0.06em; }
        .chip:hover { background: rgba(255,255,255,0.07); color: #d6e0f0; border-color: rgba(255,255,255,0.2);
          transform: translateY(-1px); }
        .chip-active { color: #f4f7ff; border-color: var(--chip-accent) !important;
          background: linear-gradient(160deg,
            color-mix(in srgb, var(--chip-accent) 24%, transparent),
            color-mix(in srgb, var(--chip-accent) 8%, transparent));
          box-shadow: 0 0 18px color-mix(in srgb, var(--chip-accent) 40%, transparent),
            inset 0 1px 0 color-mix(in srgb, var(--chip-accent) 35%, transparent);
          text-shadow: 0 0 10px color-mix(in srgb, var(--chip-accent) 60%, transparent); }

        .chip-wrap { position: relative; display: inline-flex; }
        .chip-custom { display: inline-flex; align-items: center; gap: 6px; padding-right: 22px; }
        .chip-dot { width: 7px; height: 7px; border-radius: 50%; box-shadow: 0 0 8px currentColor; }
        .chip-remove { position: absolute; right: 5px; top: 50%; transform: translateY(-50%);
          width: 15px; height: 15px; line-height: 13px; text-align: center; border-radius: 50%;
          border: none; background: rgba(255,255,255,0.08); color: #aab6c8; font-size: 0.7rem; cursor: pointer;
          padding: 0; transition: all 150ms; }
        .chip-remove:hover { background: rgba(255,120,120,0.3); color: #fff; }
        .chip-upload, .chip-add { border-style: dashed; border-color: rgba(255,255,255,0.22); color: #9fb0c6;
          display: inline-flex; align-items: center; }
        .chip-upload:hover, .chip-add:hover { background: rgba(255,255,255,0.08); color: #e0e8f4; border-color: rgba(255,255,255,0.4); }
        .chip-upload { cursor: pointer; }

        .backdrop-slider { display: flex; align-items: center; gap: 7px; font-size: 0.68rem; color: #8595ab;
          letter-spacing: 0.05em; padding: 0 4px; }
        .backdrop-slider input[type=range] { width: 80px; accent-color: #8ea2c8; cursor: pointer; }
        .backdrop-val { min-width: 30px; text-align: right; color: #aab8cc; font-variant-numeric: tabular-nums; }

        .modal-btn.danger { background: rgba(255,90,90,0.16); border-color: rgba(255,120,120,0.55); color: #ffb3b3; }
        .modal-btn.danger:hover { background: rgba(255,90,90,0.3); color: #fff; }
        .modal-confirm { max-width: 380px; }
        .confirm-text { font-size: 0.88rem; line-height: 1.65; color: #c2cee0; margin-bottom: 18px; }
        .confirm-text b { color: #eef2fb; }

        /* modals */
        .modal-overlay { position: fixed; inset: 0; z-index: 60; background: rgba(5,7,15,0.82); backdrop-filter: blur(14px);
          display: flex; align-items: center; justify-content: center; padding: 32px; animation: fadeIn 180ms ease; }
        .modal { width: 100%; max-width: 420px; max-height: 88vh; overflow-y: auto; background: rgba(14,20,36,0.96);
          border: 1px solid rgba(255,255,255,0.1); border-radius: 18px; padding: 22px 24px; color: #d0d8e8;
          box-shadow: 0 28px 80px rgba(0,0,0,0.6), 0 0 60px rgba(60,90,150,0.12);
          animation: cardIn 220ms cubic-bezier(.22,1,.36,1); }
        .modal-title { font-family: "Fraunces", serif; font-size: 1.15rem; font-weight: 600; color: #eef2fb; margin-bottom: 16px; }
        .modal-preview { display: flex; justify-content: center; margin-bottom: 16px; }
        .modal-preview img { max-height: 150px; max-width: 100%; border-radius: 10px; border: 1px solid rgba(255,255,255,0.1);
          background: rgba(255,255,255,0.03); }
        .modal-field { display: flex; flex-direction: column; gap: 5px; margin-bottom: 12px; }
        .modal-field > span { font-size: 0.66rem; text-transform: uppercase; letter-spacing: 0.08em; color: #6b7d92; }
        .modal-field input, .modal-field select, .modal-field textarea {
          font-family: inherit; font-size: 0.85rem; padding: 8px 11px; border-radius: 9px;
          border: 1.5px solid rgba(255,255,255,0.1); background: rgba(255,255,255,0.04); color: #e2e9f4; outline: none;
          transition: border-color 160ms; resize: vertical; }
        .modal-field input:focus, .modal-field select:focus, .modal-field textarea:focus { border-color: rgba(140,162,200,0.6); }
        .modal-field select option { background: #0e1424; }
        .modal-row { display: flex; gap: 12px; }
        .modal-row .modal-field { flex: 1; }
        .modal-field-sm { flex: 0 0 70px !important; }
        .modal-error { font-size: 0.76rem; color: #ff9a9a; margin: -2px 0 10px; }
        .modal-hint { font-size: 0.72rem; color: #6b7d92; line-height: 1.5; margin-bottom: 16px; }
        .modal-actions { display: flex; gap: 10px; justify-content: flex-end; margin-top: 6px; }
        .modal-btn { font-family: "Fraunces", serif; font-size: 0.82rem; font-weight: 500; padding: 8px 20px; border-radius: 10px;
          cursor: pointer; border: 1.5px solid transparent; transition: all 160ms; }
        .modal-btn.ghost { background: rgba(255,255,255,0.04); border-color: rgba(255,255,255,0.12); color: #9fb0c6; }
        .modal-btn.ghost:hover { background: rgba(255,255,255,0.09); color: #e0e8f4; }
        .modal-btn.primary { background: rgba(140,162,200,0.22); border-color: rgba(140,162,200,0.6); color: #eaf1ff; }
        .modal-btn.primary:hover:not(:disabled) { background: rgba(140,162,200,0.34); }
        .modal-btn:disabled { opacity: 0.45; cursor: not-allowed; }

        .top-bar-right { display: flex; align-items: center; gap: 10px; }
        .search-input { font-family: "Fraunces", serif; font-size: 0.78rem; padding: 6px 15px; border-radius: 18px;
          border: 1.5px solid rgba(255,255,255,0.08); background: rgba(255,255,255,0.035); color: #d6dded; outline: none;
          width: 150px; transition: all 220ms ease; letter-spacing: 0.03em; }
        .search-input::placeholder { color: #50637a; }
        .search-input:focus { border-color: color-mix(in srgb, var(--ui-accent, #8ea2c8) 55%, transparent);
          background: rgba(255,255,255,0.07); width: 210px;
          box-shadow: 0 0 16px color-mix(in srgb, var(--ui-accent, #8ea2c8) 22%, transparent); }
        .motion-toggle { font-family: "Fraunces", serif; font-size: 0.7rem; font-weight: 500; padding: 5px 13px; border-radius: 16px;
          border: 1px solid rgba(255,255,255,0.12); background: rgba(255,255,255,0.035); color: #8595ab; cursor: pointer;
          transition: all 180ms; letter-spacing: 0.05em; }
        .motion-toggle:hover { background: rgba(255,255,255,0.1); color: #d6e0f0; }
        .motion-toggle[aria-pressed="true"] { color: #5f7088; }

        .term-card { z-index: 20; width: 300px; max-height: 380px; overflow-y: auto; background: rgba(13,19,35,0.82);
          backdrop-filter: blur(22px) saturate(140%); border-radius: 16px;
          border: 1px solid color-mix(in srgb, var(--card-accent, #8ea2c8) 30%, rgba(255,255,255,0.08));
          border-top: 1px solid color-mix(in srgb, var(--card-accent, #8ea2c8) 55%, rgba(255,255,255,0.2));
          padding: 18px 20px; color: #d0d8e8;
          box-shadow: 0 12px 50px rgba(0,0,0,0.6), 0 0 0 1px rgba(255,255,255,0.04) inset,
            0 0 50px color-mix(in srgb, var(--card-accent, #5a7aa8) 18%, transparent);
          transform: scale(var(--card-scale, 1)); transform-origin: left center;
          transition: transform 200ms cubic-bezier(.22,1,.36,1), opacity 200ms ease-out;
          animation: cardIn 240ms cubic-bezier(.22,1,.36,1); pointer-events: auto; }
        @keyframes cardIn { from { opacity: 0; transform: scale(0.94) translateY(6px); } to { opacity: 1; transform: scale(1) translateY(0); } }
        .term-card::-webkit-scrollbar { width: 4px; }
        .term-card::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.12); border-radius: 2px; }
        .card-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 11px; }
        .card-subject-tag { font-size: 0.7rem; font-weight: 600; letter-spacing: 0.08em; padding: 3px 11px; border-radius: 20px;
          border: 1px solid; }
        .card-difficulty { font-size: 0.55rem; letter-spacing: 0.15em; opacity: 0.5; }
        .card-term-en { font-family: "Fraunces", serif; font-size: 1.6rem; font-weight: 600; line-height: 1.12;
          margin-bottom: 5px; letter-spacing: -0.01em;
          background: linear-gradient(120deg, #f5f8ff 45%, color-mix(in srgb, var(--card-accent, #8ea2c8) 80%, #fff) 100%);
          -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent; }
        .card-phonetic { font-family: "Space Mono", monospace; font-size: 0.72rem; color: #7a8ea0; margin-bottom: 8px;
          display: flex; align-items: center; gap: 8px; letter-spacing: 0.02em; }
        .speak-btn { background: none; border: 1px solid rgba(255,255,255,0.12); border-radius: 50%; width: 26px; height: 26px;
          display: flex; align-items: center; justify-content: center; cursor: pointer; font-size: 0.75rem; transition: background 150ms; }
        .speak-btn:hover { background: rgba(255,255,255,0.12); }
        .card-zh { font-family: "Noto Serif SC", serif; font-size: 1.1rem; font-weight: 600; color: #cad9ea; margin-bottom: 11px; }
        .card-definition { font-size: 0.83rem; line-height: 1.6; color: #9fb2c4; margin-bottom: 11px; }
        .card-scenario { font-size: 0.78rem; line-height: 1.55; color: #8497a9; margin-bottom: 11px; padding: 9px 11px;
          background: rgba(255,255,255,0.025); border-radius: 9px; border-left: 2px solid rgba(255,255,255,0.08); }
        .card-label { display: block; font-size: 0.62rem; text-transform: uppercase; letter-spacing: 0.1em; color: #50637a; margin-bottom: 4px; }
        .related-chips { display: flex; flex-wrap: wrap; gap: 5px; }
        .related-chip { font-size: 0.7rem; padding: 3px 11px; border: 1px solid rgba(255,255,255,0.14); border-radius: 12px; color: #8595ab; }
        .master-btn { display: block; width: 100%; margin-top: 15px; padding: 9px 0; border-radius: 11px;
          border: 1.5px solid rgba(255,255,255,0.1); background: rgba(255,255,255,0.03); color: #8497a9; cursor: pointer;
          font-family: "Fraunces", serif; font-size: 0.8rem; font-weight: 500; letter-spacing: 0.05em; transition: all 200ms ease; }
        .master-btn:hover { background: rgba(255,255,255,0.08); color: #cad9ea; }
        .master-btn.mastered { font-weight: 600; }
        .card-btn-row { display: flex; gap: 8px; margin-top: 15px; }
        .card-btn-row .master-btn { margin-top: 0; flex: 1; }
        .delete-btn { padding: 9px 14px; border-radius: 11px; border: 1.5px solid rgba(255,120,120,0.3);
          background: rgba(255,90,90,0.08); color: #e89696; cursor: pointer; font-family: "Fraunces", serif;
          font-size: 0.78rem; font-weight: 500; white-space: nowrap; transition: all 180ms; }
        .delete-btn:hover { background: rgba(255,90,90,0.18); color: #ffb3b3; border-color: rgba(255,120,120,0.55); }
        .td-action { width: 28px; text-align: center; }
        .row-delete { width: 20px; height: 20px; line-height: 17px; border-radius: 50%; border: none;
          background: rgba(255,255,255,0.06); color: #93a3b8; font-size: 0.85rem; cursor: pointer; padding: 0; transition: all 150ms; }
        .row-delete:hover { background: rgba(255,90,90,0.28); color: #fff; }
        .list-empty { text-align: center; color: #6b7d92; padding: 36px 12px !important; font-size: 0.85rem; }

        .progress-wrap { position: relative; width: 100px; height: 24px; border-radius: 12px; background: rgba(255,255,255,0.05);
          border: 1px solid rgba(255,255,255,0.07); overflow: hidden; }
        .progress-fill { height: 100%; border-radius: 12px; position: relative; overflow: hidden;
          transition: width 500ms cubic-bezier(.22,1,.36,1), background 300ms; }
        .progress-fill::after { content: ''; position: absolute; inset: 0;
          background: linear-gradient(105deg, transparent 30%, rgba(255,255,255,0.35) 50%, transparent 70%);
          background-size: 200% 100%; animation: shimmer 2.8s ease-in-out infinite; }
        @keyframes shimmer { 0% { background-position: 160% 0; } 100% { background-position: -60% 0; } }
        .progress-label { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
          font-size: 0.62rem; font-weight: 500; color: #c0ccdf; letter-spacing: 0.04em; text-shadow: 0 1px 3px rgba(0,0,0,0.6); }

        .bottom-actions { position: fixed; bottom: 22px; right: 22px; z-index: 30; display: flex; gap: 8px; }
        .list-toggle { font-family: "Fraunces", serif;
          font-size: 0.74rem; font-weight: 500; padding: 7px 16px; border-radius: 18px; border: 1px solid rgba(255,255,255,0.12);
          background: rgba(13,19,35,0.8); backdrop-filter: blur(14px); color: #8595ab; cursor: pointer; letter-spacing: 0.05em;
          transition: all 200ms; }
        .list-toggle:hover { background: rgba(255,255,255,0.08); color: #d6e0f0;
          border-color: color-mix(in srgb, var(--ui-accent, #8ea2c8) 50%, transparent);
          box-shadow: 0 0 14px color-mix(in srgb, var(--ui-accent, #8ea2c8) 20%, transparent); transform: translateY(-1px); }
        .ai-launch.active { color: #eaf1ff; border-color: rgba(140,162,200,0.6); background: rgba(140,162,200,0.18); }

        .list-overlay { position: fixed; inset: 0; z-index: 50; background: rgba(5,7,15,0.9); backdrop-filter: blur(18px);
          display: flex; align-items: center; justify-content: center; padding: 40px; animation: fadeIn 200ms ease; }
        @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
        .list-panel { width: 100%; max-width: 820px; max-height: 85vh; background: #0c1222; border: 1px solid rgba(255,255,255,0.09);
          border-radius: 18px; overflow: hidden; display: flex; flex-direction: column; box-shadow: 0 30px 90px rgba(0,0,0,0.6); }
        .list-title { font-family: "Fraunces", serif; font-size: 1.15rem; font-weight: 600; padding: 22px 26px 14px; color: #eef2fb;
          display: flex; align-items: baseline; gap: 10px; }
        .list-count { font-size: 0.75rem; color: #5f7088; font-weight: 400; }
        .list-scope { font-size: 0.85rem; color: #9fb0c6; font-weight: 500; }
        .list-table-wrap { overflow-y: auto; flex: 1; padding: 0 22px 22px; }
        .list-table { width: 100%; border-collapse: collapse; font-size: 0.82rem; }
        .list-table th { text-align: left; padding: 10px 12px; font-size: 0.65rem; text-transform: uppercase; letter-spacing: 0.1em;
          color: #50637a; border-bottom: 1px solid rgba(255,255,255,0.07); font-weight: 500; position: sticky; top: 0; background: #0c1222; }
        .list-table td { padding: 10px 12px; border-bottom: 1px solid rgba(255,255,255,0.03); color: #8595ab; }
        .list-table tr { cursor: pointer; transition: background 150ms; }
        .list-table tr:hover { background: rgba(255,255,255,0.04); }
        .row-mastered { background: rgba(255,255,255,0.02); }
        .td-term { font-family: "Fraunces", serif; font-weight: 500; color: #d6dded; }
        .td-zh { color: #aebfd0; }
        .td-subject { font-size: 0.72rem; font-weight: 600; }

        @media (max-width: 640px) {
          .app-subtitle { display: none; }
          .progress-wrap { width: 76px; }
          .search-input { width: 110px; }
          .search-input:focus { width: 140px; }
        }
      `}</style>
    </div>
  );
}
