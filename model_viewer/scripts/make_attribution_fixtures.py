"""Reference values for the viewer's defender attribution, from the notebook engine (attribution_wip/attr_core.py).

Run from the repo root: python model_viewer/scripts/make_attribution_fixtures.py
Writes model_viewer/test/attribution_fixtures.json: four frames of Perth's goal match, each with the state 1 s earlier.
"""
import contextlib, io, json, os
from pathlib import Path
import numpy as np, pandas as pd
ROOT = Path(__file__).resolve().parents[2]
os.chdir(ROOT / "notebooks")
with contextlib.redirect_stdout(io.StringIO()):
    exec(open("attribution_wip/load_model.py").read())
    exec(open("attribution_wip/attr_core.py").read(), g)
    g["use_match"]("1925299")
pp = g["events"][g["events"].event_type == "player_possession"].sort_values("frame_start")
def players(st):
    ph = g["PHYS"].loc[st.player_id]
    return [{"id": int(r.player_id), "x": r.x, "y": r.y, "vx": r.vx, "vy": r.vy, "att": bool(r.attacking), "gk": bool(r.gk),
             "vmax": float(ph.loc[r.player_id, "vmax"]), "amax": float(ph.loc[r.player_id, "amax"])} for r in st.itertuples()]
cases = []
for frame in [44209, 44245, 44283, 12345]:
    row = pp[pp.frame_start <= frame].iloc[-1]
    st, ball = g["frame_state"](frame, row.team_id, row.attacking_side)
    prev, _ = g["frame_state"](frame - 10, row.team_id, row.attacking_side)
    m = g["Moment"](st, ball, None); fd = g["FastDanger"](m)
    c0, assigned = fd.contribs(); R = np.argsort(-c0, kind="stable")[:2]; D0 = float(c0[R].sum())
    ids = m.st.player_id.to_numpy()
    defs = []
    for d in m.movable:
        pv = prev[prev.player_id == ids[d]]
        if not len(pv): continue
        cand = g["reachable_spots"](pv, m.st.loc[d, ["x", "y"]].to_numpy(float))
        cv = np.array([fd.contribs(d, p)[0] for p in cand]); tot = np.sort(cv, axis=1)[:, ::-1][:, :2].sum(1); b = int(np.argmin(tot))
        red = (c0[None] - cv).max(0)
        defs.append({"id": int(ids[d]), "cut": max(0.0, D0 - float(tot[b])), "bx": float(cand[b, 0]), "by": float(cand[b, 1]),
                     "helps": int(fd.tg_ids[R[int(np.argmax(red[R]))]]),
                     "marks": int(fd.tg_ids[np.where(assigned == d)[0][0]]) if (assigned == d).any() else None, "n_spots": len(cand)})
    cases.append({"frame": frame, "ball": [float(ball[0]), float(ball[1])], "players": players(st), "prev": players(prev),
                  "D0": D0, "runners": [int(fd.tg_ids[k]) for k in R], "runner_c": [float(c0[k]) for k in R], "defenders": defs})
    top = max(defs, key=lambda x: x["cut"])
    print(frame, "D3", round(D0, 4), "| top:", top["id"], round(top["cut"], 4), "helps", top["helps"])
out = ROOT / "model_viewer" / "test" / "attribution_fixtures.json"
json.dump(cases, open(out, "w"), separators=(",", ":")); print("wrote", out)
