# ---- Two-action integrity (I2): Python port of integrityTwoActions in model_viewer/public/model.js (PR #16) ----
def integrity_two_actions(st, ball, pc, carrier_id):
    """Integrity when the attack gets two actions: the best value-weighted pass and carry are projected forward
    (everyone keeps their velocity; the receiver is placed at the target), the v3 model is rerun there, and each zone
    cell keeps the larger of its one-step reach and P(first action) × the reach from there."""
    st = st.reset_index(drop=True); ball = np.asarray(ball, float)
    zone = CELLS[:, 0] >= ball[0] - 5
    ps, pk = pc["p_succ"].ravel(), pc["p_keep"].ravel() if pc.get("p_keep") is not None else np.zeros(len(CELLS))
    p1 = np.maximum(ps, pk); den = V_flat[zone].sum()
    if not den > 0:
        return np.nan, {}
    def choose(p):
        sc = np.where(zone & (p > 0), p * V_flat, -np.inf); k = int(np.argmax(sc))
        return (k, p[k]) if np.isfinite(sc[k]) else None
    att = np.where(st.attacking & ~st.gk)[0]
    if not len(att):
        return np.nan, {}
    rows = np.where((st.player_id == carrier_id).to_numpy() & st.attacking.to_numpy() & ~st.gk.to_numpy())[0]
    carrier = rows[0] if len(rows) else att[np.argmin(np.linalg.norm(st.loc[att, ["x", "y"]].to_numpy() - ball, axis=1))]
    f = facing_from_motion(st, ball); p2 = p1.copy(); info = {}
    for kind, choice in [("pass", choose(ps)), ("carry", choose(pk))]:
        if choice is None:
            continue
        k, prob = choice; cx, cy = CELLS[k]; receiver = carrier
        dist = np.hypot(cx - ball[0], cy - ball[1])
        if kind == "carry":
            dt = dist / (CARRY.get("carry_speed", 0.81) * PHYS.loc[st.player_id.iloc[carrier], "vmax"])
        else:
            dt = dist / V_BALL
            others = np.array([i for i in att if i != carrier])
            if len(others):
                T_o = time_to_reach(st.iloc[others], np.array([[cx, cy]]), f[others]).ravel()
                receiver = others[int(np.argmin(T_o))]
        if not (np.isfinite(dt) and 0 <= dt <= 8):
            continue
        nxt = st.copy()
        nxt["x"] = np.clip(st.x + st.vx * dt, -HALF_L + 0.5, HALF_L - 0.5); nxt["y"] = np.clip(st.y + st.vy * dt, -HALF_W + 0.5, HALF_W - 0.5)
        nxt.loc[receiver, ["x", "y"]] = [cx, cy]
        fut = pitch_control(nxt, np.array([cx, cy]), carrier_id=st.player_id.iloc[receiver])
        fk = fut["p_keep"].ravel() if fut.get("p_keep") is not None else 0.0
        z2 = zone & (CELLS[:, 0] >= cx - 5)
        p2 = np.where(z2, np.maximum(p2, prob * np.maximum(fut["p_succ"].ravel(), fk)), p2)
        info[kind] = (float(cx), float(cy), float(prob), int(st.player_id.iloc[receiver]))
    I2 = float((V_flat[zone] * (1 - np.clip(p2[zone], 0, 1))).sum() / den)
    return I2, info
