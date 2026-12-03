exec(open("/home/claude/work8d/base.py").read())
exec(open("/home/claude/work_inv/i2_core.py").read(), g)
import json
g["use_match"]("1925299")
for c in json.load(open("/tmp/vw/model_viewer/test/fixtures.json")):
    P = pd.DataFrame(c["players"])
    st = pd.DataFrame({"player_id": P.id, "x": P.x, "y": P.y, "vx": P.vx, "vy": P.vy, "attacking": P.att.astype(bool), "gk": P.gk.astype(bool)})
    for k in ["vmax", "amax"]:
        g["PHYS"].loc[P.id, k] = P[k].to_numpy()
    b = np.array(c["ball"]); pc = g["pitch_control"](st, b, carrier_id=c["carrier_id"])
    Z = g["CELLS"][:, 0] >= b[0] - 5; I = float((g["V_flat"][Z] * (1 - pc["p_any"].ravel()[Z])).sum() / g["V_flat"][Z].sum())
    I2, info = g["integrity_two_actions"](st, b, pc, c["carrier_id"])
    print(c["frame"], round(I, 6), round(I2, 6), info)
