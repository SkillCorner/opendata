// The JavaScript models must reproduce the notebook's Python models (fixtures from scripts/make_fixtures.py).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createModel, PROT_BEHIND_M, PROTECT_OUT} from '../public/model.js';

const models = JSON.parse(readFileSync(new URL('../data/models.json', import.meta.url)));
const cases = JSON.parse(readFileSync(new URL('./fixtures.json', import.meta.url)));
const model = createModel(models);

const toState = c => {
  const p = c.players, n = p.length, arr = k => Float64Array.from(p.map(r => r[k]));
  return {n, x: arr('x'), y: arr('y'), vx: arr('vx'), vy: arr('vy'), vmax: arr('vmax'), amax: arr('amax'),
          att: Uint8Array.from(p.map(r => r.att ? 1 : 0)), gk: Uint8Array.from(p.map(r => r.gk ? 1 : 0)), ball: c.ball,
          carrier: c.carrier_id == null ? -1 : p.findIndex(r => r.id === c.carrier_id)};
};

for (const c of cases) {
  for (const version of ['v0', 'v2', 'v3']) {
    test(`frame ${c.frame} ${version} matches the Python model`, () => {
      const t0 = performance.now();
      const out = model.compute(toState(c), version);
      const ms = performance.now() - t0;
      const ref = c[version];
      const worst = {p_att: 0, p_succ: 0, p_keep: 0, value: 0, gain: 0, gain_pass: 0};
      ref.cells.forEach((k, j) => {
        worst.p_att = Math.max(worst.p_att, Math.abs(out.pAtt[k] - ref.p_att[j]));
        worst.p_succ = Math.max(worst.p_succ, Math.abs(out.pSucc[k] - ref.p_succ[j]));
        worst.p_keep = Math.max(worst.p_keep, Math.abs(out.pKeep[k] - ref.p_keep[j]));
        worst.value = Math.max(worst.value, Math.abs(out.value[k] - ref.value[j]));
        worst.gain = Math.max(worst.gain, Math.abs(out.gain[k] - ref.gain[j]));
        worst.gain_pass = Math.max(worst.gain_pass, Math.abs(out.gainPass[k] - ref.gain_pass[j]));
      });
      console.log(`  frame ${c.frame} ${version}: ${ms.toFixed(0)} ms, worst |Δ|`, Object.fromEntries(Object.entries(worst).map(([k, v]) => [k, v.toExponential(1)])));
      assert.ok(worst.p_att < 1e-5 && worst.p_succ < 1e-5 && worst.p_keep < 1e-5, 'probabilities');
      assert.ok(worst.value < 1e-6 && worst.gain < 1e-6 && worst.gain_pass < 1e-6, 'value and gain');
      assert.ok(Math.abs(out.vBall - ref.v_ball) < 1e-6, 'ball value');
      const carrierId = out.carrier >= 0 ? c.players[out.carrier].id : null;
      assert.equal(carrierId, ref.carrier_id, 'same player on the ball');
    });

    test(`frame ${c.frame} ${version} integrity matches the notebook`, () => {
      const out = model.compute(toState(c), version), V = model.V_LOC;
      let num = 0, den = 0;
      for (let k = 0; k < model.N; k++) {
        const pAny = Math.max(out.pSucc[k], out.pKeep[k]);
        if (model.cellX[k] >= c.ball[0] - PROT_BEHIND_M) {
          num += V[k] * (1 - pAny); den += V[k];
          assert.equal(out.protect[k], 1 - pAny);
        } else assert.equal(out.protect[k], PROTECT_OUT);
      }
      assert.ok(Math.abs(out.integrity - num / den) < 1e-12, 'I = Σ V(1 − max(P_succ, P_keep)) / Σ V');
      assert.ok(Math.abs(out.integrity - c[version].integrity) < 1e-5, `notebook I ${c[version].integrity}, viewer ${out.integrity}`);
    });
  }
  test(`frame ${c.frame}: danger (most dangerous free attacker, 1 s ahead) matches the notebook`, () => {
    const s = toState(c);
    for (const v of ['v0', 'v2', 'v3']) {
      const o = model.compute(s, v);
      assert.ok(Math.abs(o.danger - c[v].danger) < 1e-6, `${v}: notebook ${c[v].danger}, viewer ${o.danger}`);
      assert.equal(c.players[o.dangerWho].id, c[v].danger_who, `${v}: same free attacker`);
      assert.equal(Math.max(...o.dangerList.map(a => a.contrib)), o.danger);
    }
    assert.equal(model.compute(s, 'v3').danger, model.compute(s, 'v2').danger, 'carries do not change danger');
  });
  test(`frame ${c.frame}: extended danger (top two free attackers, 3 s ahead) matches the notebook`, () => {
    const s = toState(c);
    for (const v of ['v0', 'v2', 'v3']) {
      const o = model.compute(s, v);
      assert.ok(Math.abs(o.dangerExt - c[v].danger_ext) < 1e-6, `${v}: notebook ${c[v].danger_ext}, viewer ${o.dangerExt}`);
      assert.deepEqual(o.dangerExtWho.map(i => c.players[i].id), c[v].danger_ext_who, `${v}: same two free attackers`);
      const shares = o.dangerExtList.map(a => a.contrib).sort((a, b) => b - a);
      assert.ok(Math.abs(o.dangerExt - (shares[0] + (shares[1] ?? 0))) < 1e-12, 'the sum of the two largest shares');
    }
    assert.equal(model.compute(s, 'v3').dangerExt, model.compute(s, 'v2').dangerExt, 'carries do not change extended danger');
  });
  test(`frame ${c.frame}: v0 and v2 have no carries; v3 is v2 plus the better of passing and carrying`, () => {
    const s = toState(c);
    for (const v of ['v0', 'v2']) { const o = model.compute(s, v); assert.ok(o.pKeep.every(x => x === 0) && o.carrier === -1, v); }
    const o2 = model.compute(s, 'v2'), pSucc2 = Float64Array.from(o2.pSucc), gain2 = Float64Array.from(o2.gain), v2 = Float64Array.from(o2.value);
    const o3 = model.compute(s, 'v3');
    for (let k = 0; k < model.N; k++) {
      assert.equal(o3.pSucc[k], pSucc2[k]); assert.equal(o3.value[k], v2[k]); assert.equal(o3.gainPass[k], gain2[k]);
      assert.ok(o3.gain[k] >= o3.gainPass[k]);
    }
    if (o3.carrier >= 0) assert.ok(o3.integrity <= o2.integrity + 1e-12, 'counting carries can only lower integrity');
  });
  test(`frame ${c.frame}: two-action integrity is finite and no higher than one-action integrity`, () => {
    const s = toState(c), base = model.compute(s, 'v3');
    const out = model.integrityTwoActions(s, base);
    assert.ok(Number.isFinite(out.integrity));
    assert.ok(out.integrity <= base.integrity + 1e-12, 'one-step protection is retained as a floor');
    let num = 0, den = 0;
    for (let k = 0; k < model.N; k++) {
      if (model.cellX[k] >= s.ball[0] - PROT_BEHIND_M) {
        assert.ok(out.protect[k] >= 0 && out.protect[k] <= 1);
        num += model.V_LOC[k] * out.protect[k]; den += model.V_LOC[k];
      } else assert.equal(out.protect[k], PROTECT_OUT);
    }
    assert.ok(Math.abs(out.integrity - num / den) < 1e-12, 'I2 is value-weighted over the current zone');
  });
}

function ref(c, version) { return c[version]; }

// ---- defender attribution: the viewer's port against the notebook engine (attribution_wip/attr_core.py)
const attrCases = JSON.parse(readFileSync(new URL('./attribution_fixtures.json', import.meta.url)));
const stateOf = (players, ball) => ({n: players.length, ids: players.map(r => r.id),
  x: Float64Array.from(players.map(r => r.x)), y: Float64Array.from(players.map(r => r.y)),
  vx: Float64Array.from(players.map(r => r.vx)), vy: Float64Array.from(players.map(r => r.vy)),
  vmax: Float64Array.from(players.map(r => r.vmax)), amax: Float64Array.from(players.map(r => r.amax)),
  att: Uint8Array.from(players.map(r => r.att ? 1 : 0)), gk: Uint8Array.from(players.map(r => r.gk ? 1 : 0)), ball});
for (const c of attrCases) {
  test(`frame ${c.frame}: defender attribution matches the notebook`, () => {
    const s = stateOf(c.players, c.ball), prev = stateOf(c.prev, c.ball);
    const out = model.attribution(s, prev);
    assert.ok(Math.abs(out.D0 - c.D0) < 1e-9, `D3 ${out.D0} vs ${c.D0}`);
    assert.deepEqual(out.runners.map(r => s.ids[r.i]), c.runners, 'same two named runners');
    const byId = new Map(out.defenders.map(d => [s.ids[d.i], d]));
    assert.equal(byId.size, c.defenders.length, 'same defenders with a look-back');
    for (const ref of c.defenders) {
      const d = byId.get(ref.id);
      assert.ok(Math.abs(d.cut - ref.cut) < 1e-9, `defender ${ref.id}: cut ${d.cut} vs ${ref.cut}`);
      if (ref.cut > 1e-9) assert.ok(Math.hypot(d.bx - ref.bx, d.by - ref.by) < 1e-9, `defender ${ref.id}: best spot`);
      assert.equal(s.ids[d.helps], ref.helps, `defender ${ref.id}: runner to help on`);
      assert.equal(d.marks >= 0 ? s.ids[d.marks] : null, ref.marks, `defender ${ref.id}: assigned runner`);
    }
  });
}
