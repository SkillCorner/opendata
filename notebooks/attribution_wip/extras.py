"""For each cached state: where the ball is 1 s and 2 s later (attacking frame), the period, and player names."""
exec(open("/home/claude/work8d/base.py").read())
rows, names = [], {}
for which in ["train", "test"]:
    st_ = pd.read_csv(ROOT / f"notebooks/fitted/integrity_states_{which}_v4.csv")
    for m_, grp in st_.groupby("match"):
        g["use_match"](str(m_)); pe = g["pp"].set_index("event_id")
        for r in grp.itertuples():
            ev = pe.loc[r.event_id]; F = int(ev.frame_end); out = {"match": m_, "event_id": r.event_id, "split": which, "period": ev.period}
            for k, dt in [("b1", 10), ("b2", 20)]:
                try:
                    s2, b2 = g["frame_state"](F + dt, ev.team_id, ev.attacking_side)
                    out[f"{k}x"], out[f"{k}y"] = (b2[0], b2[1]) if b2 is not None else (np.nan, np.nan)
                except Exception:
                    out[f"{k}x"] = out[f"{k}y"] = np.nan
            rows.append(out)
        ev_all = g["events"]
        for pid, nm in ev_all[["player_id", "player_name"]].dropna().drop_duplicates().itertuples(index=False):
            names[int(pid)] = nm
        print(m_, len(rows), flush=True)
pd.DataFrame(rows).to_csv("/home/claude/work_attr/extras.csv", index=False)
pd.Series(names, name="name").rename_axis("player_id").to_csv("/home/claude/work_attr/names.csv"); print("done")
