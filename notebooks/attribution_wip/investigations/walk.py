exec(open("/home/claude/work8d/base.py").read())
key = ["match", "event_id"]
GT = pd.read_csv("/home/claude/work_inv/goal_tags.csv")
M = pd.concat([pd.read_csv(f"/home/claude/work_inv/mom_{w}.csv").assign(split=w) for w in ["train", "test"]])
D = pd.read_csv("/home/claude/work_inv/D_all.csv")
names = pd.read_csv("/home/claude/work_attr/names.csv").set_index("player_id").name.to_dict()
nm = lambda p: names.get(int(p), str(int(p))) if pd.notna(p) and p != -1 else "—"
out = []
for m_, gm in GT.groupby("match"):
    g["use_match"](str(m_)); pp = g["pp"].set_index("event_id")
    ga = gm[gm.col == "game_interruption_after"].sort_values("frame_end")
    goals = []
    for r in ga.itertuples():                      # one goal per cluster of goal_for tags
        if not goals or r.frame_end - goals[-1]["frame"] > 300 or r.team_id != goals[-1]["team"]:
            goals.append({"frame": r.frame_end, "team": r.team_id, "minute": r.minute})
        else:
            goals[-1]["frame"] = max(goals[-1]["frame"], r.frame_end)
    shots = gm[(gm.col == "game_interruption_before") & (gm.tag == "goal_for")]
    for gl in goals:
        sh = shots[(shots.team_id == gl["team"]) & (shots.frame_end.between(gl["frame"], gl["frame"] + 60))]
        F = int(sh.frame_end.max()) if len(sh) else gl["frame"]
        mm = M[M.match == m_].copy(); mm["frame"] = pp.loc[mm.event_id, "frame_end"].to_numpy(); mm["team"] = pp.loc[mm.event_id, "team_id"].to_numpy()
        mm["carrier"] = pp.loc[mm.event_id, "player_name"].to_numpy()
        w = mm[(mm.team == gl["team"]) & mm.frame.between(F - 120, F)].sort_values("frame")
        for r in w.itertuples():
            dd = D[(D.match == m_) & (D.event_id == r.event_id)]
            if not len(dd): continue
            t = dd.loc[dd.missed_D.idxmax()]
            trk = r.R1 if t.red_R1 >= t.red_R2 else r.R2        # of the two named runners, the one this defender could help with most
            out.append({"match": m_, "event_id": r.event_id, "goal_minute": gl["minute"], "goal_frame": F, "frame": r.frame, "s_before": round((F - r.frame) / 10, 1),
                        "on_ball": r.carrier, "D3": round(r.D0, 3), "top_runner": nm(r.R1), "runner_2": nm(r.R2), "next_receiver": nm(r.next_pid),
                        "most_blamed": nm(t.player_id), "could_cut": round(t.missed_D, 3), "should_track": nm(trk),
                        "assigned_to_top_runner": nm(r.R1_def)})
W = pd.DataFrame(out); W.to_csv("/home/claude/work_inv/walkthroughs.csv", index=False)
print(len(W), "moments across", W.groupby(["match", "goal_frame"]).ngroups, "goals")
print(W[W.match == 1925299].drop(columns=["match", "event_id", "goal_frame", "goal_minute"]).to_string(index=False))
