import numpy as np, pandas as pd
from scipy.stats import spearmanr
A = pd.concat([pd.read_csv("attr_train_1s.csv").assign(split="train"), pd.read_csv("attr_test_1s.csv").assign(split="test")])
A = A[A.n_spots > 0].copy()
X = pd.read_csv("extras.csv"); A = A.merge(X.drop(columns="split"), on=["match", "event_id"], how="left")
key = ["match", "event_id"]
print(f"{len(A):,} defender-moments · {A.groupby(key).ngroups:,} moments")
# --- A. does blame point to where the attack goes next?
A["d_now"] = np.hypot(A.x - A.ball_x, A.y - A.ball_y)
for k in ["b1", "b2"]:
    A[f"d_{k}"] = np.hypot(A.x - A[f"{k}x"], A.y - A[f"{k}y"])
res = {}
for nm, col in [("most missed integrity", "missed_I"), ("nearest the ball now (baseline)", "neg_d_now"), ("random defender", "rand")]:
    A["neg_d_now"] = -A.d_now; A["rand"] = np.random.default_rng(0).random(len(A))
    top = A.loc[A.groupby(key)[col].idxmax()] if False else A.sort_values(col, ascending=False).groupby(key).head(1)
    sub = A.dropna(subset=["d_b2"])
    rk = sub.groupby(key)["d_b2"].rank(method="first")
    sub = sub.assign(rk=rk)
    t2 = sub.sort_values(col, ascending=False).groupby(key).head(1)
    res[nm] = {"among 3 nearest to the ball 2 s later": (t2.rk <= 3).mean(), "median distance to it (m)": t2.d_b2.median()}
print(pd.DataFrame(res).T.round(3).to_string())
# within-moment rank correlation, beyond distance to the ball now
def partial_within(df):
    out = []
    for _, g_ in df.groupby(key):
        if g_.d_b2.isna().any() or len(g_) < 6: continue
        r = lambda v: pd.Series(v).rank().to_numpy()
        a, b, c = r(g_.missed_I), r(-g_.d_b2), r(-g_.d_now)
        ra = a - np.polyval(np.polyfit(c, a, 1), c); rb = b - np.polyval(np.polyfit(c, b, 1), c)
        if ra.std() > 0 and rb.std() > 0: out.append(np.corrcoef(ra, rb)[0, 1])
    return np.array(out)
for sp in ["train", "test"]:
    pw = partial_within(A[A.split == sp]); print(sp, "within-moment ρ(missed integrity, closeness to the ball 2 s later | closeness now): mean", pw.mean().round(3), "±", (1.96 * pw.std() / np.sqrt(len(pw))).round(3), "n", len(pw))
# --- B. split-half reliability: per player, first vs second half
P = A.groupby(["player_id", "period"]).missed_I.agg(["mean", "size"]).reset_index()
W = P.pivot(index="player_id", columns="period", values="mean"); Nn = P.pivot(index="player_id", columns="period", values="size")
ok = (Nn[1] >= 30) & (Nn[2] >= 30)
print(f"split-half (period 1 vs 2), {ok.sum()} players with ≥30 defending moments in each: ρ =", round(spearmanr(W.loc[ok, 1], W.loc[ok, 2]).statistic, 3))
P2 = A.assign(half=A.groupby("player_id").cumcount() % 2).groupby(["player_id", "half"]).missed_I.agg(["mean", "size"]).reset_index()
W2 = P2.pivot(index="player_id", columns="half", values="mean"); N2 = P2.pivot(index="player_id", columns="half", values="size")
ok2 = (N2[0] >= 30) & (N2[1] >= 30)
print(f"split-half (alternate moments), {ok2.sum()} players: ρ =", round(spearmanr(W2.loc[ok2, 0], W2.loc[ok2, 1]).statistic, 3))
A.to_csv("A_all.csv", index=False)
