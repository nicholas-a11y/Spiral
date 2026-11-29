'use strict';
// ===== Spiral geometry engine =====
// All geometry is in millimetres, built in maths coordinates (y up, positive angle = counter-clockwise).
// Output primitives: L (line), C (cubic Bézier), A (circular arc). No polyline sampling.
const TAU = Math.PI * 2;
const MAX_GEOMETRY_SEGMENTS = 100000;
const MAX_TURNS = 999;
const MAX_COORDINATE_MM = 1000000;

class GeometryLimitError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'GeometryLimitError';
    this.code = code;
  }
}

// ---------- Bézier helpers ----------
function bez(b, u) {
  const v = 1 - u, a = v * v * v, c = 3 * v * v * u, d = 3 * v * u * u, e = u * u * u;
  return [a * b[0][0] + c * b[1][0] + d * b[2][0] + e * b[3][0],
          a * b[0][1] + c * b[1][1] + d * b[2][1] + e * b[3][1]];
}
function bezD(b, u) {
  const v = 1 - u;
  return [3 * v * v * (b[1][0] - b[0][0]) + 6 * v * u * (b[2][0] - b[1][0]) + 3 * u * u * (b[3][0] - b[2][0]),
          3 * v * v * (b[1][1] - b[0][1]) + 6 * v * u * (b[2][1] - b[1][1]) + 3 * u * u * (b[3][1] - b[2][1])];
}

// Fit cubic Béziers to a parametric curve P(t) with exact derivative dP(t).
// Each segment keeps the true tangent at both ends (smooth joins); handle lengths are
// least-squares optimised, and segments are split until the measured deviation is under tol.
function fitCurve(P, dP, breaks, tol) {
  const segs = [];
  let maxErr = 0;
  const ERR_U = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
  if (!Number.isFinite(tol) || tol <= 0) throw new RangeError('Curve accuracy must be positive.');
  if (breaks.length < 2) throw new RangeError('A curve needs at least two parameter breaks.');

  function checkPoint(q) {
    if (!Number.isFinite(q[0]) || !Number.isFinite(q[1]) ||
        Math.max(Math.abs(q[0]), Math.abs(q[1])) > MAX_COORDINATE_MM) {
      throw new GeometryLimitError('This spiral is too large to calculate. Reduce its size or number of turns.', 'tooLarge');
    }
  }

  for (const t of breaks) checkPoint(P(t));

  function deviation(b, t0, t1) {
    let m = 0;
    for (const u of ERR_U) {
      const q = P(t0 + (t1 - t0) * u);
      checkPoint(q);
      let v = u;
      for (let i = 0; i < 6; i++) {
        const B = bez(b, v), D = bezD(b, v);
        const den = D[0] * D[0] + D[1] * D[1];
        if (den < 1e-20) break;
        v -= ((B[0] - q[0]) * D[0] + (B[1] - q[1]) * D[1]) / den;
        v = Math.min(1, Math.max(0, v));
      }
      const B = bez(b, v);
      m = Math.max(m, Math.hypot(B[0] - q[0], B[1] - q[1]));
    }
    return m;
  }

  function candidates(t0, t1) {
    const h = t1 - t0, p0 = P(t0), p3 = P(t1), d0 = dP(t0), d1 = dP(t1);
    const out = [[p0, [p0[0] + d0[0] * h / 3, p0[1] + d0[1] * h / 3],
                      [p3[0] - d1[0] * h / 3, p3[1] - d1[1] * h / 3], p3]];
    const n0 = Math.hypot(d0[0], d0[1]), n1 = Math.hypot(d1[0], d1[1]);
    if (n0 > 1e-12 && n1 > 1e-12) {
      const t1v = [d0[0] / n0, d0[1] / n0], t2v = [-d1[0] / n1, -d1[1] / n1];
      let C11 = 0, C12 = 0, C22 = 0, X1 = 0, X2 = 0;
      const N = 16;
      for (let i = 1; i < N; i++) {
        const u = i / N, v = 1 - u;
        const B0 = v * v * v, B1 = 3 * v * v * u, B2 = 3 * v * u * u, B3 = u * u * u;
        const A1 = [t1v[0] * B1, t1v[1] * B1], A2 = [t2v[0] * B2, t2v[1] * B2];
        const q = P(t0 + h * u);
        const tmp = [q[0] - (p0[0] * (B0 + B1) + p3[0] * (B2 + B3)),
                     q[1] - (p0[1] * (B0 + B1) + p3[1] * (B2 + B3))];
        C11 += A1[0] * A1[0] + A1[1] * A1[1];
        C12 += A1[0] * A2[0] + A1[1] * A2[1];
        C22 += A2[0] * A2[0] + A2[1] * A2[1];
        X1 += A1[0] * tmp[0] + A1[1] * tmp[1];
        X2 += A2[0] * tmp[0] + A2[1] * tmp[1];
      }
      const det = C11 * C22 - C12 * C12;
      if (Math.abs(det) > 1e-18) {
        const a1 = (X1 * C22 - X2 * C12) / det, a2 = (C11 * X2 - C12 * X1) / det;
        if (a1 > 0 && a2 > 0) {
          out.push([p0, [p0[0] + t1v[0] * a1, p0[1] + t1v[1] * a1],
                        [p3[0] + t2v[0] * a2, p3[1] + t2v[1] * a2], p3]);
        }
      }
    }
    return out;
  }

  function rec(t0, t1, depth) {
    if (segs.length >= MAX_GEOMETRY_SEGMENTS) {
      throw new GeometryLimitError('This spiral is too complex to calculate. Reduce its number of turns or loosen curve accuracy.', 'tooComplex');
    }
    let best = null, bestErr = Infinity;
    for (const b of candidates(t0, t1)) {
      const e = deviation(b, t0, t1);
      if (e < bestErr) { bestErr = e; best = b; }
    }
    if (bestErr > tol && depth < 18) {
      const tm = (t0 + t1) / 2;
      rec(t0, tm, depth + 1);
      rec(tm, t1, depth + 1);
    } else if (bestErr > tol) {
      throw new GeometryLimitError('This spiral cannot meet the selected curve accuracy. Reduce its size or loosen curve accuracy.', 'accuracy');
    } else {
      maxErr = Math.max(maxErr, bestErr);
      segs.push({ t: 'C', c1: best[1], c2: best[2], p: best[3] });
    }
  }

  for (let i = 0; i < breaks.length - 1; i++) rec(breaks[i], breaks[i + 1], 0);
  return { start: P(breaks[0]), segs, maxErr, exact: false };
}

function angleBreaks(a, b, step = Math.PI / 2) {
  const out = [a];
  for (let t = a + step; t < b - 1e-9; t += step) out.push(t);
  out.push(b);
  return out;
}

function fitPolar(r, dr, th0, th1, tol) {
  const P = t => { const R = r(t); return [R * Math.cos(t), R * Math.sin(t)]; };
  const dP = t => {
    const R = r(t), D = dr(t), c = Math.cos(t), s = Math.sin(t);
    return [D * c - R * s, D * s + R * c];
  };
  return fitCurve(P, dP, angleBreaks(th0, th1), tol);
}

// ---------- Arc helpers ----------
// Arc segment in maths coords: centre, radius, start angle, signed sweep (+ = CCW).
// Arcs over 120° are split so every SVG arc command is unambiguous.
function arcSegs(cx, cy, r, a0, sweep) {
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / (TAU / 3) - 1e-9));
  const out = [];
  for (let i = 0; i < n; i++) {
    const s0 = a0 + sweep * i / n, sw = sweep / n, s1 = s0 + sw;
    out.push({ t: 'A', cx, cy, r, a0: s0, sweep: sw, p: [cx + r * Math.cos(s1), cy + r * Math.sin(s1)] });
  }
  return out;
}

// Involute of a regular n-gon: a chain of tangent-continuous circular arcs, one per vertex,
// radius growing by the side length each step. n = 2 is the classic two-centre spiral.
// Spacing between turns is exactly n × side = s.
function polygonInvolute(n, s, r0, turns) {
  const L = s / n, rho = L / (2 * Math.sin(Math.PI / n));
  const V = j => { const a = TAU * (((j % n) + n) % n) / n; return [rho * Math.cos(a), rho * Math.sin(a)]; };
  const R0 = r0 > 0 ? r0 : L;
  const count = Math.max(1, Math.round(turns * n));
  const segs = [];
  let start = null;
  for (let k = 0; k < count; k++) {
    const Vk = V(k), Vp = V(k - 1);
    const a = Math.atan2(Vp[1] - Vk[1], Vp[0] - Vk[0]);
    const R = R0 + k * L;
    if (k === 0) start = [Vk[0] + R * Math.cos(a), Vk[1] + R * Math.sin(a)];
    segs.push(...arcSegs(Vk[0], Vk[1], R, a, TAU / n));
  }
  return { start, segs, maxErr: 0, exact: true };
}

// Most turns for which polygonInvolute stays within `half` of the origin.
function polygonInvoluteTurns(n, s, r0, half) {
  const L = s / n, rho = L / (2 * Math.sin(Math.PI / n));
  const R0 = r0 > 0 ? r0 : L;
  return ((half - rho - R0) / L + 1) / n;
}

// ---------- The nine spirals ----------
// Each spiral may define fitTurns(p, half): the most turns that keep the curve within `half` mm
// of its pole (omit when its size does not grow with turns), and pole(p): the fixed point the
// spiral winds around, which stays put while turns change (defaults to the origin).
const SPIRALS = [
  {
    id: 'archimedean', name: 'Archimedean', formula: 'r = a θ',
    blurb: 'Equal spacing between every turn.',
    params: [
      { k: 'mode', label: 'Built from', type: 'select', def: 'bezier',
        options: [['bezier', 'Bézier curves (true shape)'], ['arcs', 'Circular arcs']] },
      { k: 'turns', label: 'Turns', type: 'range', min: 0.5, max: MAX_TURNS, step: 0.25, def: 6 },
      { k: 'spacing', label: 'Spacing between turns', unit: 'mm', type: 'range', min: 0.2, max: 50, step: 0.1, def: 5 },
      { k: 'r0', label: 'Start radius', unit: 'mm', type: 'range', min: 0, max: 100, step: 0.1, def: 0 },
      { k: 'centres', label: 'Arc centres', type: 'range', min: 2, max: 24, step: 1, def: 2, show: p => p.mode === 'arcs' },
    ],
    gen(p, tol) {
      if (p.mode === 'arcs') return polygonInvolute(p.centres, p.spacing, p.r0, p.turns);
      const a = p.spacing / TAU;
      return fitPolar(t => p.r0 + a * t, () => a, 0, TAU * p.turns, tol);
    },
    fitTurns(p, half) {
      if (p.mode === 'arcs') return polygonInvoluteTurns(p.centres, p.spacing, p.r0, half);
      return (half - p.r0) / p.spacing;
    },
  },
  {
    id: 'logarithmic', name: 'Logarithmic', formula: 'r = a e^(bθ)',
    blurb: 'Grows by the same factor every turn.',
    params: [
      { k: 'turns', label: 'Turns', type: 'range', min: 0.5, max: MAX_TURNS, step: 0.25, def: 6 },
      { k: 'r0', label: 'Start radius', unit: 'mm', type: 'range', min: 0.05, max: 50, step: 0.05, def: 1 },
      { k: 'growth', label: 'Growth per turn', unit: '×', type: 'range', min: 1.05, max: 5, step: 0.01, def: 1.8 },
    ],
    gen(p, tol) {
      const b = Math.log(p.growth) / TAU;
      return fitPolar(t => p.r0 * Math.exp(b * t), t => b * p.r0 * Math.exp(b * t), 0, TAU * p.turns, tol);
    },
    fitTurns(p, half) { return Math.log(half / p.r0) / Math.log(p.growth); },
  },
  {
    id: 'fermat', name: 'Fermat', formula: 'r = ±a √θ',
    blurb: 'Turns get closer together further out.',
    params: [
      { k: 'turns', label: 'Turns per arm', type: 'range', min: 0.5, max: MAX_TURNS, step: 0.25, def: 6 },
      { k: 'radius', label: 'Outer radius', unit: 'mm', type: 'range', min: 1, max: 300, step: 0.5, def: 40 },
      { k: 'arms', label: 'Arms', type: 'select', def: 'both',
        options: [['both', 'Both arms, joined at the centre'], ['one', 'One arm']] },
    ],
    gen(p, tol) {
      // Parameterised by u = √θ so the curve is smooth through the centre.
      const thMax = TAU * p.turns, a = p.radius / Math.sqrt(thMax);
      const P = u => { const th = u * u; return [a * u * Math.cos(th), a * u * Math.sin(th)]; };
      const dP = u => { const th = u * u, c = Math.cos(th), s = Math.sin(th);
        return [a * (c - 2 * th * s), a * (s + 2 * th * c)]; };
      const pos = angleBreaks(0, thMax).map(Math.sqrt);
      const breaks = p.arms === 'both' ? pos.slice(1).reverse().map(u => -u).concat(pos) : pos;
      return fitCurve(P, dP, breaks, tol);
    },
  },
  {
    id: 'hyperbolic', name: 'Hyperbolic', formula: 'r = c ⁄ θ',
    blurb: 'Starts almost straight and coils inward forever.',
    params: [
      { k: 'turns', label: 'Turns', type: 'range', min: 0.5, max: MAX_TURNS, step: 0.25, def: 6 },
      { k: 'c', label: 'Scale (c)', unit: 'mm', type: 'range', min: 1, max: 300, step: 0.5, def: 60 },
      { k: 'startDeg', label: 'Start angle', unit: '°', type: 'range', min: 5, max: 360, step: 1, def: 60 },
    ],
    gen(p, tol) {
      const th0 = p.startDeg * Math.PI / 180;
      return fitPolar(t => p.c / t, t => -p.c / (t * t), th0, th0 + TAU * p.turns, tol);
    },
  },
  {
    id: 'lituus', name: 'Lituus', formula: 'r = c ⁄ √θ',
    blurb: 'Like the hyperbolic spiral, but closes in more slowly.',
    params: [
      { k: 'turns', label: 'Turns', type: 'range', min: 0.5, max: MAX_TURNS, step: 0.25, def: 6 },
      { k: 'c', label: 'Scale (c)', unit: 'mm', type: 'range', min: 1, max: 300, step: 0.5, def: 40 },
      { k: 'startDeg', label: 'Start angle', unit: '°', type: 'range', min: 2, max: 360, step: 1, def: 20 },
    ],
    gen(p, tol) {
      const th0 = p.startDeg * Math.PI / 180;
      return fitPolar(t => p.c / Math.sqrt(t), t => -p.c / (2 * Math.pow(t, 1.5)), th0, th0 + TAU * p.turns, tol);
    },
  },
  {
    id: 'involute', name: 'Circle involute', formula: 'x = a(cos θ + θ sin θ)',
    blurb: 'The path of a string unwound from a circle; equal spacing.',
    params: [
      { k: 'mode', label: 'Built from', type: 'select', def: 'bezier',
        options: [['bezier', 'Bézier curves (true shape)'], ['arcs', 'Circular arcs']] },
      { k: 'turns', label: 'Turns', type: 'range', min: 0.5, max: MAX_TURNS, step: 0.25, def: 6 },
      { k: 'spacing', label: 'Spacing between turns', unit: 'mm', type: 'range', min: 0.2, max: 50, step: 0.1, def: 5 },
      { k: 'centres', label: 'Arc centres', type: 'range', min: 3, max: 36, step: 1, def: 12, show: p => p.mode === 'arcs' },
    ],
    gen(p, tol) {
      if (p.mode === 'arcs') return polygonInvolute(p.centres, p.spacing, 0, p.turns);
      const a = p.spacing / TAU;
      const P = t => [a * (Math.cos(t) + t * Math.sin(t)), a * (Math.sin(t) - t * Math.cos(t))];
      const dP = t => [a * t * Math.cos(t), a * t * Math.sin(t)];
      return fitCurve(P, dP, angleBreaks(0, TAU * p.turns), tol);
    },
    fitTurns(p, half) {
      if (p.mode === 'arcs') return polygonInvoluteTurns(p.centres, p.spacing, 0, half);
      const a = p.spacing / TAU;
      return half > a ? Math.sqrt((half / a) ** 2 - 1) / TAU : 0;
    },
  },
  {
    id: 'quarter', name: 'Quarter-arc (golden)', formula: 'Rₙ = R₀ qⁿ, 90° arcs',
    blurb: 'Quarter circles, each larger by a fixed ratio.',
    params: [
      { k: 'turns', label: 'Turns', type: 'range', min: 0.25, max: 10, step: 0.25, def: 3 },
      { k: 'radius', label: 'Outer radius', unit: 'mm', type: 'range', min: 1, max: 300, step: 0.5, def: 40 },
      { k: 'growth', label: 'Growth', type: 'select', def: 'golden',
        options: [['golden', 'Golden ratio (1.618)'], ['fibonacci', 'Fibonacci numbers'], ['custom', 'Custom ratio']] },
      { k: 'ratio', label: 'Ratio', unit: '×', type: 'range', min: 1.05, max: 3, step: 0.01, def: 1.5, show: p => p.growth === 'custom' },
    ],
    gen(p) {
      const N = Math.max(1, Math.round(p.turns * 4));
      let radii;
      if (p.growth === 'fibonacci') {
        const F = [1, 1];
        while (F.length < N) F.push(F[F.length - 1] + F[F.length - 2]);
        const f = F.slice(0, N);
        radii = f.map(v => v * p.radius / f[N - 1]);
      } else {
        const q = p.growth === 'golden' ? (1 + Math.sqrt(5)) / 2 : p.ratio;
        radii = Array.from({ length: N }, (_, k) => p.radius / Math.pow(q, N - 1 - k));
      }
      // Angles count back from the outermost arc, and the curve is shifted so the point it
      // converges to sits at the origin; adding turns then only adds detail at the centre.
      const angle = k => (k - (N - 1)) * Math.PI / 2;
      const dir = a => [Math.cos(a), Math.sin(a)];
      const q = p.growth === 'custom' ? p.ratio : (1 + Math.sqrt(5)) / 2;
      let pole = [0, 0], r = radii[0];
      for (let k = 0; k > -200 && r > 1e-12; k--) {
        const rPrev = r / q, u = dir(angle(k));
        pole = [pole[0] - (rPrev - r) * u[0], pole[1] - (rPrev - r) * u[1]];
        r = rPrev;
      }
      let C = [-pole[0], -pole[1]];
      const segs = [];
      const start = [C[0] + radii[0] * Math.cos(angle(0)), C[1] + radii[0] * Math.sin(angle(0))];
      for (let k = 0; k < N; k++) {
        segs.push(...arcSegs(C[0], C[1], radii[k], angle(k), Math.PI / 2));
        if (k + 1 < N) {
          const u = dir(angle(k + 1));
          C = [C[0] + (radii[k] - radii[k + 1]) * u[0], C[1] + (radii[k] - radii[k + 1]) * u[1]];
        }
      }
      return { start, segs, maxErr: 0, exact: true };
    },
  },
  {
    id: 'polygonal', name: 'Square / polygonal', formula: 'Lₙ = n ΔL, straight sides',
    blurb: 'Straight sides with optional rounded corners.',
    params: [
      { k: 'sides', label: 'Sides', type: 'range', min: 3, max: 12, step: 1, def: 4 },
      { k: 'turns', label: 'Turns', type: 'range', min: 0.5, max: MAX_TURNS, step: 0.25, def: 6 },
      { k: 'spacing', label: 'Spacing between turns', unit: 'mm', type: 'range', min: 0.2, max: 50, step: 0.1, def: 5 },
      { k: 'corner', label: 'Corner radius', unit: 'mm', type: 'range', min: 0, max: 20, step: 0.1, def: 0 },
    ],
    gen(p) {
      const n = p.sides, al = TAU / n;
      const delta = p.spacing * 2 * Math.tan(Math.PI / n) / n;
      const count = Math.max(1, Math.round(p.turns * n));
      const Ls = Array.from({ length: count }, (_, k) => (k + 1) * delta);
      const dir = a => [Math.cos(a), Math.sin(a)];
      const pts = [[0, 0]];
      for (let k = 0; k < count; k++) {
        const d = dir(k * al), q = pts[k];
        pts.push([q[0] + d[0] * Ls[k], q[1] + d[1] * Ls[k]]);
      }
      const segs = [];
      const tanHalf = Math.tan(al / 2);
      for (let k = 1; k < count; k++) {
        const rc = Math.min(p.corner, Math.min(Ls[k - 1], Ls[k]) / 2 / tanHalf);
        if (rc < 1e-6) { segs.push({ t: 'L', p: pts[k] }); continue; }
        const t = rc * tanHalf, d1 = dir((k - 1) * al), P = pts[k];
        const A = [P[0] - d1[0] * t, P[1] - d1[1] * t];
        segs.push({ t: 'L', p: A });
        const a = (k - 1) * al - Math.PI / 2;
        const cx = A[0] - rc * Math.cos(a), cy = A[1] - rc * Math.sin(a);
        segs.push(...arcSegs(cx, cy, rc, a, al));
      }
      segs.push({ t: 'L', p: pts[count] });
      return { start: pts[0], segs, maxErr: 0, exact: true };
    },
    // Square-ish shapes would waste the work area with a circular bound, so measure the true
    // (rotated) bounding box of the vertices instead.
    fitTurns(p, half, opts = {}) {
      const n = p.sides, al = TAU / n, delta = p.spacing * 2 * Math.tan(Math.PI / n) / n;
      const a = (opts.rotation || 0) * Math.PI / 180, mx = opts.direction === 'cw' ? -1 : 1;
      const ca = Math.cos(a), sa = Math.sin(a);
      let x = 0, y = 0, minX = 0, maxX = 0, minY = 0, maxY = 0, k = 0;
      for (; k < MAX_TURNS * n; k++) {
        x += Math.cos(k * al) * (k + 1) * delta;
        y += Math.sin(k * al) * (k + 1) * delta;
        const rx = x * mx * ca - y * sa, ry = x * mx * sa + y * ca;
        minX = Math.min(minX, rx); maxX = Math.max(maxX, rx); minY = Math.min(minY, ry); maxY = Math.max(maxY, ry);
        if (maxX - minX > 2 * half || maxY - minY > 2 * half) break;
      }
      return k / n;
    },
  },
  {
    id: 'clothoid', name: 'Euler / clothoid', formula: 'κ(s) = s ⁄ A²',
    blurb: 'Curvature grows steadily along its length.',
    params: [
      { k: 'turns', label: 'Turns', type: 'range', min: 0.25, max: MAX_TURNS, step: 0.25, def: 4 },
      { k: 'scale', label: 'Scale (A)', unit: 'mm', type: 'range', min: 1, max: 200, step: 0.5, def: 30 },
      { k: 'ends', label: 'Ends', type: 'select', def: 'one',
        options: [['one', 'One end'], ['both', 'Both ends (S-shape)']] },
    ],
    gen(p, tol) {
      const A = p.scale, A2 = 2 * A * A;
      const sMax = A * Math.sqrt(4 * Math.PI * p.turns);
      // Fresnel integrals by 5-point Gauss–Legendre over a fine table.
      const GX = [0, -0.5384693101056831, 0.5384693101056831, -0.9061798459386640, 0.9061798459386640];
      const GW = [0.5688888888888889, 0.4786286704993665, 0.4786286704993665, 0.2369268850561891, 0.2369268850561891];
      const gauss = (a, b) => {
        const m = (a + b) / 2, h = (b - a) / 2;
        let x = 0, y = 0;
        for (let i = 0; i < 5; i++) { const s = m + h * GX[i], ph = s * s / A2; x += GW[i] * Math.cos(ph); y += GW[i] * Math.sin(ph); }
        return [x * h, y * h];
      };
      const ds = 0.05 * A * A / sMax;
      const nT = Math.ceil(sMax / ds) + 1;
      const table = [[0, 0]];
      for (let i = 0; i < nT; i++) {
        const g = gauss(i * ds, (i + 1) * ds);
        table.push([table[i][0] + g[0], table[i][1] + g[1]]);
      }
      const Ppos = s => { const i = Math.min(nT - 1, Math.floor(s / ds)), g = gauss(i * ds, s);
        return [table[i][0] + g[0], table[i][1] + g[1]]; };
      const P = s => { if (s < 0) { const q = Ppos(-s); return [-q[0], -q[1]]; } return Ppos(s); };
      const dP = s => { const ph = s * s / A2; return [Math.cos(ph), Math.sin(ph)]; };
      const pos = angleBreaks(0, TAU * p.turns).map(ph => A * Math.sqrt(2 * ph));
      pos[pos.length - 1] = sMax;
      const breaks = p.ends === 'both' ? pos.slice(1).reverse().map(s => -s).concat(pos) : pos;
      return fitCurve(P, dP, breaks, tol);
    },
    // One end coils around the Fresnel limit point; the S-shape is symmetric about the origin.
    pole(p) { const c = p.scale * Math.sqrt(Math.PI) / 2; return p.ends === 'both' ? [0, 0] : [c, c]; },
  },
];

// Largest turns setting (snapped to the slider step) that keeps a spiral within a square of side maxSize.
function turnLimit(sp, p, maxSize, opts) {
  const def = sp.params.find(d => d.k === 'turns');
  if (!sp.fitTurns) return def.max;
  const fit = Math.floor(sp.fitTurns(p, maxSize / 2, opts) / def.step + 1e-9) * def.step;
  return Math.min(def.max, Math.max(def.min, Number.isFinite(fit) ? fit : def.min));
}

// ---------- Transform to SVG space (y down), measure, and write path data ----------
function placeGeometry(raw, opts) {
  const a = (opts.rotation || 0) * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
  const mx = opts.direction === 'cw' ? -1 : 1;
  const X = q => { const x = q[0] * mx, y = q[1]; return [x * ca - y * sa, -(x * sa + y * ca)]; };
  const detNeg = mx > 0; // mirror × y-flip
  const segs = [];
  const pts = [];
  const start = X(raw.start);
  pts.push(start);
  let prev = start;
  const counts = { L: 0, C: 0, A: 0 };
  for (const s of raw.segs) {
    counts[s.t]++;
    if (s.t === 'L') { const p = X(s.p); segs.push({ t: 'L', p }); pts.push(p); prev = p; }
    else if (s.t === 'C') {
      const b = [prev, X(s.c1), X(s.c2), X(s.p)];
      segs.push({ t: 'C', c1: b[1], c2: b[2], p: b[3], p0: prev });
      for (let i = 1; i <= 8; i++) pts.push(bez(b, i / 8));
      prev = b[3];
    } else {
      const p = X(s.p);
      const ccw = s.sweep > 0;
      const c = X([s.cx, s.cy]);
      const sweep = detNeg ? -s.sweep : s.sweep;
      segs.push({ t: 'A', r: s.r, sw: (ccw !== detNeg) ? 1 : 0, p, p0: prev, c, sweep });
      pts.push(p);
      prev = p;
    }
  }
  if (segs.length > MAX_GEOMETRY_SEGMENTS) {
    throw new GeometryLimitError('This spiral is too complex to calculate. Reduce its number of turns.', 'tooComplex');
  }

  const include = q => pts.push(q);
  const includeCubicExtrema = (p0, p1, p2, p3) => {
    const coordinateRoots = (v0, v1, v2, v3) => {
      const A = -v0 + 3 * v1 - 3 * v2 + v3;
      const B = 2 * (v0 - 2 * v1 + v2);
      const C = v1 - v0;
      if (Math.abs(A) < 1e-14) return Math.abs(B) > 1e-14 ? [-C / B] : [];
      const d = B * B - 4 * A * C;
      return d >= 0 ? [(-B + Math.sqrt(d)) / (2 * A), (-B - Math.sqrt(d)) / (2 * A)] : [];
    };
    for (const t of [...coordinateRoots(p0[0], p1[0], p2[0], p3[0]), ...coordinateRoots(p0[1], p1[1], p2[1], p3[1])]) {
      if (t > 0 && t < 1) include(bez([p0, p1, p2, p3], t));
    }
  };
  for (const s of segs) {
    if (s.t === 'C') includeCubicExtrema(s.p0, s.c1, s.c2, s.p);
    if (s.t === 'A') {
      const startAngle = Math.atan2(s.p0[1] - s.c[1], s.p0[0] - s.c[0]);
      for (const angle of [0, Math.PI / 2, Math.PI, 3 * Math.PI / 2]) {
        let delta = (angle - startAngle) % TAU;
        if (s.sweep > 0) { if (delta < 0) delta += TAU; }
        else { if (delta > 0) delta -= TAU; }
        if (Math.abs(delta) <= Math.abs(s.sweep) + 1e-12) {
          include([s.c[0] + s.r * Math.cos(angle), s.c[1] + s.r * Math.sin(angle)]);
        }
      }
    }
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const q of pts) { minX = Math.min(minX, q[0]); maxX = Math.max(maxX, q[0]); minY = Math.min(minY, q[1]); maxY = Math.max(maxY, q[1]); }
  if (![minX, minY, maxX, maxY].every(Number.isFinite) ||
      Math.max(Math.abs(minX), Math.abs(minY), Math.abs(maxX), Math.abs(maxY)) > MAX_COORDINATE_MM) {
    throw new GeometryLimitError('This spiral is too large to calculate. Reduce its size or number of turns.', 'tooLarge');
  }
  // Furthest reach from the pole, so previews can stay centred on it as turns change.
  const centre = X(raw.pole || [0, 0]);
  let reach = 0;
  const reachTo = q => { reach = Math.max(reach, Math.hypot(q[0] - centre[0], q[1] - centre[1])); };
  pts.forEach(reachTo);
  for (const s of segs) {
    if (s.t !== 'A') continue;
    const d = Math.hypot(s.c[0] - centre[0], s.c[1] - centre[1]);
    if (d < 1e-12) continue;
    const away = Math.atan2(s.c[1] - centre[1], s.c[0] - centre[0]);
    const startAngle = Math.atan2(s.p0[1] - s.c[1], s.p0[0] - s.c[0]);
    let delta = (away - startAngle) % TAU;
    if (s.sweep > 0 && delta < 0) delta += TAU;
    if (s.sweep < 0 && delta > 0) delta -= TAU;
    if (Math.abs(delta) <= Math.abs(s.sweep)) reach = Math.max(reach, d + s.r);
  }
  return { start, segs, bbox: { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY }, centre, reach, counts, maxErr: raw.maxErr, exact: raw.exact };
}

function fmt(v) {
  let s = v.toFixed(4);
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s === '-0' ? '0' : s;
}

function pathData(g, ox = 0, oy = 0) {
  const P = q => fmt(q[0] + ox) + ',' + fmt(q[1] + oy);
  let d = 'M' + P(g.start);
  for (const s of g.segs) {
    if (s.t === 'L') d += ' L' + P(s.p);
    else if (s.t === 'C') d += ' C' + P(s.c1) + ' ' + P(s.c2) + ' ' + P(s.p);
    else d += ' A' + fmt(s.r) + ',' + fmt(s.r) + ' 0 0 ' + s.sw + ' ' + P(s.p);
  }
  return d;
}

function defaultsFor(sp) {
  const o = {};
  for (const p of sp.params) o[p.k] = p.def;
  return o;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { TAU, MAX_GEOMETRY_SEGMENTS, MAX_TURNS, turnLimit, GeometryLimitError, bez, bezD, fitCurve, SPIRALS, placeGeometry, pathData, fmt, defaultsFor };
}
