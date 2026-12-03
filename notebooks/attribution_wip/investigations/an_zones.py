import numpy as np, pandas as pd
from sklearn.linear_model import LogisticRegression
M = pd.read_csv("M_int.csv")
ZN = ["box", "wide_left", "halfspace_left", "centre", "halfspace_right", "wide_right"]
# zone rectangles in the attacking frame (x toward goal at +52.5)
RECT = {"box": (36, 52.5, -20.16, 20.16), "wide_left": (-52.5, 52.5, 20.16, 34), "halfspace_left": (-52.5, 36, 9.16, 20.16),
        "centre": (-52.5, 36, -9.16, 9.16), "halfspace_right": (-52.5, 36, -20.16, -9.16), "wide_right": (-52.5, 52.5, -34, -20.16)}
def in_zone(z, x, y):
    x0, x1, y0, y1 = RECT[z]; inside = (x >= x0) & (x <= x1) & (y >= y0) & (y <= y1)
    if z in ("wide_left", "wide_right"): inside &= ~((x >= 36) & (np.abs(y) <= 20.16))
    return inside
def dist_to(z, x, y, xmin):
    x0, x1, y0, y1 = RECT[z]; x0 = np.maximum(x0, xmin)
    dx = np.maximum(0, np.maximum(x0 - x, x - x1)); dy = np.maximum(0, np.maximum(y0 - y, y - y1)); return np.hypot(dx, dy)
M = M.dropna(subset=["b2x", "ball_x"])
rows = []
for z in ZN:
    rows.append(pd.DataFrame({"match": M.match, "event_id": M.event_id, "split": M.split, "zone": z,
                              "dest": (in_zone(z, M.b2x, M.b2y) & (M.b2x >= M.ball_x - 5)).astype(int),
                              "logd": np.log1p(dist_to(z, M.ball_x, M.ball_y, M.ball_x - 5)), "w": M[f"w_{z}"], "weak": 1 - M[f"I_{z}"]}))
Zr = pd.concat(rows, ignore_index=True).dropna(subset=["weak"]); Zr = Zr[Zr.w > 0].reset_index(drop=True)
has = Zr.groupby(["match", "event_id"]).dest.transform("max") == 1; Zr = Zr[has]
print(f"moments where the ball is in one of the zones 2 s later: {Zr.groupby(['match','event_id']).ngroups:,}")
Zr = Zr.reset_index(drop=True); zd = pd.get_dummies(Zr.zone, prefix="z", dtype=float); Zr = pd.concat([Zr, zd], axis=1)
def top1(cols):
    tr, te = Zr[Zr.split == "train"], Zr[Zr.split == "test"]
    m = LogisticRegression(max_iter=3000).fit(tr[cols], tr.dest); te = te.assign(p=m.predict_proba(te[cols])[:, 1])
    pick = te.loc[te.groupby(["match", "event_id"]).p.idxmax()]
    return pick.dest.mean(), dict(zip(cols, m.coef_[0].round(2)))
base = ["logd", "w"] + list(zd.columns)
for nm, cols in [("distance + zone size + which zone", base), ("… + weakness (1 − zone integrity)", base + ["weak"])]:
    acc, coef = top1(cols); print(f"held-out: picks the zone the ball goes to {acc:.1%} | {nm} | weakness coef {coef.get('weak', '—')}")
te = Zr[Zr.split == "test"]; w = te.loc[te.groupby(["match", "event_id"]).weak.idxmax()]
print(f"weakest zone alone: {w.dest.mean():.1%} | nearest zone alone: {te.loc[te.groupby(['match','event_id']).logd.idxmin()].dest.mean():.1%} | zones per moment: {te.groupby(['match','event_id']).size().mean():.1f}")
# within moments where the ball doesn't stay in its current zone: is the zone it moves to weaker than the others it could have gone to?
# moments where the ball leaves its current zone: among the zones it could move to, is the one it picks weaker?
cur = Zr.groupby(["match", "event_id"]).logd.transform("min") == Zr.logd
mv = Zr[~cur]; mv = mv[mv.groupby(["match", "event_id"]).dest.transform("max") == 1]
for sp in ["train", "test"]:
    s = mv[mv.split == sp]
    rk = s.groupby(["match", "event_id"]).weak.rank(pct=True)
    print(f"{sp}: ball moves to another zone in {s.groupby(['match','event_id']).ngroups:,} moments; mean weakness percentile of the zone it goes to "
          f"{rk[s.dest == 1].mean():.3f} (0.5 = no preference) · picks the weakest {(s.loc[s.dest==1].weak.values >= s.groupby(['match','event_id']).weak.transform('max')[s.dest==1].values - 1e-12).mean():.1%}")
