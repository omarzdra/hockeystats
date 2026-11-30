import { useEffect, useRef, useState } from 'react';
import { Chart as ChartJS, CategoryScale, LinearScale, PointElement, LineElement, BarElement, Tooltip, Legend } from 'chart.js';
import { Bar, Line } from 'react-chartjs-2';
import { goalieApi, GoalieApiError } from '../features/goalies/api';
import type { Analysis, ComparisonResponse, GoalieListItem, GoalieProfile, SourceSnapshot, Summary } from '../../server/ipc/contracts';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, BarElement, Tooltip, Legend);
const format = (value: number | null, decimals = 2) => value === null ? 'Unavailable' : value.toLocaleString(undefined, { maximumFractionDigits: decimals, minimumFractionDigits: decimals });
const seasonLabel = (season: string) => `${season.slice(0, 4)}/${season.slice(6)}`;
const fold = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const metrics: Array<{ key: keyof Summary; label: string; unit?: string; lower?: boolean; volume?: boolean; decimals?: number }> = [
  { key: 'savePercentage', label: 'Save percentage', unit: '%' },
  { key: 'goalsAgainstAverage', label: 'Goals against average', lower: true },
  { key: 'wins', label: 'Wins', decimals: 0 }, { key: 'losses', label: 'Losses (regulation)', lower: true, decimals: 0 },
  { key: 'overtimeLosses', label: 'OT / shootout losses', lower: true, decimals: 0 },
  { key: 'shutouts', label: 'Shutouts', decimals: 0 },
  { key: 'totalSaves', label: 'Total saves', volume: true, decimals: 0 },
  { key: 'shotsAgainst', label: 'Shots against', volume: true, decimals: 0 },
  { key: 'goalsAgainst', label: 'Goals against', lower: true, decimals: 0 },
  { key: 'gamesPlayed', label: 'Games played', volume: true, decimals: 0 },
  { key: 'averageSavesPerGame', label: 'Saves per game', volume: true },
  { key: 'savePercentageStdDev', label: 'SV% standard deviation', unit: ' pp', lower: true },
  { key: 'minutesPlayed', label: 'Minutes played', volume: true },
];

function SourceNote({ sources }: { sources: SourceSnapshot[] }) {
  return <div className="goalie-source">{sources.map(source => <span key={source.url}>
    {source.stale ? 'Stale NHL cache' : source.cacheHit ? 'NHL cache' : 'NHL API'} · refreshed {new Date(source.refreshedAt).toLocaleString()}
  </span>)}</div>;
}

function PlayerPicker({ label, players, value, other, disabled, onChange }: {
  label: string; players: GoalieListItem[]; value: string; other: string; disabled: boolean; onChange: (id: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [profile, setProfile] = useState<GoalieProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (!value) return;
    const controller = new AbortController();
    goalieApi.profile(value, controller.signal).then(result => {
      if (!controller.signal.aborted) { setProfile(result.data); setError(null); }
    }).catch(error => { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Profile unavailable.'); });
    return () => controller.abort();
  }, [value, reload]);
  const selected = players.find(p => p.goalieId === value);
  const portrait = profile?.goalieId === value ? profile : null;
  const options = players.filter(p => p.goalieId !== other && (p.goalieId === value || fold(p.name).includes(fold(search))));
  return <article className="goalie-picker">
    <div className="goalie-player-heading"><span className="eyebrow">{label}</span><span>{selected?.team ?? 'NHL'}</span></div>
    <div className="goalie-identity">
      {portrait?.headshot ? <img className="goalie-headshot" src={portrait.headshot} alt={portrait.name} /> : <div className="goalie-headshot goalie-initials" aria-hidden="true">{selected?.name.split(' ').map(s => s[0]).slice(0, 2).join('') ?? '—'}</div>}
      <div><h2>{selected?.name ?? 'Choose a goalie'}</h2><p>{selected?.team ? `${selected.team} · selected season` : 'No appearances in this selection'}</p>
        {portrait?.team && <small>Current team: {portrait.team}</small>}</div>
      {portrait?.teamLogo && <img className="goalie-logo" src={portrait.teamLogo} alt="" />}
    </div>
    <label>Search {label.toLowerCase()}<input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search by name…" disabled={disabled} /></label>
    <label>Select {label.toLowerCase()}<select value={value} onChange={e => onChange(e.target.value)} disabled={disabled || !options.length}>
      {!value && <option value="">Choose a goalie</option>}{options.map(p => <option value={p.goalieId} key={p.goalieId}>{p.name} · {p.team ?? 'Team unavailable'}</option>)}
    </select></label>
    <small>{options.length} matching goalies · NHL season appearances</small>
    {error && <p className="inline-error">Profile: {error} <button type="button" onClick={() => setReload(n => n + 1)}>Retry profile</button></p>}
  </article>;
}

function Performance({ result, name }: { result: Analysis; name: string }) {
  const best = result.perGame.find(g => g.gameId === result.bestGameId);
  const worst = result.perGame.find(g => g.gameId === result.worstGameId);
  return <article className="grpc-panel goalie-performance"><h3>{name}</h3>
    <div className="goalie-form"><div><span>Last {result.lastFive.gamesPlayed} games · SV%</span><strong>{format(result.lastFive.savePercentage)}%</strong></div>
      <div><span>Last five GAA</span><strong>{format(result.lastFive.goalsAgainstAverage)}</strong></div></div>
    <p>Form: <strong>{result.trend.direction}</strong> · {format(result.trend.changePercentagePoints)} pp</p>
    <p>Best: {best ? `${best.date} vs ${best.opponent} · ${format(best.savePercentage)}%` : 'Unavailable'}<br />
      Worst: {worst ? `${worst.date} vs ${worst.opponent} · ${format(worst.savePercentage)}%` : 'Unavailable'}</p>
    <p className="muted-copy">SV% available in {result.coverage.savePercentage}/{result.gamesPlayed} appearances. Decisions: {result.coverage.decisions}/{result.gamesPlayed}.</p>
    <details><summary>View individual games ({result.gamesPlayed})</summary><div className="goalie-table"><table>
      <caption>{name} · game log used by Statistics Worker</caption>
      <thead><tr>{['Date', 'Opponent', 'SA', 'Saves', 'GA', 'Min', 'Decision', 'SV%'].map(x => <th key={x} scope="col">{x}</th>)}</tr></thead>
      <tbody>{result.perGame.map(g => <tr key={g.gameId}><td>{g.date}</td><td>{g.opponent}</td><td>{g.shotsAgainst ?? '—'}</td><td>{g.saves ?? '—'}</td><td>{g.goalsAgainst ?? '—'}</td><td>{format(g.minutesPlayed)}</td><td>{g.decision ?? '—'}</td><td>{format(g.savePercentage)}</td></tr>)}</tbody>
    </table></div></details>
  </article>;
}

function ComparisonResults({ response }: { response: ComparisonResponse }) {
  const data = response.data;
  if (data?.kind !== 'comparison') return null;
  const names = [response.players.first.name, response.players.second.name];
  const analyses = [data.first, data.second];
  const dates = [...new Set(analyses.flatMap(a => a.perGame.map(g => g.date)))].sort();
  return <>
    <div className="goalie-result-heading"><h2>Head to head</h2><span>{seasonLabel(response.selection.season)} · {response.selection.gameType === 2 ? 'Regular season' : 'Playoffs'} · {response.selection.limit ? `Last ${response.selection.limit}` : 'Full season'}</span></div>
    <p className="muted-copy">{names[0]}: {data.first.gamesPlayed} of {response.selection.firstAvailable} available games · {names[1]}: {data.second.gamesPlayed} of {response.selection.secondAvailable}. Each goalie uses their own latest appearances.</p>
    {(!data.first.gamesPlayed || !data.second.gamesPlayed) && <p className="grpc-alert">No game appearances are available for one or both goalies in this selection. Unavailable rates are not replaced with zero.</p>}
    <div className="goalie-table goalie-comparison-table"><table><caption>Statistics calculated by the separate Statistics Worker · difference is first minus second</caption>
      <thead><tr><th scope="col">Metric</th><th scope="col">{names[0]}</th><th scope="col">{names[1]}</th><th scope="col">Difference</th><th scope="col">Indicator</th></tr></thead>
      <tbody>{metrics.map(metric => {
        const diff = data.differences[metric.key];
        const winner = diff === null || Math.abs(diff) < 1e-9 ? -1 : (metric.lower ? diff < 0 : diff > 0) ? 0 : 1;
        return <tr key={metric.key}><th scope="row">{metric.label}<small>{metric.volume ? 'Workload · higher shown' : metric.lower ? 'Lower is better' : 'Higher is better'}</small></th>
          {analyses.map((a, i) => <td key={a.goalieId} className={winner === i ? 'goalie-leading' : ''}>{format(a[metric.key], metric.decimals ?? 2)}{a[metric.key] !== null ? metric.unit : ''}</td>)}
          <td>{diff !== null && diff > 0 ? '+' : ''}{format(diff, metric.decimals ?? 2)}</td><td><span className={`goalie-indicator side-${winner}`}>{winner < 0 ? diff === null ? 'Unavailable' : 'Even' : `${metric.volume ? 'More: ' : '↑ '}${names[winner]}`}</span></td></tr>;
      })}</tbody>
    </table></div>
    <div className="charts-grid goalie-charts">
      <article className="chart-card"><span className="eyebrow">Performance over time</span><h2>Save percentage by game</h2><div className="chart-frame"><Line role="img" aria-label="Save percentage over time for both goalies" options={{ responsive: true, maintainAspectRatio: false, scales: { y: { title: { display: true, text: 'SV%' } } } }} data={{ labels: dates,
        datasets: analyses.map((a, i) => ({ label: names[i], data: dates.map(date => a.perGame.find(g => g.date === date)?.savePercentage ?? null), borderColor: i ? '#a99bff' : '#68e1fd', backgroundColor: i ? '#a99bff' : '#68e1fd', spanGaps: true, tension: 0.15 })) }} /></div></article>
      <article className="chart-card"><span className="eyebrow">Workload comparison</span><h2>Saves, shots and goals against</h2><div className="chart-frame"><Bar role="img" aria-label="Saves shots and goals against comparison" options={{ responsive: true, maintainAspectRatio: false, scales: { y: { beginAtZero: true } } }} data={{ labels: ['Saves', 'Shots against', 'Goals against'], datasets: analyses.map((a, i) => ({ label: names[i], data: [a.totalSaves, a.shotsAgainst, a.goalsAgainst], backgroundColor: i ? '#a99bff' : '#68e1fd', borderRadius: 4 })) }} /></div></article>
    </div>
    <div className="goalie-duel">{analyses.map((a, i) => <Performance key={a.goalieId} result={a} name={names[i]} />)}</div>
    <details className="goalie-method"><summary>Sources, freshness and methodology</summary>
      <SourceNote sources={response.sources} />
      <p>SV% = total saves / total shots × 100. GAA = goals against × 60 / actual minutes. Standard deviation is the population deviation of available per-game SV%, in percentage points (at least two games). Losses and OT/shootout losses are separate. A relief appearance without a decision is not a loss. Shutouts use official per-game credits.</p>
      <p>Last-five form compares the last five selected games with up to five preceding selected games. Best/worst ranks SV%, then saves. Incomplete totals and rates are unavailable; known per-game SV% can still appear in the chart. Workload and team context affect comparisons; these indicators are descriptive.</p>
    </details>
  </>;
}

export function GoalieComparisonPage() {
  const [seasons, setSeasons] = useState<string[]>([]);
  const [season, setSeason] = useState('');
  const [gameType, setGameType] = useState(2);
  const [limit, setLimit] = useState(0);
  const [players, setPlayers] = useState<GoalieListItem[]>([]);
  const [directorySources, setDirectorySources] = useState<SourceSnapshot[]>([]);
  const [selected, setSelected] = useState({ first: '', second: '' });
  const { first, second } = selected;
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [listError, setListError] = useState<string | null>(null);
  const [error, setError] = useState<GoalieApiError | null>(null);
  const [status, setStatus] = useState('Connecting');
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [response, setResponse] = useState<ComparisonResponse | null>(null);
  const active = useRef(false);
  const revision = useRef(0);
  const requestController = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    goalieApi.seasons(controller.signal).then(result => {
      if (!controller.signal.aborted) { setSeasons(result.data.seasons); setSeason(current => current || result.data.currentSeason); setListError(null); }
    }).catch(error => { if (!controller.signal.aborted) { setListError(error.message); setLoading(false); } });
    return () => controller.abort();
  }, [reload]);
  useEffect(() => {
    if (!season) return;
    const controller = new AbortController();
    goalieApi.directory(season, gameType, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setPlayers(result.data); setDirectorySources(result.sources); setListError(null); setLoading(false);
      setSelected(current => {
        const first = result.data.some(p => p.goalieId === current.first) ? current.first : result.data[0]?.goalieId ?? '';
        const second = result.data.some(p => p.goalieId === current.second && p.goalieId !== first) ? current.second : result.data.find(p => p.goalieId !== first)?.goalieId ?? '';
        return { first, second };
      });
    }).catch(error => { if (!controller.signal.aborted) { setPlayers([]); setListError(error.message); setLoading(false); } });
    return () => controller.abort();
  }, [season, gameType, reload]);
  useEffect(() => {
    const controller = new AbortController();
    let checking = false;
    async function check() {
      if (active.current || checking) return;
      checking = true;
      const version = revision.current;
      try {
        await goalieApi.status(controller.signal);
        if (!controller.signal.aborted && version === revision.current) { setStatus('Connected'); setCheckedAt(new Date().toLocaleTimeString()); }
      } catch {
        if (!controller.signal.aborted && version === revision.current) { setStatus('Disconnected'); setCheckedAt(new Date().toLocaleTimeString()); }
      } finally { checking = false; }
    }
    void check();
    const interval = setInterval(() => void check(), 20000);
    return () => { controller.abort(); clearInterval(interval); requestController.current?.abort(); };
  }, []);
  async function run() {
    if (active.current || !first || !second || first === second) return;
    active.current = true; revision.current++; setBusy(true); setError(null);
    const controller = new AbortController(); requestController.current = controller;
    try {
      const result = await goalieApi.compare(first, second, season, gameType, limit, controller.signal);
      if (!controller.signal.aborted) { setResponse(result); setStatus('Connected'); setCheckedAt(new Date().toLocaleTimeString()); }
    } catch (error) {
      if (!controller.signal.aborted) {
        const failure = error instanceof GoalieApiError ? error : new GoalieApiError('Comparison failed.', 'api', 'FAILED');
        setError(failure); if (failure.source === 'ipc') setStatus('Disconnected');
      }
    } finally { active.current = false; revision.current++; if (!controller.signal.aborted) setBusy(false); }
  }
  const changed = response && (response.players.first.goalieId !== first || response.players.second.goalieId !== second || response.selection.season !== season || response.selection.gameType !== gameType || response.selection.limit !== limit);
  return <main className="goalie-page">
    <section className="goalie-hero"><div><span className="eyebrow">NHL DATA · INDEPENDENT STATISTICS WORKER</span><h1>NHL Goalie <em>Comparison</em></h1><p>Two goalies. Every save. A closer look at the numbers behind the crease.</p></div>
      <div className="goalie-connection" role="status" aria-live="polite"><span className={`goalie-dot ${status === 'Connected' ? 'connected' : ''}`} />Named Pipe: {busy ? 'Processing request' : status}<small>{checkedAt ? `Last checked ${checkedAt}` : 'Checking worker availability'}</small></div></section>
    <section className="grpc-panel goalie-toolbar" aria-label="Comparison filters">
      <label>Season<select aria-label="Season" value={season} disabled={busy || !seasons.length} onChange={e => { setSeason(e.target.value); setLoading(true); }}>
        {seasons.map(s => <option key={s} value={s}>{seasonLabel(s)}</option>)}</select></label>
      <label>Competition<select aria-label="Competition" value={gameType} disabled={busy} onChange={e => { setGameType(Number(e.target.value)); setLoading(true); }}><option value={2}>Regular season</option><option value={3}>Playoffs</option></select></label>
      <label>Compare range<select aria-label="Compare range" value={limit} disabled={busy} onChange={e => setLimit(Number(e.target.value))}><option value={0}>Full season</option>{[5, 10, 20].map(n => <option key={n} value={n}>Last {n} games</option>)}</select></label>
      <button className="generate-button" type="button" disabled={busy || loading || !first || !second || first === second || !players.length} onClick={() => void run()}>{busy ? 'Processing request…' : 'Compare goalies →'}</button>
    </section>
    {listError && <div className="grpc-alert" role="alert">NHL data: {listError} <button onClick={() => { setLoading(true); setReload(n => n + 1); }}>Retry NHL data</button></div>}
    {error && <div className="grpc-alert" role="alert">{error.source === 'nhl' ? 'NHL API' : error.source === 'ipc' ? 'Statistics Worker / Named Pipe' : 'Local API'}: {error.message} <button disabled={busy} onClick={() => void run()}>Retry</button></div>}
    {loading && <div className="goalie-loading" role="status"><span className="loader" />Loading NHL goalies…</div>}
    {!loading && !listError && !players.length && <p className="state-card">NHL reports no goalie appearances for this season and competition. Choose another selection.</p>}
    <div className="goalie-duel"><PlayerPicker label="Goalie one" players={players} value={first} other={second} disabled={busy || loading} onChange={first => setSelected(current => ({ ...current, first }))} /><PlayerPicker label="Goalie two" players={players} value={second} other={first} disabled={busy || loading} onChange={second => setSelected(current => ({ ...current, second }))} /></div>
    <SourceNote sources={directorySources} />
    {busy && <p className="goalie-loading" role="status"><span className="loader" />Fetching NHL game logs and calculating the comparison in Statistics Worker…</p>}
    {response ? <section className="goalie-results" aria-label="Comparison results">
      <p className="goalie-receipt" role="status">{changed || error || status === 'Disconnected' ? 'Last successful comparison · selection changed or connection unavailable' : 'Results received via Named Pipe'} · {response.metadata.processingTimeMs.toFixed(3)} ms · Worker PID {response.metadata.workerPid}<small>Request {response.requestId}</small></p>
      {response.sources.some(s => s.stale) && <p className="grpc-alert">NHL could not be refreshed. This comparison uses genuine cached NHL data; refresh times are shown below.</p>}
      <ComparisonResults response={response} />
    </section> : <p className="goalie-empty">Choose two goalies and compare their actual NHL appearances. No statistics are generated before the worker responds.</p>}
    <p className="muted-copy">Source: NHL public APIs · free local comparison · photos show the current NHL profile; team abbreviations in the picker refer to the selected season.</p>
  </main>;
}
