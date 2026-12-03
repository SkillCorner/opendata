import numpy as np, pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from scipy.stats import spearmanr
key = ["match", "event_id"]
M = pd.concat([pd.read_csv(f"mom_{w}.csv").assign(split=w) for w in ["train", "test"]])
S = pd.concat([pd.read_csv(f"/home/claude/soccer_data/notebooks/fitted/integrity_states_{w}_v4.csv") for w in ["train", "test"]])
R = pd.read_csv("/home/claude/work8d/recov.csv").drop(columns="split"); X = pd.read_csv("/home/claude/work_attr/extras.csv").drop(columns="split")
B = pd.concat([pd.read_csv(f"/home/claude/work_attr/attr_{w}_1s.csv") for w in ["train", "test"]]).groupby(key)[["ball_x", "ball_y"]].first().reset_index()
M = M.merge(S[key + ["v_ball_loc", "protc_ballgoal_V"]], on=key).merge(R, on=key, how="left").merge(X, on=key, how="left").merge(B, on=key, how="left")
print("I matches the validated integrity:", np.allclose(M.I, M.protc_ballgoal_V, atol=1e-9), "| moments", len(M))
M = M.dropna(subset=["regain"])
M["regain_now"] = ((M.regain == 1) & (M.actions_before == 0)).astype(int); M["regain5"] = ((M.regain == 1) & (M.t_change <= 5)).astype(int)
M["regain_later10"] = ((M.regain == 1) & (M.actions_before >= 1) & (M.t_change <= 10)).astype(int)
ZN = ["box", "wide_left", "halfspace_left", "centre", "halfspace_right", "wide_right"]
M["I_min"] = M[[f"I_{z}" for z in ZN]].min(1)
M["I_wmin"] = M[[f"I_{z}" for z in ZN if z != "box"]].min(1)
tr, te = M[M.split == "train"], M[M.split == "test"]
Xf = lambda d, cs: np.column_stack([np.log(d.v_ball_loc), np.log(d.v_ball_loc) ** 2] + [d[c].fillna(d[c].median()) for c in cs])
def auc(y, cs, keep=lambda d: d):
    f, t = keep(tr), keep(te); m = LogisticRegression(max_iter=3000).fit(Xf(f, cs), f[y]); return t[y].to_numpy(), m.predict_proba(Xf(t, cs))[:, 1], m.coef_[0]
def gain(y, a, b, keep=lambda d: d, n=400):
    ya, pa, _ = auc(y, a, keep); yb, pb, cb = auc(y, b, keep); r = np.random.default_rng(2); bs = []
    for _ in range(n):
        i = r.integers(0, len(ya), len(ya)); bs.append(roc_auc_score(ya[i], pb[i]) - roc_auc_score(ya[i], pa[i]))
    A0, A1 = roc_auc_score(ya, pa), roc_auc_score(yb, pb)
    return f"{A0:.3f} → {A1:.3f} ({A1 - A0:+.3f}; {np.percentile(bs, 2.5):+.3f} to {np.percentile(bs, 97.5):+.3f})"
kept = lambda d: d[d.actions_before >= 1]
print("\n== Two-action integrity (held-out; fitted on training) ==")
print("ρ(I, I2) =", round(spearmanr(te.I, te.I2).statistic, 3), "| median I − I2 =", round((te.I - te.I2).median(), 3))
for y, k in [("regain_now", lambda d: d), ("regain5", lambda d: d), ("regain_later10", kept)]:
    print(f"{y:15s} location+I2 vs location: {gain(y, [], ['I2'], k)} | adding I2 to location+I: {gain(y, ['I'], ['I', 'I2'], k)} | adding I to location+I2: {gain(y, ['I2'], ['I2', 'I'], k)}")
print("\n== Zones: does the weakest zone add to overall integrity (prospective)? ==")
for y, k in [("regain_now", lambda d: d), ("regain5", lambda d: d), ("regain_later10", kept)]:
    print(f"{y:15s} + weakest zone: {gain(y, ['I'], ['I', 'I_min'], k)} | + all six zones: {gain(y, ['I'], ['I'] + [f'I_{z}' for z in ZN], k)}")
M.to_csv("M_int.csv", index=False)
