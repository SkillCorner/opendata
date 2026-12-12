import { F, frameIndexAt, formatClock, interpolationAmount, scoreAt, kitColors, goalMarkers, cardMarkers, adjacentEvent, eventLeadInFrame } from './replay-core.js';
import { AnalyticsView } from './analytics.js';
import { SeasonComparison } from './season.js';

const $ = id => document.getElementById(id);
// Slider positions are base-2 exponents: each equal step doubles the speed.
const playbackSpeed = () => 2 ** Number($('speed').value);
const canvas = $('pitch');
const ctx = canvas.getContext('2d');
let homeKit = kitColors(null, '#f2be7d'), awayKit = kitColors(null, '#8ab8f5');
let metadata = null, players = new Map(), frames = [], playhead = 0;
let playing = false, ready = false, lastTime = null, controller;
let width = 1000, height = 560, lastUiUpdate = 0;
const transportIds = ['timeline', 'first-half', 'second-half', 'play', 'restart', 'back', 'forward', 'step', 'step-back', 'prev-event', 'next-event', 'show-speed'];
const analytics = new AnalyticsView($('analytics-canvas'), $('chart-readout'), seek);
const seasonComparison = new SeasonComparison();
const THEME_STORAGE_KEY = 'touchline-theme';
const isLightTheme = () => document.documentElement.dataset.theme === 'light';
function applyTheme(theme, persist = true) {
  const light = theme === 'light';
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', light ? '#eff4f0' : '#0d1412');
  const button = $('theme-toggle');
  if (button) {
    button.setAttribute('aria-checked', String(light));
    button.setAttribute('aria-label', light ? 'Switch to dark theme' : 'Switch to light theme');
  }
  if (persist) try { localStorage.setItem(THEME_STORAGE_KEY, light ? 'light' : 'dark'); } catch { /* Storage can be unavailable. */ }
  draw();
  analytics.draw();
}
let savedTheme = 'dark';
try {
  const stored = localStorage.getItem(THEME_STORAGE_KEY);
  if (stored === 'light' || stored === 'dark') savedTheme = stored;
} catch { /* Storage can be unavailable. */ }
applyTheme(savedTheme, false);
$('theme-toggle')?.addEventListener('click', () => applyTheme(isLightTheme() ? 'dark' : 'light'));
let matchEvents = [];
let navigationEventFrame = null;
let navigationLandingFrame = null;
const navigationOrigin = () => navigationEventFrame !== null && playhead <= Math.max(navigationEventFrame, navigationLandingFrame) ? navigationEventFrame : playhead;

function setPlaying(value) {
  playing = Boolean(value && ready);
  lastTime = null;
  $('play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
  document.body.classList.toggle('playing', playing);
}

function createGoalIcon(size = 13) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.3');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('goal-icon');
  const circle = document.createElementNS(ns, 'circle');
  circle.setAttribute('cx', '8'); circle.setAttribute('cy', '8'); circle.setAttribute('r', '6.5');
  const poly = document.createElementNS(ns, 'polygon');
  poly.setAttribute('points', '8,5.2 10.6,7.1 9.6,10.2 6.4,10.2 5.4,7.1');
  poly.setAttribute('fill', 'currentColor'); poly.setAttribute('stroke', 'none');
  svg.append(circle, poly);
  return svg;
}

const firstFrame = () => frames[0]?.[F.FRAME] ?? 0;
const lastFrame = () => frames.at(-1)?.[F.FRAME] ?? 0;

const eventFilters = [...document.querySelectorAll('[data-event-kind]')];
function enabledEvents() {
  const kinds = new Set(eventFilters.filter(input => input.checked).map(input => input.dataset.eventKind));
  return matchEvents.filter(event => kinds.has(event.kind));
}
function updateEventNavigation() {
  const events = enabledEvents();
  for (const [id, direction, label] of [['prev-event', -1, 'Previous'], ['next-event', 1, 'Next']]) {
    const event = ready ? adjacentEvent(events, navigationOrigin(), direction) : null;
    const landing = event ? eventLeadInFrame(frames, event.frame) : null;
    $(id).disabled = landing === null;
    $(id).title = event ? `${label}: ${event.label} · ${landing === null ? 'No tracking available after this event’s lead-in' : 'Up to 10-second lead-in; skips to available tracking'}` : `No ${label.toLowerCase()} event for the selected filters`;
  }
}
function renderGoalMarkers() {
  const visible = enabledEvents();
  updateEventNavigation();
  const groups = new Map();
  for (const event of visible) {
    const key = `${event.kind}:${event.team}:${event.frame}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(event);
  }
  $('goal-markers').hidden = false;
  $('goal-markers').replaceChildren(...Array.from(groups.values(), group => {
    const event = group[0], button = document.createElement('button');
    button.type = 'button'; button.className = `goal-marker ${event.team}-goal ${event.kind}-marker`;
    button.style.left = `${event.position * 100}%`; button.dataset.frame = event.frame;
    if (event.kind === 'goal') button.append(createGoalIcon(13));
    else { const icon = document.createElement('i'); icon.className = `card-icon ${event.kind}-card`; button.append(icon); }
    if (group.length > 1) { const badge = document.createElement('span'); badge.className = 'marker-count'; badge.textContent = group.length; button.append(badge); }
    button.title = group.map(e => e.label).join('\n'); button.setAttribute('aria-label', `Seek to ${button.title}`);
    button.addEventListener('click', () => seekEvent(event)); return button;
  }));
  $('event-list').replaceChildren(...visible.map(event => {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'event-row';
    const minute = document.createElement('time'); minute.textContent = event.timeLabel;
    const icon = event.kind === 'goal' ? createGoalIcon(14) : Object.assign(document.createElement('span'), { className: `card-icon ${event.kind}-card` });
    const info = document.createElement('span'); info.textContent = event.name;
    const team = document.createElement('small'); team.textContent = `${metadata[`${event.team}_team`].short_name}${event.staff ? ' · staff' : ''}${event.ownGoal ? ' · own goal' : ''}`;
    button.append(minute, icon, info, team); button.title = event.label; button.addEventListener('click', () => seekEvent(event)); return button;
  }));
  if (!visible.length) $('event-list').textContent = 'No events for the selected filters.';
  $('event-summary').textContent = `${matchEvents.filter(e => e.kind === 'goal').length} goals · ${matchEvents.filter(e => e.kind === 'yellow').length} yellow · ${matchEvents.filter(e => e.kind === 'red').length} red`;
}

function prepareEvents() {
  const goals = goalMarkers(metadata.replay_score.timeline, frames).map(goal => {
    const timeLabel = goal.reportedMinute ? `${goal.reportedMinute}′` : formatClock(goal.clock);
    const name = goal.scorer || 'Scorer not recorded';
    return { ...goal, kind: 'goal', timeLabel, name,
      label: `${timeLabel} · ${name}${goal.ownGoal ? ' (own goal)' : ''} · ${metadata[`${goal.team}_team`].short_name} · ${goal.home}–${goal.away} · ${goal.timing === 'score_observation' ? 'first recorded score; exact goal time unavailable' : 'approximate goal timing'}` };
  });
  const cards = cardMarkers(metadata.replay_cards || [], frames).map(card => ({ ...card,
    label: `${card.timeLabel} · ${card.type} · ${card.name} · ${metadata[`${card.team}_team`].short_name} · ${card.timingNote}` }));
  matchEvents = [...goals, ...cards].sort((a, b) => a.frame - b.frame);
  $('goal-count').textContent = goals.length;
  $('yellow-count').textContent = cards.filter(c => c.kind === 'yellow').length;
  $('red-count').textContent = cards.filter(c => c.kind === 'red').length;
  $('report-source').href = metadata.replay_source?.url || 'https://www.ultimatealeague.com/';
  renderGoalMarkers();
}

function seekEvent(event) {
  const landing = event ? eventLeadInFrame(frames, event.frame) : null;
  if (landing !== null) seek(landing, event.frame);
}

function seek(sourceFrame, eventFrame = null) {
  if (!ready) return;
  navigationEventFrame = eventFrame;
  playhead = Math.max(firstFrame(), Math.min(lastFrame(), sourceFrame));
  navigationLandingFrame = eventFrame === null ? null : playhead;
  lastTime = null;
  draw();
  updateUi();
}

function updateUi() {
  if (!ready) return;
  const index = frameIndexAt(frames, playhead);
  const frame = frames[index];
  const fraction = interpolationAmount(frame, frames[index + 1], playhead);
  const clock = frame[F.CLOCK] === null ? null : frame[F.CLOCK] + fraction / 10;
  $('clock').textContent = formatClock(clock === null ? null : Math.floor(clock));
  $('period-label').textContent = playhead >= lastFrame() ? 'FT' : frame[F.PERIOD] === 1 ? '1H' : frame[F.PERIOD] === 2 ? '2H' : `P${frame[F.PERIOD]}`;
  const score = scoreAt(metadata.replay_score?.timeline || [], playhead);
  const scoreKey = `${score.home}:${score.away}`;
  if ($('current-score').dataset.score !== scoreKey) {
    $('current-score').dataset.score = scoreKey;
    $('home-score').textContent = score.home;
    $('away-score').textContent = score.away;
    $('current-score').setAttribute('aria-label', `${metadata.home_team.short_name} ${score.home}, ${metadata.away_team.short_name} ${score.away}`);
  }
  $('goal-banner').hidden = !score.team || score.timing === 'score_observation' || playhead - score.frame >= 50;
  $('goal-team').textContent = score.team ? metadata[`${score.team}_team`].short_name : '';
  $('goal-scorer').textContent = score.scorer || 'Scorer not recorded';
  $('goal-minute').textContent = score.reportedMinute ? `${score.reportedMinute}′` : '';
  $('goal-type').textContent = score.ownGoal ? 'OWN GOAL' : score.penalty ? 'PENALTY' : 'GOAL';
  const hasBall = Number.isFinite(frame[F.BX]) && Number.isFinite(frame[F.BY]);
  const ballZ = hasBall && Number.isFinite(frame[F.BZ]) ? ` · ${frame[F.BZ].toFixed(1)}m` : '';
  $('ball-status').textContent = hasBall ? `${frame[F.BD] ? 'Ball' : 'Ball est.'}${ballZ}` : 'Ball · —';
  $('ball-status').classList.toggle('estimated', hasBall && !frame[F.BD]);
  const owner = players.get(frame[F.OWNER]);
  const possessionTeam = frame[F.GROUP] === 'home team' ? metadata.home_team : frame[F.GROUP] === 'away team' ? metadata.away_team : null;
  $('possession-label').textContent = owner ? `On ball · ${owner.short_name}` : possessionTeam ? `Possession · ${possessionTeam.short_name}` : '';
  $('timeline').value = playhead;
  const pct = ((playhead - firstFrame()) / Math.max(1, lastFrame() - firstFrame())) * 100;
  $('timeline').style.setProperty('--progress', `${Math.max(0, Math.min(100, pct))}%`);
  for (const marker of $('goal-markers').children) marker.classList.toggle('past', Number(marker.dataset.frame) <= playhead);
  $('timeline').setAttribute('aria-valuetext', `${$('period-label').textContent}, ${formatClock(clock)}`);
  $('elapsed').textContent = `${formatClock((playhead - firstFrame()) / 10)} / ${formatClock((lastFrame() - firstFrame()) / 10)}`;
  $('frame-label').textContent = `Frame ${frame[F.FRAME].toLocaleString()} · ${frame[F.PLAYERS].length / 4} players`;
  $('first-half').classList.toggle('active', frame[F.PERIOD] === 1);
  $('second-half').classList.toggle('active', frame[F.PERIOD] === 2);
  const direction = metadata.home_team_side?.[frame[F.PERIOD] - 1];
  $('direction-label').textContent = direction === 'left_to_right' ? 'Home attacks →' : direction === 'right_to_left' ? '← Home attacks' : '';
  updateEventNavigation();
  if ($('show-analytics').checked) analytics.setPosition(playhead);
}

function draw() {
  const light = isLightTheme();
  const pitch = light
    ? { surround: '#2d693e', stripeA: '#3b824e', stripeB: '#428b56', line: '#ffffffc8', spot: '#ffffffde', goal: '#ffffffcc', net: '#ffffff36', ownerRing: '#ffffffd9', labelBg: '#fffffff0', labelText: '#14231b', estBallFill: '#fff6da', estBallStroke: '#c97a00' }
    : { surround: '#1c3928', stripeA: '#285035', stripeB: '#2b5438', line: '#acc5aa85', spot: '#b3c9ac', goal: '#b5c9b384', net: '#a9c0a52a', ownerRing: '#e7f8d580', labelBg: '#102017dd', labelText: '#e5f2dc', estBallFill: '#263c29', estBallStroke: '#ffd47b' };
  const length = metadata?.pitch_length || 105;
  const pitchWidth = metadata?.pitch_width || 68;
  const scale = Math.min(width / (length + 6.5), height / (pitchWidth + 6.5));
  const cx = width / 2, cy = height / 2;
  const px = x => cx + x * scale;
  const py = y => cy - y * scale;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = pitch.surround; ctx.fillRect(0, 0, width, height);
  for (let i = 0; i < 18; i++) {
    ctx.fillStyle = i % 2 ? pitch.stripeA : pitch.stripeB;
    ctx.fillRect(px(-length / 2 + i * length / 18), py(pitchWidth / 2), length / 18 * scale + .4, pitchWidth * scale);
  }
  ctx.strokeStyle = pitch.line; ctx.lineWidth = Math.max(1, scale * .16);
  const rect = (x, y, w, h) => ctx.strokeRect(px(x), py(y), w * scale, h * scale);
  const line = (x1, y1, x2, y2) => { ctx.beginPath(); ctx.moveTo(px(x1), py(y1)); ctx.lineTo(px(x2), py(y2)); ctx.stroke(); };
  const circle = (x, y, r, fill = false) => {
    ctx.beginPath(); ctx.arc(px(x), py(y), r * scale, 0, Math.PI * 2);
    if (fill) ctx.fill(); else ctx.stroke();
  };
  rect(-length / 2, pitchWidth / 2, length, pitchWidth);
  line(0, -pitchWidth / 2, 0, pitchWidth / 2);
  circle(0, 0, 9.15);
  ctx.fillStyle = pitch.spot; circle(0, 0, .25, true);
  rect(-length / 2, 20.16, 16.5, 40.32);
  rect(length / 2 - 16.5, 20.16, 16.5, 40.32);
  rect(-length / 2, 9.16, 5.5, 18.32);
  rect(length / 2 - 5.5, 9.16, 5.5, 18.32);
  circle(-length / 2 + 11, 0, .25, true); circle(length / 2 - 11, 0, .25, true);
  const angle = Math.acos(5.5 / 9.15);
  ctx.beginPath(); ctx.arc(px(-length / 2 + 11), py(0), 9.15 * scale, -angle, angle); ctx.stroke();
  ctx.beginPath(); ctx.arc(px(length / 2 - 11), py(0), 9.15 * scale, Math.PI - angle, Math.PI + angle); ctx.stroke();
  for (const [x, y, start] of [[-length / 2, pitchWidth / 2, 0], [length / 2, pitchWidth / 2, Math.PI / 2], [length / 2, -pitchWidth / 2, Math.PI], [-length / 2, -pitchWidth / 2, Math.PI * 1.5]]) {
    ctx.beginPath(); ctx.arc(px(x), py(y), scale, start, start + Math.PI / 2); ctx.stroke();
  }
  ctx.strokeStyle = pitch.goal;
  rect(-length / 2 - 2.2, 3.66, 2.2, 7.32); rect(length / 2, 3.66, 2.2, 7.32);
  // Goal netting is deliberately quiet so the movement remains the focus.
  ctx.strokeStyle = pitch.net; ctx.lineWidth = .5;
  for (let y = -3; y <= 3; y += .75) {
    line(-length / 2 - 2.2, y, -length / 2, y); line(length / 2, y, length / 2 + 2.2, y);
  }
  if (!ready) return;
  const index = frameIndexAt(frames, playhead);
  const frame = frames[index], next = frames[index + 1];
  const amount = interpolationAmount(frame, next, playhead);
  const nextPlayers = new Map();
  if (amount) for (let i = 0; i < next[F.PLAYERS].length; i += 4) nextPlayers.set(next[F.PLAYERS][i], i);
  const list = frame[F.PLAYERS];
  const radius = Math.max(6, scale * 1.38);
  for (let i = 0; i < list.length; i += 4) {
    const id = list[i], player = players.get(id);
    const j = nextPlayers.get(id);
    const x = list[i + 1] + (j === undefined ? 0 : (next[F.PLAYERS][j + 1] - list[i + 1]) * amount);
    const y = list[i + 2] + (j === undefined ? 0 : (next[F.PLAYERS][j + 2] - list[i + 2]) * amount);
    const kit = player ? (player.team_id === metadata.home_team.id ? homeKit : awayKit) : kitColors(null, '#d8dcd3');
    const color = kit.jersey;
    const detected = list[i + 3];
    ctx.save();
    const vx = frame[F.MOTION]?.[i / 2], vy = frame[F.MOTION]?.[i / 2 + 1];
    if ($('show-speed').checked && playhead - frame[F.FRAME] < 1 && Number.isFinite(vx) && Number.isFinite(vy)) {
      const speed = Math.hypot(vx, vy);
      if (speed >= .5 && speed <= 12.501) {
        const dx = vx / speed, dy = -vy / speed;
        const startX = px(x) + dx * (radius + 2), startY = py(y) + dy * (radius + 2);
        const arrowLength = Math.max(5, speed * .65 * scale);
        const endX = startX + dx * arrowLength, endY = startY + dy * arrowLength;
        const head = Math.max(4, scale * .75);
        ctx.globalAlpha = detected ? .95 : .65;
        ctx.lineCap = 'round';
        if (!detected) ctx.setLineDash([3, 2]);
        ctx.beginPath(); ctx.moveTo(startX, startY); ctx.lineTo(endX, endY);
        ctx.strokeStyle = kit.outline; ctx.lineWidth = 3.5; ctx.stroke();
        ctx.strokeStyle = color; ctx.lineWidth = 1.8; ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath(); ctx.moveTo(endX, endY);
        ctx.lineTo(endX - dx * head - dy * head * .5, endY - dy * head + dx * head * .5);
        ctx.lineTo(endX - dx * head + dy * head * .5, endY - dy * head - dx * head * .5);
        ctx.closePath(); ctx.fillStyle = color; ctx.fill(); ctx.strokeStyle = kit.outline; ctx.lineWidth = .7; ctx.stroke();
        const label = Math.round(speed * 3.6).toString();
        const labelX = endX + dx * 10, labelY = endY + dy * 10;
        const speedFont = Math.max(10.5, scale * 1.2);
        ctx.font = `600 ${speedFont}px system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        const labelWidth = ctx.measureText(label).width;
        ctx.fillStyle = pitch.labelBg; ctx.fillRect(labelX - labelWidth / 2 - 3, labelY - speedFont * 0.65, labelWidth + 6, speedFont * 1.3);
        ctx.fillStyle = pitch.labelText; ctx.fillText(label, labelX, labelY);
      }
    }
    ctx.restore(); ctx.save();
    if (id === frame[F.OWNER]) {
      ctx.strokeStyle = pitch.ownerRing; ctx.lineWidth = light ? 2 : 1.8;
      ctx.beginPath(); ctx.arc(px(x), py(y), radius + 4, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.globalAlpha = detected ? 1 : .68;
    ctx.fillStyle = color; ctx.strokeStyle = kit.outline;
    ctx.lineWidth = detected ? 1.6 : 1.2;
    if (!detected) ctx.setLineDash([2.5, 2]);
    ctx.beginPath(); ctx.arc(px(x), py(y), radius, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = kit.number; ctx.font = `700 ${Math.max(9, radius * 1.04)}px system-ui`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(player?.number ?? '·', px(x), py(y) + .5);
    ctx.restore();
    if ($('show-names').checked && player) {
      const name = player.short_name || player.last_name;
      const nameFont = Math.max(11, scale * 1.35);
      ctx.font = `600 ${nameFont}px system-ui`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      const textWidth = ctx.measureText(name).width;
      ctx.fillStyle = light ? '#fffffff0' : '#102017e0'; ctx.fillRect(px(x) - textWidth / 2 - 4, py(y) + radius + 3, textWidth + 8, nameFont + 4);
      ctx.fillStyle = light ? '#14231b' : '#edf3eb'; ctx.fillText(name, px(x), py(y) + radius + 5);
    }
  }
  if (Number.isFinite(frame[F.BX]) && Number.isFinite(frame[F.BY])) {
    const lerp = key => frame[key] + (amount && Number.isFinite(next[key]) ? (next[key] - frame[key]) * amount : 0);
    const x = px(lerp(F.BX)), y = py(lerp(F.BY));
    ctx.save(); ctx.shadowBlur = 8; ctx.shadowColor = '#000a';
    ctx.fillStyle = frame[F.BD] ? '#fff' : pitch.estBallFill; ctx.strokeStyle = frame[F.BD] ? '#15291c' : pitch.estBallStroke; ctx.lineWidth = 1.6;
    if (!frame[F.BD]) ctx.setLineDash([2.5, 1.5]);
    ctx.beginPath(); ctx.arc(x, y, Math.max(4, scale * .72), 0, Math.PI * 2); ctx.fill(); ctx.stroke(); ctx.restore();
  }
}

new ResizeObserver(() => {
  const rect = canvas.getBoundingClientRect();
  width = rect.width; height = rect.height;
  const ratio = Math.min(devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0); draw();
}).observe(canvas);

async function loadMatch(id) {
  controller?.abort();
  const request = new AbortController(); controller = request;
  ready = false; setPlaying(false); frames = []; metadata = null; players.clear();
  matchEvents = []; navigationEventFrame = null; analytics.setData(null, []); seasonComparison.setData(null); $('event-list').replaceChildren();
  transportIds.forEach(id => { $(id).disabled = true; });
  $('loading').hidden = false; $('retry').hidden = true; $('load-progress').hidden = false;
  $('load-progress').value = 0; $('loading-title').textContent = 'Loading the match';
  $('loading-detail').textContent = 'Reading tracking data and checking cached motion estimates…';
  $('clock').textContent = '00:00'; $('frame-label').textContent = 'Frame —';
  $('home-score').textContent = '—'; $('away-score').textContent = '—';
  $('goal-markers').replaceChildren(); $('final-result').hidden = true;
  $('timeline').style.setProperty('--progress', '0%');
  delete $('current-score').dataset.score;
  $('current-score').setAttribute('aria-label', 'Loading score');
  $('goal-banner').hidden = true; $('possession-label').textContent = ''; draw();
  try {
    const response = await fetch(`/api/matches/${id}/metadata`, { signal: request.signal });
    if (!response.ok) throw new Error('The match metadata could not be read.');
    const matchMetadata = await response.json();
    if (request.signal.aborted) return;
    if (matchMetadata.replay_analytics?.version !== 2 || matchMetadata.replay_motion?.version !== 1) throw new Error('Restart the local server with npm start, then reload to enable estimated player speeds.');
    metadata = matchMetadata;
    players = new Map(metadata.players.map(p => [p.id, p]));
    $('home-name').textContent = metadata.home_team.short_name;
    $('away-name').textContent = metadata.away_team.short_name;
    $('chart-home-name').textContent = metadata.home_team.short_name;
    $('chart-away-name').textContent = metadata.away_team.short_name;
    homeKit = kitColors(metadata.home_team_kit, '#f2be7d');
    awayKit = kitColors(metadata.away_team_kit, '#8ab8f5');
    document.documentElement.style.setProperty('--home-kit', homeKit.jersey);
    document.documentElement.style.setProperty('--away-kit', awayKit.jersey);
    $('score-note').textContent = metadata.replay_score?.matchesFinalScore
      ? 'Score synced to events · Goal timing approximate.' : 'Score from available events · Coverage incomplete.';
    $('fixture-date').textContent = new Date(metadata.date_time).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    $('final-result').textContent = `FT ${metadata.home_team_score}–${metadata.away_team_score}`;
    $('final-result').setAttribute('aria-label', `Final result: ${metadata.home_team.short_name} ${metadata.home_team_score}, ${metadata.away_team.short_name} ${metadata.away_team_score}`);
    $('final-result').hidden = false;
    history.replaceState(null, '', `?match=${id}`);
    $('loading-detail').textContent = 'Preparing tracking and estimated speeds; the first visit may take a few seconds…';
    const tracking = await fetch(`/api/matches/${id}/tracking`, { signal: request.signal });
    if (!tracking.ok) throw new Error('The tracking file could not be read.');
    const motionCached = tracking.headers.get('X-Replay-Cache') === 'hit';
    const reader = tracking.body.getReader();
    const decoder = new TextDecoder(); let buffer = '', complete = false;
    const consume = line => {
      if (!line.trim()) return;
      const batch = JSON.parse(line);
      if (batch.error) throw new Error(batch.error);
      for (const frame of batch.frames) frames.push(frame);
      $('load-progress').value = batch.progress;
      $('loading-detail').textContent = `${Math.round(batch.progress * 100)}% · ${frames.length.toLocaleString()} frames loaded · ${motionCached ? 'cached' : 'newly computed'} speeds`;
      if (batch.done) complete = true;
    };
    while (true) {
      const { value, done } = await reader.read();
      if (request.signal.aborted) return;
      buffer += decoder.decode(value, { stream: !done });
      let end;
      while ((end = buffer.indexOf('\n')) >= 0) { consume(buffer.slice(0, end)); buffer = buffer.slice(end + 1); }
      if (done) break;
    }
    if (buffer.trim()) consume(buffer);
    if (!complete || !frames.length) throw new Error('The tracking stream is incomplete. Please retry.');
    ready = true; playhead = firstFrame();
    $('timeline').min = firstFrame(); $('timeline').max = lastFrame();
    transportIds.forEach(id => { $(id).disabled = false; });
    $('second-half').disabled = !frames.some(f => f[F.PERIOD] === 2);
    $('loading').hidden = true; prepareEvents(); analytics.setData(metadata, frames); seasonComparison.setData(metadata); updateUi(); draw();
  } catch (error) {
    if (request.signal.aborted) return;
    request.abort(); ready = false; frames = [];
    $('loading-title').textContent = 'Couldn’t load this match';
    $('loading-detail').textContent = error.message;
    $('load-progress').hidden = true; $('retry').hidden = false;
  }
}

function togglePlay() {
  if (!ready) return;
  if (!playing && playhead >= lastFrame()) seek(firstFrame());
  setPlaying(!playing);
}

$('play').addEventListener('click', togglePlay);
$('back').addEventListener('click', () => seek(playhead - 100));
$('forward').addEventListener('click', () => seek(playhead + 100));
$('restart').addEventListener('click', () => { setPlaying(false); seek(firstFrame()); closePlaybackMenu(); });
for (const [id, direction] of [['prev-event', -1], ['next-event', 1]]) {
  $(id).addEventListener('click', () => {
    const event = adjacentEvent(enabledEvents(), navigationOrigin(), direction);
    seekEvent(event);
  });
}
function stepFrame(direction) {
  if (!ready) return;
  setPlaying(false);
  const index = Math.max(0, Math.min(frames.length - 1, frameIndexAt(frames, playhead) + direction));
  seek(frames[index][F.FRAME]);
}
function closePlaybackMenu() {
  if (!$('playback-more').open) return;
  $('playback-more').open = false;
  $('playback-more').querySelector('summary').focus();
}
$('step').addEventListener('click', () => { stepFrame(1); closePlaybackMenu(); });
$('step-back').addEventListener('click', () => { stepFrame(-1); closePlaybackMenu(); });
document.addEventListener('click', event => {
  if (!$('playback-more').contains(event.target)) $('playback-more').open = false;
});
$('playback-more').addEventListener('keydown', event => {
  if (event.key === 'Escape') { event.preventDefault(); closePlaybackMenu(); }
});
$('timeline').addEventListener('input', event => seek(Number(event.target.value)));
$('speed').addEventListener('input', event => {
  const speed = playbackSpeed();
  const label = speed === 0.25 ? '¼×' : speed === 0.5 ? '½×' : `${speed}×`;
  $('speed-value').textContent = label;
  event.target.setAttribute('aria-valuetext', label);
});
$('first-half').addEventListener('click', () => seek(firstFrame()));
$('second-half').addEventListener('click', () => { const frame = frames.find(f => f[F.PERIOD] === 2); if (frame) seek(frame[F.FRAME]); });
$('show-names').addEventListener('change', draw);
$('show-speed').addEventListener('change', draw);
for (const input of eventFilters) input.addEventListener('change', () => { navigationEventFrame = null; if (ready) renderGoalMarkers(); });
$('show-analytics').addEventListener('change', event => { $('analytics-body').hidden = !event.target.checked; if (ready && event.target.checked) analytics.setPosition(playhead); });
$('match-select').addEventListener('change', event => loadMatch(event.target.value));
$('retry').addEventListener('click', () => initMatches($('match-select').value));
document.addEventListener('keydown', event => {
  if (event.target.closest('input, select, button, textarea, summary') || event.altKey || event.ctrlKey || event.metaKey || !ready) return;
  if (['Space', 'ArrowLeft', 'ArrowRight', 'Period', 'Comma'].includes(event.code)) event.preventDefault();
  if (event.code === 'Space') togglePlay();
  if (event.code === 'ArrowLeft') seek(playhead - 100);
  if (event.code === 'ArrowRight') seek(playhead + 100);
  if (event.code === 'Period') stepFrame(1);
  if (event.code === 'Comma') stepFrame(-1);
});
document.addEventListener('visibilitychange', () => { if (document.hidden) setPlaying(false); });

function tick(now) {
  if (playing) {
    if (lastTime !== null) playhead = Math.min(lastFrame(), playhead + Math.min((now - lastTime) / 1000, .25) * 10 * playbackSpeed());
    const i = frameIndexAt(frames, playhead), next = frames[i + 1];
    if (next && next[F.PERIOD] !== frames[i][F.PERIOD] && playhead > frames[i][F.FRAME]) playhead = next[F.FRAME];
    lastTime = now; draw();
    if (now - lastUiUpdate > 80 || playhead >= lastFrame()) { updateUi(); lastUiUpdate = now; }
    if (playhead >= lastFrame()) setPlaying(false);
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

async function initMatches(preferred) {
  try {
    const response = await fetch('/api/matches');
    if (!response.ok) throw new Error('Could not read the match list. Check that the local server is running.');
    const matches = await response.json();
    matches.sort((a, b) => a.date_time.localeCompare(b.date_time));
    $('match-select').replaceChildren(...matches.map(m => {
      const option = document.createElement('option'); option.value = m.id;
      option.textContent = `${m.home_team.short_name} vs ${m.away_team.short_name} · ${m.date_time.slice(0, 10)}`;
      return option;
    }));
    const requested = preferred || new URLSearchParams(location.search).get('match');
    $('match-select').value = matches.some(m => String(m.id) === requested) ? requested : String(matches[0].id);
    await loadMatch($('match-select').value);
  } catch (error) {
    $('loading-title').textContent = 'Couldn’t open the data'; $('loading-detail').textContent = error.message;
    $('load-progress').hidden = true; $('retry').hidden = false;
  }
}
initMatches();
