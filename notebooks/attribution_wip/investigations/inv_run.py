"""Per moment: zone integrities, two-action integrity, next receiver, and runner-level danger attribution."""
import sys, time
exec(open("/home/claude/work8d/base.py").read())
exec(open("/home/claude/work_attr/attr_core.py").read(), g)
exec(open("/home/claude/work_inv/i2_core.py").read(), g)
which = sys.argv[1]
C = g["CELLS"]; V = g["V_flat"]
BOX = (C[:, 0] >= 36.0) & (np.abs(C[:, 1]) <= 20.16)
LANES = {"wide_left": C[:, 1] > 20.16, "halfspace_left": (C[:, 1] > 9.16) & (C[:, 1] <= 20.16), "centre": np.abs(C[:, 1]) <= 9.16,
         "halfspace_right": (C[:, 1] < -9.16) & (C[:, 1] >= -20.16), "wide_right": C[:, 1] < -20.16}
ZONES = {"box": BOX, **{k: v & ~BOX for k, v in LANES.items()}}
st_ = pd.read_csv(ROOT / f"notebooks/fitted/integrity_states_{which}_v4.csv")
M, D = [], []; t0 = time.time(); n = 0
for m_, grp in st_.groupby("match"):
    g["use_match"](str(m_)); pp = g["pp"].sort_values("frame_start").reset_index(drop=True); pe = pp.set_index("event_id")
    nxt = dict(zip(pp.event_id, zip(pp.player_id.shift(-1), pp.team_id.shift(-1))))
    for r in grp.itertuples():
        ev = pe.loc[r.event_id]; F = int(ev.frame_end); pid = ev.player_id
        s, b = g["frame_state"](F, ev.team_id, ev.attacking_side)
        if b is None: b = np.array([ev.x_end, ev.y_end])
        pc = g["pitch_control"](s, b, carrier_id=pid); pany = pc["p_any"].ravel(); Zi = C[:, 0] >= b[0] - 5
        row = {"match": m_, "event_id": r.event_id, "I": float((V[Zi] * (1 - pany[Zi])).sum() / V[Zi].sum())}
        for zn, mask in ZONES.items():
            w = mask & Zi
            row[f"I_{zn}"] = float((V[w] * (1 - pany[w])).sum() / V[w].sum()) if V[w].sum() > 1e-9 else np.nan
            row[f"w_{zn}"] = float(V[w].sum() / V[Zi].sum())
        row["I2"], info = g["integrity_two_actions"](s, b, pc, pid)
        np_, nt = nxt.get(r.event_id, (np.nan, np.nan)); row["next_pid"] = np_ if nt == ev.team_id else np.nan
        # runner-level danger attribution
        m = g["Moment"](s, b, pid); fd = g["FastDanger"](m); c0, asg0 = fd.contribs()
        order = np.argsort(-c0); R = order[:2]; row.update(D0=float(c0[R].sum()), R1=int(fd.tg_ids[R[0]]), R2=int(fd.tg_ids[R[1]]) if len(R) > 1 else -1,
                                                           R1_c=float(c0[R[0]]), R2_c=float(c0[R[1]]) if len(R) > 1 else np.nan,
                                                           R1_def=int(s.reset_index(drop=True).player_id.iloc[asg0[R[0]]]) if asg0[R[0]] >= 0 else -1)
        try:
            sp, _ = g["frame_state"](F - 10, ev.team_id, ev.attacking_side)
            if len(sp) == 0 or "player_id" not in sp: sp = None
        except Exception:
            sp = None
        best = {}
        if sp is not None:
            for d in m.movable:
                dpid = m.st.player_id.iloc[d]; prev = sp[sp.player_id == dpid]
                if not len(prev): continue
                cand = g["reachable_spots"](prev, m.st.loc[d, ["x", "y"]].to_numpy(float))
                cv = np.array([fd.contribs(d, p)[0] for p in cand])                   # spots × runners
                tot = np.sort(cv, axis=1)[:, ::-1][:, :2].sum(1)
                red = c0[None] - cv                                                  # reduction of each runner's danger
                rr = {"match": m_, "event_id": r.event_id, "player_id": int(dpid), "missed_D": float(max(0.0, row["D0"] - tot.min())),
                      "red_R1": float(max(0.0, red[:, R[0]].max())), "red_R2": float(max(0.0, red[:, R[1]].max())) if len(R) > 1 else 0.0,
                      "assigned_runner": int(fd.tg_ids[np.where(asg0 == d)[0][0]]) if (asg0 == d).any() else -1,
                      "best_runner": int(fd.tg_ids[int(np.argmax(red.max(0)))]), "best_runner_red": float(max(0.0, red.max()))}
                D.append(rr); best[d] = (cand, rr["missed_D"])
            if len(best) >= 2:                                                       # the two defenders who could do most, moved together
                (d1, (c1, v1)), (d2, (c2, v2)) = sorted(best.items(), key=lambda kv: -kv[1][1])[:2]
                s1, s2 = c1[::max(1, len(c1) // 10)], c2[::max(1, len(c2) // 10)]
                tot = lambda mv: np.sort(fd.contribs(joint=mv)[0])[::-1][:2].sum()
                v1c = row["D0"] - min(tot([(d1, p)]) for p in s1); v2c = row["D0"] - min(tot([(d2, p)]) for p in s2)
                v12 = row["D0"] - min(tot([(d1, p), (d2, q)]) for p in s1 for q in s2)
                row.update(pair_d1=int(m.st.player_id.iloc[d1]), pair_d2=int(m.st.player_id.iloc[d2]), v1=v1c, v2=v2c, v12=v12)
        M.append(row); n += 1
    print(m_, n, round(time.time() - t0), flush=True)
pd.DataFrame(M).to_csv(f"/home/claude/work_inv/mom_{which}.csv", index=False); pd.DataFrame(D).to_csv(f"/home/claude/work_inv/def_{which}.csv", index=False); print("done")
