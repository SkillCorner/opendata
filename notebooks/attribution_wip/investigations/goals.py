exec(open("/home/claude/work8d/base.py").read())
import glob, os
rows = []
mids = sorted(set(pd.read_csv(ROOT / "notebooks/fitted/integrity_states_train_v4.csv").match) | set(pd.read_csv(ROOT / "notebooks/fitted/integrity_states_test_v4.csv").match))
print("matches found:", len(mids))
for m_ in mids:
    g["use_match"](str(m_)); pp = g["pp"]
    for col in ["game_interruption_before", "game_interruption_after"]:
        hit = pp[pp[col].astype(str).str.contains("goal_for|goal_against", na=False)]
        for r in hit.itertuples():
            rows.append({"match": m_, "col": col, "tag": getattr(r, col), "event_id": r.event_id, "frame_start": r.frame_start, "frame_end": r.frame_end,
                         "team_id": r.team_id, "player": r.player_name, "end_type": r.end_type, "minute": r.minute_start})
G = pd.DataFrame(rows); print(G.groupby(["col", "tag"]).size()); G.to_csv("/home/claude/work_inv/goal_tags.csv", index=False)
print(G[G.match == 1925299].to_string())
