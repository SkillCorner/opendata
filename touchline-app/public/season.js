const $ = id => document.getElementById(id);
export class SeasonComparison {
  constructor() {
    for (const id of ['compare-player-a', 'compare-player-b']) $(id).addEventListener('change', () => this.render());
  }
  setData(metadata) {
    this.metadata = metadata; this.data = metadata?.replay_season;
    const players = this.data?.players || [];
    for (const [id, team] of [['compare-player-a', metadata?.home_team], ['compare-player-b', metadata?.away_team]]) {
      $(id).replaceChildren(...players.map(player => {
        const option = document.createElement('option'); option.value = player.key;
        const teamName = player.teamId === metadata.home_team.id ? metadata.home_team.short_name : metadata.away_team.short_name;
        option.textContent = `${player.name} · ${teamName} · ${player.position}`; return option;
      }));
      $(id).disabled = !players.length;
      const first = players.find(player => player.teamId === team?.id); if (first) $(id).value = first.key;
    }
    this.render();
  }
  render() {
    const a = this.data?.players.find(player => player.key === $('compare-player-a').value);
    const b = this.data?.players.find(player => player.key === $('compare-player-b').value);
    $('comparison-status').textContent = a || b ? 'Season aggregates (>60 min performances) · grouped by team & position · — = not supplied.' : 'No season aggregates available for this squad.';
    $('compare-name-a').textContent = a ? `${a.name} · ${a.position}` : 'Player A';
    $('compare-name-b').textContent = b ? `${b.name} · ${b.position}` : 'Player B';
    const rows = [];
    for (const [source, label] of [['physical', 'Physical'], ['passing', 'Passing'], ['obr', 'Off-ball movement']]) {
      const group = document.createElement('tr'), heading = document.createElement('th'); group.className = 'comparison-group'; heading.colSpan = 3; heading.scope = 'colgroup'; heading.textContent = label; group.append(heading); rows.push(group);
      for (const metric of (this.data?.metrics || []).filter(metric => metric.source === source)) {
        const row = document.createElement('tr'), title = document.createElement('th'), note = document.createElement('small');
        title.scope = 'row'; title.textContent = metric.label; note.textContent = metric.note; title.append(note); row.append(title);
        for (const player of [a, b]) {
          const cell = document.createElement('td'), value = player?.values[metric.key];
          cell.textContent = Number.isFinite(value) ? value.toLocaleString(undefined, { maximumFractionDigits: 2 }) : '—'; row.append(cell);
        }
        rows.push(row);
      }
    }
    $('comparison-values').replaceChildren(...rows);
  }
}
