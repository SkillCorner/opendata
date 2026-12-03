"""Attribution for every cached state (train / test): one row per outfield defender per moment."""
import sys, time
exec(open("/home/claude/work8d/base.py").read())
exec(open("/home/claude/work_attr/attr_core.py").read(), g)
which, lookback = sys.argv[1], float(sys.argv[2]) if len(sys.argv) > 2 else 1.0
sample = int(sys.argv[3]) if len(sys.argv) > 3 else None
st_ = pd.read_csv(ROOT / f"notebooks/fitted/integrity_states_{which}_v4.csv")
if sample: st_ = st_.sample(sample, random_state=7)
rows = []; t0 = time.time(); n = 0
for m_, grp in st_.groupby("match"):
    g["use_match"](str(m_)); pe = g["pp"].set_index("event_id")
    for r in grp.itertuples():
        ev = pe.loc[r.event_id]; F = int(ev.frame_end)
        s, b = g["frame_state"](F, ev.team_id, ev.attacking_side)
        if b is None: b = np.array([ev.x_end, ev.y_end])
        try:
            sp, _ = g["frame_state"](F - int(round(lookback * 10)), ev.team_id, ev.attacking_side)
        except Exception:
            sp = None                                    # no tracking at the look-back frame: no search
        if sp is not None and (len(sp) == 0 or "player_id" not in sp): sp = None
        m = g["Moment"](s, b, ev.player_id)
        rows += [dict(match=m_, event_id=r.event_id, ball_x=b[0], ball_y=b[1], **x) for x in g["attribute_moment"](m, sp, lookback)]
        n += 1
    print(m_, n, round(time.time() - t0), flush=True)
tag = f"{which}_{lookback:g}s" + (f"_n{sample}" if sample else "")
pd.DataFrame(rows).to_csv(f"/home/claude/work_attr/attr_{tag}.csv", index=False); print("done", tag)
