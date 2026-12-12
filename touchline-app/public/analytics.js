import { F, frameIndexAt, formatClock, kitColors } from './replay-core.js';
import { INDICATORS, DEFAULT_INDICATORS } from './indicators.js';
const catalog = new Map(INDICATORS.map(metric => [metric.key, metric]));
const display = value => value === null || value === undefined ? '—' : Math.abs(value) > 0 && Math.abs(value) < .01 ? value.toFixed(4) : Number(value.toFixed(2)).toString();

export class AnalyticsView {
  constructor(canvas, readout, onSeek) {
    this.canvas = canvas; this.ctx = canvas.getContext('2d'); this.readout = readout; this.onSeek = onSeek;
    this.width = 900; this.hover = null; this.hoverKey = null; this.selected = [...DEFAULT_INDICATORS];
    try {
      const saved = JSON.parse(localStorage.getItem('touchline-indicators'));
      if (Array.isArray(saved)) this.selected = [...new Set(saved.filter(key => catalog.has(key)))];
    } catch { /* Storage can be unavailable; defaults still work. */ }
    this.picker = document.getElementById('indicator-options');
    this.chips = document.getElementById('selected-indicators');
    const picker = document.getElementById('indicator-picker');
    picker.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); picker.open = false; picker.querySelector('summary').focus(); }
    });
    document.addEventListener('click', event => { if (!picker.contains(event.target)) picker.open = false; });
    document.getElementById('indicator-search').addEventListener('input', event => this.renderPicker(event.target.value));
    document.getElementById('reset-indicators').addEventListener('click', () => { this.selected = [...DEFAULT_INDICATORS]; this.selectionChanged(); });
    this.selectionChanged(false);
    new ResizeObserver(() => {
      const width = canvas.getBoundingClientRect().width;
      if (width > 0 && width !== this.width) { this.width = width; this.resize(); this.draw(); }
    }).observe(canvas);
    canvas.addEventListener('pointermove', event => {
      this.hover = this.frameAt(event.clientX);
      const y = event.clientY - canvas.getBoundingClientRect().top;
      this.hoverKey = this.sections().find(section => y >= section.top && y <= section.top + section.h)?.key;
      this.draw(); this.describe(this.hover);
    });
    canvas.addEventListener('pointerleave', () => { this.hover = null; this.hoverKey = null; this.draw(); this.describe(this.position); });
    canvas.addEventListener('click', event => { if (this.frames?.length) this.onSeek(this.frameAt(event.clientX)); });
    canvas.addEventListener('keydown', event => {
      if (!this.frames?.length || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      this.onSeek(event.key === 'Home' ? this.start : event.key === 'End' ? this.end : this.position + (event.key === 'ArrowRight' ? 100 : -100));
    });
  }
  sections() { return this.selected.map((key, index) => ({ ...catalog.get(key), top: 24 + index * 108, h: 82 })); }
  selectionChanged(persist = true) {
    if (persist) try { localStorage.setItem('touchline-indicators', JSON.stringify(this.selected)); } catch { /* Optional persistence. */ }
    this.renderPicker(document.getElementById('indicator-search').value);
    this.chips.replaceChildren(...this.selected.map((key, index) => {
      const chip = document.createElement('span'); chip.className = 'indicator-chip';
      const name = document.createElement('span'); name.textContent = catalog.get(key).label; chip.append(name);
      const button = (text, label, action, disabled = false) => {
        const control = document.createElement('button'); control.type = 'button'; control.textContent = text;
        control.title = label; control.setAttribute('aria-label', label); control.disabled = disabled;
        control.addEventListener('click', action); chip.append(control);
      };
      button('↑', `Move ${catalog.get(key).label} up`, () => { [this.selected[index - 1], this.selected[index]] = [key, this.selected[index - 1]]; this.selectionChanged(); this.chips.children[index - 1].querySelector('button:not(:disabled)').focus(); }, index === 0);
      button('↓', `Move ${catalog.get(key).label} down`, () => { [this.selected[index + 1], this.selected[index]] = [key, this.selected[index + 1]]; this.selectionChanged(); this.chips.children[index + 1].querySelector('button:not(:disabled)').focus(); }, index === this.selected.length - 1);
      button('×', `Remove ${catalog.get(key).label}`, () => { this.selected = this.selected.filter(item => item !== key); this.selectionChanged(); document.getElementById('indicator-picker').querySelector('summary').focus(); });
      return chip;
    }));
    document.getElementById('indicator-count').textContent = this.selected.length;
    this.height = Math.max(140, this.selected.length * 108 + 56);
    this.resize(); this.draw(); this.describe(this.hover ?? this.position);
  }
  renderPicker(query = '') {
    const filtered = INDICATORS.filter(metric => `${metric.label} ${metric.group} ${metric.description}`.toLowerCase().includes(query.toLowerCase()));
    const groups = [...new Set(filtered.map(metric => metric.group))];
    this.picker.replaceChildren(...groups.map(group => {
      const fieldset = document.createElement('fieldset'); const legend = document.createElement('legend'); legend.textContent = group; fieldset.append(legend);
      for (const metric of filtered.filter(metric => metric.group === group)) {
        const label = document.createElement('label'), input = document.createElement('input'), text = document.createElement('span'), detail = document.createElement('small');
        input.type = 'checkbox'; input.checked = this.selected.includes(metric.key);
        text.textContent = metric.label;
        const missing = this.data && metric.key !== 'phases' && !this.data.availability?.[metric.key];
        detail.textContent = `${missing ? 'Unavailable in this match. ' : ''}${metric.unit} · ${metric.description}`;
        text.append(detail); label.append(input, text); fieldset.append(label);
        input.addEventListener('change', () => {
          this.selected = input.checked ? [...this.selected, metric.key] : this.selected.filter(key => key !== metric.key);
          this.selectionChanged();
          const replacement = [...this.picker.querySelectorAll('input')].find(el => el.dataset.key === metric.key); replacement?.focus();
        });
        input.dataset.key = metric.key;
      }
      return fieldset;
    }));
    if (!filtered.length) this.picker.textContent = 'No matching indicators.';
  }
  resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.canvas.style.height = `${this.height}px`;
    this.canvas.width = Math.round(this.width * dpr); this.canvas.height = this.height * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.left = this.width < 600 ? 124 : 182; this.right = this.width - 20;
  }
  setData(metadata, frames) {
    this.metadata = metadata; this.data = metadata?.replay_analytics; this.frames = frames; this.hover = null; this.hoverKey = null;
    this.kits = [kitColors(metadata?.home_team_kit, '#f2be7d'), kitColors(metadata?.away_team_kit, '#8ab8f5')];
    this.start = frames[0]?.[F.FRAME] ?? 0; this.end = frames.at(-1)?.[F.FRAME] ?? 1; this.position = this.start;
    this.renderPicker(document.getElementById('indicator-search').value); this.draw(); this.describe(this.position);
  }
  setPosition(frame) {
    this.position = frame;
    this.canvas.setAttribute('aria-valuenow', Math.round(100 * (frame - this.start) / Math.max(1, this.end - this.start)));
    this.draw(); if (this.hover === null) this.describe(frame);
  }
  x(frame) { return this.left + (frame - this.start) / Math.max(1, this.end - this.start) * (this.right - this.left); }
  frameAt(clientX) {
    const x = clientX - this.canvas.getBoundingClientRect().left;
    return Math.max(this.start, Math.min(this.end, this.start + (x - this.left) / (this.right - this.left) * (this.end - this.start)));
  }
  teamRect(side, x, y, width, height, opacity = 1) {
    if (height <= 0) return;
    const c = this.ctx, kit = this.kits[side];
    const light = document.documentElement.dataset.theme === 'light';
    c.globalAlpha = opacity; c.fillStyle = kit.jersey; c.fillRect(x, y, width, height);
    c.globalAlpha = light ? .5 : .35; c.strokeStyle = kit.outline; c.lineWidth = light ? .7 : .5; c.strokeRect(x, y, width, height); c.globalAlpha = 1;
  }
  describe(frame) {
    if (!this.data || !this.frames?.length) { this.readout.textContent = 'Load a match to inspect its indicators.'; return; }
    const sample = this.frames[frameIndexAt(this.frames, frame)];
    const bin = this.data.bins.find(b => frame >= b.start && frame < b.end);
    const phase = this.data.phases.find(p => frame >= p.start && frame < p.end);
    const label = `${sample[F.PERIOD]}H ${formatClock(sample[F.CLOCK])}`;
    const keys = this.hoverKey ? [this.hoverKey] : this.selected;
    const descriptions = keys.filter(key => key !== 'phases').map(key => {
      const values = bin?.[key] || [null, null];
      return `${catalog.get(key).label}: ${values.map(display).join(' / ')}`;
    });
    this.readout.textContent = `${label} · Home / Away · ${phase ? `${this.metadata[phase.team ? 'away_team' : 'home_team'].short_name}: ${phase.attack.replaceAll('_', ' ')}` : 'No phase recorded'}${descriptions.length ? ' · ' + descriptions.join(' · ') : ''}`;
    this.canvas.setAttribute('aria-valuetext', label);
  }
  drawLabel(text, x, y, maxWidth, lineHeight = 14) {
    const c = this.ctx; let line = '';
    for (const word of text.split(' ')) {
      if (line && c.measureText(`${line} ${word}`).width > maxWidth) { c.fillText(line, x, y); y += lineHeight; line = word; }
      else line += `${line ? ' ' : ''}${word}`;
    }
    c.fillText(line, x, y);
  }
  draw() {
    const c = this.ctx, w = this.width, bottom = this.height - 35;
    const light = document.documentElement.dataset.theme === 'light';
    const palette = light
      ? { bg: '#f8fbf8', track: '#edf3ee', empty: '#54685c', label: '#1a2c21', unit: '#576c5f', zero: '#c2d2c6', grid: '#1b38261a', axis: '#4d6255', htBg: '#dce6ded9', htText: '#4a5f52', cursor: '#1f6e43', hover: '#15231b99' }
      : { bg: '#111c17', track: '#17251e', empty: '#9ab09f', label: '#b4c7b9', unit: '#7f9989', zero: '#3d5142', grid: '#80988325', axis: '#839c8b', htBg: '#0b130fd9', htText: '#7a8c80', cursor: '#d9f891', hover: '#dbe8df' };
    c.clearRect(0, 0, w, this.height); c.fillStyle = palette.bg; c.fillRect(0, 0, w, this.height);
    c.font = '12px system-ui'; c.textBaseline = 'middle'; c.textAlign = 'left';
    if (!this.selected.length) { c.fillStyle = palette.empty; c.fillText('Add an indicator to build your match view.', 22, 60); return; }
    if (!this.data || !this.frames?.length || w < 1) return;
    for (const section of this.sections()) {
      c.fillStyle = palette.track; c.fillRect(this.left, section.top, this.right - this.left, section.h);
      c.fillStyle = palette.label; c.textAlign = 'left'; c.font = `600 ${w < 600 ? 10.5 : 12}px system-ui`;
      this.drawLabel(section.label, 14, section.top + 14, this.left - 26, 15);
      c.fillStyle = palette.unit; c.font = '10.5px system-ui'; this.drawLabel(section.unit, 14, section.top + 48, this.left - 26, 13);
      if (section.key === 'phases') {
        const opacity = { build_up: .4, create: .65, finish: 1, quick_break: .95, transition: .7, set_play: .5, direct: .8, chaotic: .3 };
        for (const p of this.data.phases) this.teamRect(p.team, this.x(p.start), section.top + 9 + p.team * 34, Math.max(.5, this.x(p.end) - this.x(p.start)), 28, opacity[p.attack] ?? .5);
        continue;
      }
      const values = this.data.bins.flatMap(bin => bin[section.key] || []).filter(Number.isFinite);
      if (!values.length) {
        c.fillStyle = palette.empty; c.textAlign = 'center'; c.font = '12px system-ui';
        c.fillText('Not supplied for this match', (this.left + this.right) / 2, section.top + section.h / 2); continue;
      }
      const min = Math.min(0, ...values);
      const max = section.unit.includes('%') ? 100 : section.unit.includes('1–5') ? 5 : Math.max(.00001, ...values);
      const y = value => section.top + section.h - 6 - (value - min) / (max - min) * (section.h - 14);
      c.strokeStyle = palette.zero; c.lineWidth = .7; c.beginPath(); c.moveTo(this.left, y(0)); c.lineTo(this.right, y(0)); c.stroke();
      c.textAlign = 'left'; c.fillStyle = palette.unit; c.font = '10.5px system-ui'; c.fillText(`${display(min)} … ${display(max === .00001 ? 0 : max)}`, 14, section.top + 72);
      for (const bin of this.data.bins) {
        const bw = Math.max(.5, this.x(bin.end) - this.x(bin.start));
        for (let side = 0; side < 2; side++) {
          const value = bin[section.key]?.[side]; if (!Number.isFinite(value)) continue;
          const x = this.x(bin.start) + side * bw / 2;
          if (['mean', 'percentMean', 'successRate'].includes(section.mode)) {
            c.fillStyle = this.kits[side].jersey; c.strokeStyle = this.kits[side].outline; c.lineWidth = .7;
            c.beginPath(); c.arc(x + bw / 4, y(value), Math.min(3, Math.max(1.5, bw / 4)), 0, Math.PI * 2); c.fill(); c.stroke();
          } else this.teamRect(side, x, Math.min(y(value), y(0)), Math.max(.5, bw / 2 - .35), Math.abs(y(value) - y(0)));
        }
      }
    }
    c.textAlign = 'center'; c.font = '11px system-ui';
    for (const period of this.metadata.match_periods) {
      const origin = this.frames.find(frame => frame[F.PERIOD] === period.period && frame[F.CLOCK] !== null);
      if (!origin) continue;
      const step = w < 600 ? 1200 : 600;
      for (let clock = Math.ceil(origin[F.CLOCK] / step) * step; ; clock += step) {
        const frame = origin[F.FRAME] + (clock - origin[F.CLOCK]) * 10;
        if (frame > period.end_frame) break;
        c.strokeStyle = palette.grid; c.lineWidth = 1; c.beginPath(); c.moveTo(this.x(frame), 18); c.lineTo(this.x(frame), bottom); c.stroke();
        c.fillStyle = palette.axis; c.fillText(`${period.period}H ${formatClock(clock)}`, this.x(frame), this.height - 15);
      }
    }
    for (let i = 1; i < this.metadata.match_periods.length; i++) {
      const a = this.metadata.match_periods[i - 1].end_frame, b = this.metadata.match_periods[i].start_frame;
      if (b - a > 100) { c.fillStyle = palette.htBg; c.fillRect(this.x(a), 18, this.x(b) - this.x(a), bottom - 18); c.fillStyle = palette.htText; c.fillText('HT', (this.x(a) + this.x(b)) / 2, 40); }
    }
    for (const [frame, color, dash] of [[this.position, palette.cursor, []], [this.hover, palette.hover, [3, 3]]]) {
      if (frame === null || frame === undefined) continue;
      c.strokeStyle = color; c.lineWidth = 1; c.setLineDash(dash); c.beginPath(); c.moveTo(this.x(frame), 18); c.lineTo(this.x(frame), bottom); c.stroke();
    }
    c.setLineDash([]);
  }
}
