# ---- Attribution engine: v3 integrity and D3 with one defender moved (cached everyone-else terms) ----
from scipy.optimize import linear_sum_assignment as _lsa
LOOKBACK_S = 1.0
FRAMES_PER_S = 10

class Moment:
    """Everything about one moment that doesn't change when a single outfield defender moves."""
    def __init__(self, st, ball, carrier_id):
        self.st, self.ball = st.reset_index(drop=True), np.asarray(ball, float)
        st = self.st
        self.f = facing_from_motion(st, self.ball)
        self.T = time_to_reach(st, CELLS, self.f)                          # players × cells
        self.att = st.attacking.to_numpy(); self.gk = st.gk.to_numpy()
        self.def_rows = np.where(~self.att)[0]                              # all defenders, GK included (as in the model)
        self.movable = np.where(~self.att & ~self.gk)[0]                    # outfield defenders
        self.Z = np.where(CELLS[:, 0] >= self.ball[0] - 5)[0]               # integrity zone
        self.wZ = V_flat[self.Z]
        b = self.ball; cz = CELLS[self.Z]
        self.t_ball = np.linalg.norm(cz - b, axis=1) / V_BALL
        self.t_att_eff = np.maximum(self.T[self.att][:, self.Z].min(0), self.t_ball) + TIE_BREAK * self.T[self.att][:, self.Z].min(0)
        fr = np.linspace(0.15, 0.9, 8)
        pts = b[None, None, :] + fr[None, :, None] * (cz[:, None, :] - b[None, None, :])
        self.path_k = grid_index(pts)                                       # zone cells × 8
        self.t_ball_pts = np.linalg.norm(pts - b, axis=2) / V_BALL
        self.far = np.linalg.norm(pts - b, axis=2) > 2.0
        dist = np.linalg.norm(cz - b, axis=1)
        self.t_loft = dist / V_LOFT + T_HANG; self.loft_ok = dist > LOFT_MIN_DIST
        Tatt_all = self.T[self.att].min(0)
        self.t_att_loft = np.maximum(Tatt_all[self.Z], self.t_loft) + TIE_BREAK * Tatt_all[self.Z]
        # carries: the carrier's path to each zone cell, and every defender's hazard term along it
        self.car = None
        rows = np.where((st.player_id == carrier_id).to_numpy())[0] if carrier_id is not None else []
        if CARRY is not None and len(rows):
            r = rows[0]; frc = np.array(CARRY["fracs"]); xy = st[["x", "y"]].to_numpy()
            cp = xy[r][None, None, :] + frc[None, :, None] * (cz[:, None, :] - xy[r][None, None, :])
            tc = carrier_time(st, r, cp); hz = CARRY["hazard"]
            self.car = dict(k=grid_index(cp), tc=tc, dtc=np.diff(tc, axis=1).clip(0), reach=tc[:, -1] <= CARRY["max_duration_s"],
                            hk=np.pi / (np.sqrt(3) * hz["SIGMA"]), hz=hz)
            terms = self._haz_terms(self.T[self.def_rows][:, self.car["k"]])  # defenders × zone × 11
            self.haz_total = terms.sum(0); self.haz_own = dict(zip(self.def_rows, terms))
        Tdef = self.T[self.def_rows]
        self.tdef_excl = {}                                                 # earliest arrival among the OTHER defenders
        for j, d in enumerate(self.def_rows):
            if d in self.movable:
                self.tdef_excl[d] = np.delete(Tdef, j, axis=0).min(0)
        self.I0, self.pany0 = self.integrity_with(None, None)

    def _haz_terms(self, t_def_pts):
        c = self.car; hz = c["hz"]
        return hz["RATE"] * sig(c["hk"] * (hz["MARGIN"] - (t_def_pts + CARRY["def_delay"] - c["tc"][None])))

    def integrity_with(self, d, T_new):
        """Integrity with defender row d's arrival times replaced by T_new (candidates × cells); d=None: as is."""
        if d is None:
            tdef = self.T[self.def_rows].min(0)[None]; hz_sum = self.haz_total[None] if self.car else None
        else:
            tdef = np.minimum(self.tdef_excl[d][None], T_new)
            if self.car:
                hz_sum = self.haz_total[None] - self.haz_own[d][None] + self._haz_terms(T_new[:, self.car["k"]])
        tz = tdef[:, self.Z]
        p_att = sig(K_LOGIT * ((np.maximum(tz, self.t_ball) + TIE_BREAK * tz) - self.t_att_eff))
        p_int = (sig(K_LOGIT * (self.t_ball_pts[None] - tdef[:, self.path_k])) * self.far[None]).max(2)
        p_ground = (1 - p_int) * p_att
        p_loft = np.where(self.loft_ok, LOFT_CONTROL * sig(K_LOGIT * ((np.maximum(tz, self.t_loft) + TIE_BREAK * tz) - self.t_att_loft)), 0.0)
        p_any = np.maximum(p_ground, p_loft)
        if self.car:
            lam = self.car["hz"]["BASE"] + hz_sum
            seg = 0.5 * (lam[..., 1:] + lam[..., :-1]) * self.car["dtc"][None]
            p_any = np.maximum(p_any, np.where(self.car["reach"][None], np.exp(-seg.sum(2)), 0.0))
        I = (self.wZ[None] * (1 - p_any)).sum(1) / self.wZ.sum()
        return (I[0], p_any[0]) if d is None else (I, p_any)

    def danger3(self, d=None, pos=None):
        """D3 (top two free attackers, 3 s ahead), optionally with defender row d at pos."""
        st = self.st
        if d is not None:
            st = st.copy(); st.loc[d, ["x", "y"]] = pos
        att = st[st.attacking & ~st.gk].reset_index(drop=True)
        tg = att.drop(index=int(np.argmin(np.linalg.norm(att[["x", "y"]].to_numpy() - self.ball, axis=1)))).reset_index(drop=True)
        idx_def = np.where((~st.attacking) & (~st.gk))[0]
        pts = tg[["x", "y"]].to_numpy() + 3.0 * tg[["vx", "vy"]].to_numpy()
        pts[:, 0] = np.clip(pts[:, 0], -HALF_L + 0.5, HALF_L - 0.5); pts[:, 1] = np.clip(pts[:, 1], -HALF_W + 0.5, HALF_W - 0.5)
        T_da = time_to_reach(st.iloc[idx_def], pts, self.f[idx_def]); r_, c_ = _lsa(T_da)
        gs = ((np.array([HALF_L, 0.0]) - pts[c_]) * (st.iloc[idx_def][["x", "y"]].to_numpy()[r_] - pts[c_])).sum(1) > 0
        tb = np.linalg.norm(pts - self.ball, axis=1) / V_BALL
        cov = np.zeros(len(pts)); cov[c_] = sig(K_LOGIT * (tb[c_] + T_CONTROL - T_da[r_, c_])) * np.where(gs, 1.0, 0.5)
        cc = CELLS[grid_index(pts)]                                         # value at the attackers' cells, this defence
        vctx = context_value(st, cc, time_to_reach(st, cc, self.f))
        srt = np.sort(vctx * (1 - cov))[::-1]
        return float(srt[:2].sum())

    def T_for(self, d, pos):
        """Arrival times of defender row d placed at each of pos (candidates × 2), same velocity and facing."""
        row = self.st.iloc[[d]]
        p = pos[:, None, :] + row[["vx", "vy"]].to_numpy()[None] * T_REACT            # (C,1,2) reaction-projected
        vmax = PHYS.loc[row.player_id, "vmax"].to_numpy()[0]; amax = PHYS.loc[row.player_id, "amax"].to_numpy()[0] * ACC_SCALE
        diff = CELLS[None] - p; dd = np.linalg.norm(diff, axis=2); d_acc = vmax ** 2 / (2 * amax)
        t = T_REACT + np.where(dd < d_acc, np.sqrt(2 * dd / amax), vmax / amax + (dd - d_acc) / vmax)
        fdir = self.f[d] / (np.linalg.norm(self.f[d]) + 1e-9); u = diff / (dd[..., None] + 1e-9)
        return t + np.where(dd > 1.0, np.arccos(np.clip((u * fdir).sum(2), -1, 1)) / OMEGA, 0.0)


def reachable_spots(prev_row, actual_xy, lookback=LOOKBACK_S, n_across=5, around=None):
    """Spots a defender could reach in `lookback` s from their position and velocity at the look-back frame:
    momentum carries them to p0 + v0·t, and their maximum acceleration lets them end up anywhere within ½·a·t² of that,
    never further from p0 than top speed × t. About n_across spots across the disc."""
    pid = prev_row.player_id.iloc[0]
    vmax = PHYS.loc[pid, "vmax"]; amax = PHYS.loc[pid, "amax"] * ACC_SCALE
    p0 = prev_row[["x", "y"]].to_numpy()[0]; v0 = prev_row[["vx", "vy"]].to_numpy()[0]
    c = p0 + v0 * lookback; r = 0.5 * amax * lookback ** 2; step = max(2 * r / n_across, 0.1)
    if around is None:                                       # coarse grid over the whole disc
        gx, gy = np.meshgrid(np.arange(-r, r + 1e-9, step), np.arange(-r, r + 1e-9, step))
        pts = c + np.column_stack([gx.ravel(), gy.ravel()])
    else:                                                    # finer grid around given spots
        h = step / 3; o = np.array([(i * h, j * h) for i in (-1, 0, 1) for j in (-1, 0, 1) if i or j])
        pts = (np.asarray(around)[:, None, :] + o[None]).reshape(-1, 2)
    ok = (np.linalg.norm(pts - c, axis=1) <= r + 1e-9) & (np.linalg.norm(pts - p0, axis=1) <= vmax * lookback)
    ok &= (np.abs(pts[:, 0]) <= HALF_L - 0.5) & (np.abs(pts[:, 1]) <= HALF_W - 0.5)
    return np.vstack([actual_xy[None], pts[ok]])            # row 0 = where they actually are

def attribute_moment(m, st_prev, lookback=LOOKBACK_S, with_danger_drop=True):
    """Per outfield defender: missed integrity (best reachable gain with D3 not rising), and the D3 drop they could make."""
    fd = FastDanger(m); D0 = fd(); rows = []
    for d in m.movable:
        pid = m.st.player_id.iloc[d]; actual = m.st.loc[d, ["x", "y"]].to_numpy(float)
        out = {"player_id": int(pid), "x": actual[0], "y": actual[1], "I0": m.I0, "D0": D0}
        prev = st_prev[st_prev.player_id == pid] if st_prev is not None else []
        if not len(prev):
            rows.append({**out, "n_spots": 0}); continue
        cand = reachable_spots(prev, actual, lookback)
        I_c = m.integrity_with(d, m.T_for(d, cand))[0]
        top = cand[np.argsort(-I_c)[:3]]                     # refine around the three best spots
        fine = reachable_spots(prev, actual, lookback, around=top)[1:]
        if len(fine):
            cand = np.vstack([cand, fine]); I_c = np.concatenate([I_c, m.integrity_with(d, m.T_for(d, fine))[0]])
        order = np.argsort(-I_c); best = 0; D_best = D0
        for c in order:                                     # best integrity among spots where D3 doesn't rise
            if I_c[c] <= I_c[0] + 1e-12:
                break
            Dc = fd(d, cand[c])
            if Dc <= D0 + 1e-9:
                best, D_best = c, Dc; break
        out.update(n_spots=len(cand), missed_I=float(I_c[best] - I_c[0]), best_x=cand[best, 0], best_y=cand[best, 1],
                   D_at_best=D_best, missed_I_free=float(I_c.max() - I_c[0]))
        if with_danger_drop:
            coarse = cand[::max(1, len(cand) // 12)]          # about a dozen spots across the disc
            out["missed_D"] = float(max(0.0, D0 - min(fd(d, p) for p in coarse)))
        rows.append(out)
    return rows

def _arrive_np(xy, vel, vmax, amax, facing, targets):
    """time_to_reach for arrays: players (n,2) → targets (k,2)."""
    p_r = xy + vel * T_REACT
    diff = targets[None] - p_r[:, None]; d = np.linalg.norm(diff, axis=2)
    vmax = vmax[:, None]; amax = amax[:, None] * ACC_SCALE; d_acc = vmax ** 2 / (2 * amax)
    t = T_REACT + np.where(d < d_acc, np.sqrt(2 * d / amax), vmax / amax + (d - d_acc) / vmax)
    f = facing / (np.linalg.norm(facing, axis=1, keepdims=True) + 1e-9); u = diff / (d[..., None] + 1e-9)
    return t + np.where(d > 1.0, np.arccos(np.clip((u * f[:, None]).sum(2), -1, 1)) / OMEGA, 0.0)

class FastDanger:
    """D3 for one moment with any one outfield defender moved: arrays precomputed, same numbers as Moment.danger3."""
    def __init__(self, m):
        st = m.st; self.m = m
        att = st[st.attacking & ~st.gk]
        ai = att.index.to_numpy()
        near = ai[int(np.argmin(np.linalg.norm(att[["x", "y"]].to_numpy() - m.ball, axis=1)))]
        tg = np.array([i for i in ai if i != near])
        pts = st.loc[tg, ["x", "y"]].to_numpy() + 3.0 * st.loc[tg, ["vx", "vy"]].to_numpy()
        pts[:, 0] = np.clip(pts[:, 0], -HALF_L + 0.5, HALF_L - 0.5); pts[:, 1] = np.clip(pts[:, 1], -HALF_W + 0.5, HALF_W - 0.5)
        self.pts = pts; self.cc = CELLS[grid_index(pts)]
        self.tb = np.linalg.norm(pts - m.ball, axis=1) / V_BALL
        self.out_def = np.where((~st.attacking) & (~st.gk))[0]          # outfield defenders, in st order
        self.all_def = np.where(~st.attacking)[0]                       # all defenders (context value)
        xy = st[["x", "y"]].to_numpy(float); vel = st[["vx", "vy"]].to_numpy(float)
        self.xy, self.vel = xy, vel
        self.vmax = PHYS.loc[st.player_id, "vmax"].to_numpy(float); self.amax = PHYS.loc[st.player_id, "amax"].to_numpy(float)
        self.T_pts = _arrive_np(xy, vel, self.vmax, self.amax, m.f, pts)   # players × attackers' spots
        self.T_cc = _arrive_np(xy, vel, self.vmax, self.amax, m.f, self.cc)
        self.base_v = value_at(self.cc)

    def _ctx(self, dxy, T_def_cc):
        if VALUE_MODEL is None:
            return self.base_v
        vm = VALUE_MODEL; pts = self.cc
        pressure = np.clip(T_def_cc.min(0), 0, vm["pressure_cap_s"])
        nearest = np.log1p(np.clip(np.linalg.norm(pts[None] - dxy[:, None], axis=2).min(0), 0, vm["nearest_cap_m"]))
        goal = np.array([HALF_L, 0.0]); to_goal = goal - pts; to_def = dxy[:, None, :] - pts[None, :, :]
        cosang = (to_def * to_goal[None]).sum(2) / (np.linalg.norm(to_def, axis=2) * np.linalg.norm(to_goal, axis=1)[None] + 1e-9)
        closer = np.linalg.norm(dxy - goal, axis=1)[:, None] < np.linalg.norm(to_goal, axis=1)[None]
        ahead = ((cosang > np.cos(np.radians(vm["cone_deg"]))) & closer).sum(0)
        F = np.column_stack([pressure, nearest, ahead]); close = np.exp(-np.linalg.norm(to_goal, axis=1) / vm["near_goal_scale_m"])
        X = np.column_stack([F, F * close[:, None]])
        return self.base_v * np.exp(vm["intercept"] + X @ np.array(list(vm["coef"].values())))

    def __call__(self, d=None, pos=None):
        xy = self.xy.copy(); T_pts = self.T_pts.copy(); T_cc = self.T_cc.copy()
        if d is not None:
            xy[d] = pos; one = lambda tg: _arrive_np(xy[[d]], self.vel[[d]], self.vmax[[d]], self.amax[[d]], self.m.f[[d]], tg)[0]
            T_pts[d] = one(self.pts); T_cc[d] = one(self.cc)
        od = self.out_def; T_da = T_pts[od]; r_, c_ = _lsa(T_da)
        gs = ((np.array([HALF_L, 0.0]) - self.pts[c_]) * (xy[od][r_] - self.pts[c_])).sum(1) > 0
        cov = np.zeros(len(self.pts)); cov[c_] = sig(K_LOGIT * (self.tb[c_] + T_CONTROL - T_da[r_, c_])) * np.where(gs, 1.0, 0.5)
        v = self._ctx(xy[self.all_def], T_cc[self.all_def])
        srt = np.sort(v * (1 - cov))[::-1]
        return float(srt[:2].sum())

def _fd_contribs(self, d=None, pos=None, joint=None):
    """Per-runner V × (1 − covered) at 3 s, for defender d at pos (or several: joint = [(d, pos), ...])."""
    xy = self.xy.copy(); T_pts = self.T_pts.copy(); T_cc = self.T_cc.copy()
    moves = joint if joint is not None else ([(d, pos)] if d is not None else [])
    for dd, pp_ in moves:
        xy[dd] = pp_
        one = lambda tg: _arrive_np(xy[[dd]], self.vel[[dd]], self.vmax[[dd]], self.amax[[dd]], self.m.f[[dd]], tg)[0]
        T_pts[dd] = one(self.pts); T_cc[dd] = one(self.cc)
    od = self.out_def; T_da = T_pts[od]; r_, c_ = _lsa(T_da)
    gs = ((np.array([HALF_L, 0.0]) - self.pts[c_]) * (xy[od][r_] - self.pts[c_])).sum(1) > 0
    cov = np.zeros(len(self.pts)); cov[c_] = sig(K_LOGIT * (self.tb[c_] + T_CONTROL - T_da[r_, c_])) * np.where(gs, 1.0, 0.5)
    assigned = np.full(len(self.pts), -1); assigned[c_] = od[r_]
    return self._ctx(xy[self.all_def], T_cc[self.all_def]) * (1 - cov), assigned
FastDanger.contribs = _fd_contribs
_fd_init = FastDanger.__init__
def _fd_init2(self, m):
    _fd_init(self, m)
    st = m.st; att = st[st.attacking & ~st.gk]; ai = att.index.to_numpy()
    near = ai[int(np.argmin(np.linalg.norm(att[["x", "y"]].to_numpy() - m.ball, axis=1)))]
    self.tg_ids = st.player_id.to_numpy()[[i for i in ai if i != near]]
FastDanger.__init__ = _fd_init2
