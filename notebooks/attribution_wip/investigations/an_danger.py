import numpy as np, pandas as pd
key = ["match", "event_id"]
M = pd.concat([pd.read_csv(f"mom_{w}.csv").assign(split=w) for w in ["train", "test"]])
D = pd.concat([pd.read_csv(f"def_{w}.csv").assign(split=w) for w in ["train", "test"]])
X = pd.read_csv("/home/claude/work_attr/extras.csv").drop(columns="split")
A = pd.concat([pd.read_csv(f"/home/claude/work_attr/attr_{w}_1s.csv") for w in ["train", "test"]])[key + ["player_id", "x", "y", "ball_x", "ball_y"]]
names = pd.read_csv("/home/claude/work_attr/names.csv").set_index("player_id").name
# ---- 1. does the attack find the named runners?
M["nt"] = M.groupby(key).event_id.transform("size")
has = M.next_pid.notna()
for sp in ["train", "test"]:
    s = M[has & (M.split == sp)]
    print(f"{sp}: next receiver is the top runner {(s.next_pid == s.R1).mean():.1%}, one of the top two {(s.next_pid.isin([]) | (s.next_pid == s.R1) | (s.next_pid == s.R2)).mean():.1%} "
          f"(chance ≈ {2/9:.0%} for two of 9 outfield attackers) · moments {len(s):,}")
# ---- 2. X should have tracked Y: who could most reduce the top runner's danger, and was it their man?
top = D.sort_values("red_R1", ascending=False).groupby(key).head(1).merge(M[key + ["R1", "R1_def", "split"]], on=key)
print("defender who could most cut the top runner's danger is the one assigned to him:", f"{(top.player_id == top.R1_def).mean():.1%}")
# ---- 3. sharper blame: runner-specific reduction for the runner the attack actually finds
D = D.merge(M[key + ["R1", "R2", "next_pid"]], on=key).merge(A, on=key + ["player_id"], how="left").merge(X[key + ["b2x", "b2y"]], on=key, how="left")
D["d_now"] = np.hypot(D.x - D.ball_x, D.y - D.ball_y); D["d_b2"] = np.hypot(D.x - D.b2x, D.y - D.b2y)
D["red_found"] = np.where(D.next_pid == D.R1, D.red_R1, np.where(D.next_pid == D.R2, D.red_R2, np.nan))
def pw(df, col):
    out = []
    for _, g in df.groupby(key):
        if len(g) < 6 or g[col].isna().any() or g[col].std() == 0 or g.d_b2.isna().any(): continue
        r = lambda v: pd.Series(v).rank().to_numpy(); a, b, c = r(g[col]), r(-g.d_b2), r(-g.d_now)
        ra = a - np.polyval(np.polyfit(c, a, 1), c); rb = b - np.polyval(np.polyfit(c, b, 1), c)
        if ra.std() > 0 and rb.std() > 0: out.append(np.corrcoef(ra, rb)[0, 1])
    o = np.array(out); return f"{o.mean():.3f} ± {1.96 * o.std() / np.sqrt(len(o)):.3f} (n {len(o):,})"
found = D[D.next_pid.isin([]) | (D.next_pid == D.R1) | (D.next_pid == D.R2)]
for sp in ["train", "test"]:
    print(f"{sp} where the ball goes, within moment beyond closeness now — total D3 they could cut: {pw(D[D.split == sp], 'missed_D')} | "
          f"same, moments where the attack finds a named runner: {pw(found[found.split == sp], 'missed_D')} | that runner's danger they could cut: {pw(found[found.split == sp], 'red_found')}")
# ---- 4. pairs
P = M.dropna(subset=["v12"])
syn = P.v12 - (P.v1 + P.v2)
print(f"pairs ({len(P):,} moments): joint move cuts {P.v12.median():.4f} (median) vs single best {P.v1.median():.4f}; "
      f"complementary (joint > sum) {(syn > 1e-6).mean():.1%}, overlapping (joint < sum) {(syn < -1e-6).mean():.1%}; "
      f"second defender's Shapley share {(0.5 * (P.v2 + P.v12 - P.v1) / P.v12.where(P.v12 > 0)).median():.2f}")
D.to_csv("D_all.csv", index=False)
