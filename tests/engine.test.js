'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const E = require('../site/spiral-engine.js');

const byId = id => E.SPIRALS.find(sp => sp.id === id);
const params = (id, changes = {}) => Object.assign(E.defaultsFor(byId(id)), changes);
const geometry = (id, changes = {}, direction = 'ccw', rotation = 0, tol = 0.01) => {
  const sp = byId(id), p = params(id, changes);
  const raw = sp.gen(p, tol);
  raw.pole = sp.pole ? sp.pole(p) : null;
  return E.placeGeometry(raw, { direction, rotation });
};

function points(g, count = 100) {
  const out = [g.start];
  let prev = g.start;
  for (const s of g.segs) {
    for (let i = 1; i <= count; i++) {
      const u = i / count;
      if (s.t === 'L') {
        out.push([prev[0] + (s.p[0] - prev[0]) * u, prev[1] + (s.p[1] - prev[1]) * u]);
      } else if (s.t === 'C') {
        out.push(E.bez([s.p0, s.c1, s.c2, s.p], u));
      } else {
        const a = Math.atan2(s.p0[1] - s.c[1], s.p0[0] - s.c[0]) + s.sweep * u;
        out.push([s.c[0] + s.r * Math.cos(a), s.c[1] + s.r * Math.sin(a)]);
      }
    }
    prev = s.p;
  }
  return out;
}

test('all nine default spirals produce finite, non-empty geometry', () => {
  assert.equal(E.SPIRALS.length, 9);
  for (const sp of E.SPIRALS) {
    const g = geometry(sp.id);
    assert.ok(g.segs.length > 0, sp.id);
    assert.ok(g.bbox.w > 0 && g.bbox.h > 0, sp.id);
    assert.doesNotMatch(E.pathData(g), /NaN|Infinity/);
  }
});

test('counter-clockwise and clockwise settings wind in the requested direction', () => {
  for (const mode of ['bezier', 'arcs']) {
    const sp = byId('archimedean');
    const p = params(sp.id, { mode, turns: 2 });
    for (const direction of ['ccw', 'cw']) {
      const g = E.placeGeometry(sp.gen(p, 0.01), { direction, rotation: 0 });
      let total = 0, previous = null;
      for (const q of points(g, 50)) {
        if (Math.hypot(q[0], q[1]) < 1e-8) continue;
        const angle = Math.atan2(q[1], q[0]);
        if (previous !== null) {
          let delta = angle - previous;
          while (delta > Math.PI) delta -= 2 * Math.PI;
          while (delta < -Math.PI) delta += 2 * Math.PI;
          total += delta;
        }
        previous = angle;
      }
      assert.ok(direction === 'ccw' ? total < 0 : total > 0, `${mode} ${direction}: ${total}`);
    }
  }
});

test('analytic bounds contain the sampled geometry and remain tight after rotation', () => {
  const cases = [
    ['archimedean', {}], ['logarithmic', {}], ['fermat', {}], ['hyperbolic', {}],
    ['lituus', {}], ['involute', {}], ['quarter', {}], ['polygonal', { corner: 3 }], ['clothoid', {}],
    ['archimedean', { mode: 'arcs', centres: 5 }],
    ['involute', { mode: 'arcs' }],
  ];
  for (const [id, changes] of cases) {
    const g = geometry(id, changes, 'cw', 37);
    const sampled = points(g, 500);
    const xs = sampled.map(q => q[0]), ys = sampled.map(q => q[1]);
    const b = g.bbox;
    assert.ok(b.minX <= Math.min(...xs) + 1e-8, `${id}: minX`);
    assert.ok(b.minY <= Math.min(...ys) + 1e-8, `${id}: minY`);
    assert.ok(b.maxX >= Math.max(...xs) - 1e-8, `${id}: maxX`);
    assert.ok(b.maxY >= Math.max(...ys) - 1e-8, `${id}: maxY`);
    assert.ok(Math.min(...xs) - b.minX < 0.001, `${id}: tight minX`);
    assert.ok(Math.min(...ys) - b.minY < 0.001, `${id}: tight minY`);
    assert.ok(b.maxX - Math.max(...xs) < 0.001, `${id}: tight maxX`);
    assert.ok(b.maxY - Math.max(...ys) < 0.001, `${id}: tight maxY`);
  }
});

test('SVG arc sweep flags preserve the transformed arc direction', () => {
  for (const direction of ['ccw', 'cw']) {
    const g = geometry('archimedean', { mode: 'arcs', turns: 3 }, direction, 37);
    for (const s of g.segs.filter(seg => seg.t === 'A')) {
      assert.equal(s.sw, s.sweep > 0 ? 1 : 0);
      assert.ok(Math.abs(Math.hypot(s.p0[0] - s.c[0], s.p0[1] - s.c[1]) - s.r) < 1e-8);
      assert.ok(Math.abs(Math.hypot(s.p[0] - s.c[0], s.p[1] - s.c[1]) - s.r) < 1e-8);
    }
  }
});

test('extreme logarithmic settings fail quickly instead of exhausting the main thread', () => {
  const script = `
    const assert = require('node:assert/strict');
    const E = require(${JSON.stringify(require.resolve('../site/spiral-engine.js'))});
    const sp = E.SPIRALS.find(item => item.id === 'logarithmic');
    const p = { ...E.defaultsFor(sp), growth: 5, turns: 20, r0: 50 };
    const start = Date.now();
    assert.throws(() => sp.gen(p, 0.001), E.GeometryLimitError);
    assert.ok(Date.now() - start < 1000, 'limit should be checked before subdivision');
  `;
  const result = spawnSync(process.execPath, ['-e', script], { timeout: 3000, encoding: 'utf8' });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
});

test('maximum advertised settings still produce finite geometry', () => {
  const extreme = {
    archimedean: { turns: 40, spacing: 50, r0: 100 },
    logarithmic: { growth: 1.05, turns: 20, r0: 50 },
    fermat: { turns: 30, radius: 300 },
    hyperbolic: { turns: 30, c: 300, startDeg: 5 },
    lituus: { turns: 30, c: 300, startDeg: 2 },
    involute: { turns: 40, spacing: 50 },
    quarter: { turns: 10, radius: 300 },
    polygonal: { turns: 40, spacing: 50, sides: 12, corner: 20 },
    clothoid: { turns: 12, scale: 200, ends: 'both' },
  };
  for (const sp of E.SPIRALS) {
    const g = geometry(sp.id, extreme[sp.id], 'ccw', 0, 0.001);
    assert.ok(g.segs.length <= E.MAX_GEOMETRY_SEGMENTS, sp.id);
    assert.ok(Number.isFinite(g.bbox.w) && g.bbox.w > 0, sp.id);
  }
});

test('turn limits keep each spiral within the maximum size', () => {
  const cases = [
    ['archimedean', {}], ['archimedean', { mode: 'arcs', centres: 5, r0: 3 }], ['logarithmic', { growth: 1.3, r0: 0.5 }],
    ['involute', {}], ['involute', { mode: 'arcs' }], ['polygonal', { sides: 4 }], ['polygonal', { sides: 7, corner: 4 }],
  ];
  for (const [id, changes] of cases) {
    for (const [direction, rotation] of [['ccw', 0], ['cw', 30]]) {
      const p = params(id, changes);
      const limit = E.turnLimit(byId(id), p, 300, { direction, rotation });
      assert.ok(limit > p.turns && limit < E.MAX_TURNS, `${id}: ${limit}`);
      const g = geometry(id, { ...changes, turns: limit }, direction, rotation);
      assert.ok(g.bbox.w <= 300 + 1e-6 && g.bbox.h <= 300 + 1e-6, `${id}: ${g.bbox.w} x ${g.bbox.h}`);
      assert.ok(g.bbox.w > 240 || g.bbox.h > 240, `${id} should use most of the area: ${g.bbox.w} x ${g.bbox.h}`);
      assert.ok(g.reach <= 150 + 1e-6, `${id} should stay inside the work area around its centre: ${g.reach}`);
    }
  }
  for (const id of ['fermat', 'hyperbolic', 'lituus', 'clothoid']) assert.equal(E.turnLimit(byId(id), params(id), 10), E.MAX_TURNS, id);
});

test('a dense 999-turn spiral fits the default work area', () => {
  const p = { spacing: 0.2, r0: 0 };
  assert.equal(E.turnLimit(byId('archimedean'), params('archimedean', p), 400), E.MAX_TURNS);
  const g = geometry('archimedean', { ...p, turns: E.MAX_TURNS });
  assert.ok(g.segs.length <= E.MAX_GEOMETRY_SEGMENTS);
  assert.ok(g.bbox.w <= 400 && g.bbox.h <= 400);
});

test('quarter-arc keeps its outer arc and centre fixed as turns change', () => {
  const sp = byId('quarter');
  const place = turns => {
    const p = params('quarter', { turns });
    const raw = sp.gen(p, 0.01);
    return E.placeGeometry(raw, { direction: 'ccw', rotation: 0 });
  };
  const a = place(3), b = place(3.25), c = place(10);
  for (const g of [b, c]) {
    assert.ok(Math.hypot(g.segs.at(-1).p[0] - a.segs.at(-1).p[0], g.segs.at(-1).p[1] - a.segs.at(-1).p[1]) < 1e-9);
  }
  assert.ok(Math.hypot(...c.start) < 0.01, 'innermost arcs converge on the centre');
});
