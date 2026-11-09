import { type FormEvent, useEffect, useMemo, useState } from 'react';

import type { AIAnalysis } from '../features/ai/AIAnalysis';
import { generateAnalysis, toGeminiErrorMessage } from '../features/ai/geminiClient';
import { loadMatchStatistics, loadNhlTeams } from '../features/ai/nhlStatsClient';
import type {
  AnalysisInput,
  AnalysisType,
  NhlTeamOption,
  StatisticsPeriod,
} from '../features/ai/types';

const analysisTypes: AnalysisType[] = [
  'Match Prediction',
  'Team Comparison',
  'Goalie Analysis',
];
const statisticsPeriods: StatisticsPeriod[] = [
  'Last 5 games',
  'Last 10 games',
  'Current season',
];

function BulletList({ items }: { items: string[] }) {
  if (items.length === 0) return <p className="muted-copy">No factors returned.</p>;
  return <ul>{items.map((item) => <li key={item}>{item}</li>)}</ul>;
}

export function AIHockeyAnalystPage() {
  const [teams, setTeams] = useState<NhlTeamOption[]>([]);
  const [teamsError, setTeamsError] = useState('');
  const [homeTeam, setHomeTeam] = useState('');
  const [awayTeam, setAwayTeam] = useState('');
  const [analysisType, setAnalysisType] = useState<AnalysisType>('Match Prediction');
  const [statisticsPeriod, setStatisticsPeriod] = useState<StatisticsPeriod>('Last 5 games');
  const [customQuestion, setCustomQuestion] = useState('');
  const [analysis, setAnalysis] = useState<AIAnalysis | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    loadNhlTeams(controller.signal)
      .then((loadedTeams) => {
        setTeams(loadedTeams);
        setHomeTeam(loadedTeams[0]?.abbr ?? '');
        setAwayTeam(loadedTeams[1]?.abbr ?? '');
      })
      .catch((reason: unknown) => {
        if (reason instanceof DOMException && reason.name === 'AbortError') return;
        setTeamsError(reason instanceof Error ? reason.message : 'NHL teams could not be loaded.');
      });
    return () => controller.abort();
  }, []);

  const selectedHome = useMemo(
    () => teams.find((team) => team.abbr === homeTeam),
    [teams, homeTeam],
  );
  const selectedAway = useMemo(
    () => teams.find((team) => team.abbr === awayTeam),
    [teams, awayTeam],
  );

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setAnalysis(null);
    if (!selectedHome || !selectedAway) {
      setError('Select both teams before generating an analysis.');
      return;
    }
    if (selectedHome.abbr === selectedAway.abbr) {
      setError('Home and away teams must be different.');
      return;
    }

    const input: AnalysisInput = {
      homeTeam: selectedHome.name,
      awayTeam: selectedAway.name,
      analysisType,
      statisticsPeriod,
      customQuestion,
    };

    setIsGenerating(true);
    try {
      const statistics = await loadMatchStatistics(
        selectedHome,
        selectedAway,
        statisticsPeriod,
      );
      setAnalysis(await generateAnalysis(input, statistics));
    } catch (reason) {
      setError(toGeminiErrorMessage(reason));
    } finally {
      setIsGenerating(false);
    }
  }

  return (
    <main className="ai-page">
      <section className="ai-hero">
        <span className="eyebrow">Gemini + live NHL statistics</span>
        <h1>AI Hockey <em>Analyst</em></h1>
        <p>
          Choose two teams and a statistical window. The analysis is generated only
          when you submit the form and is grounded in validated NHL Web API data.
        </p>
      </section>

      <form className="analyst-form" onSubmit={handleSubmit}>
        <div className="form-grid">
          <label>
            <span>Home team</span>
            <select value={homeTeam} onChange={(event) => setHomeTeam(event.target.value)} disabled={!teams.length}>
              <option value="">Select a team</option>
              {teams.map((team) => (
                <option key={team.abbr} value={team.abbr} disabled={team.abbr === awayTeam}>
                  {team.name} ({team.abbr})
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Away team</span>
            <select value={awayTeam} onChange={(event) => setAwayTeam(event.target.value)} disabled={!teams.length}>
              <option value="">Select a team</option>
              {teams.map((team) => (
                <option key={team.abbr} value={team.abbr} disabled={team.abbr === homeTeam}>
                  {team.name} ({team.abbr})
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Analysis type</span>
            <select value={analysisType} onChange={(event) => setAnalysisType(event.target.value as AnalysisType)}>
              {analysisTypes.map((type) => <option key={type}>{type}</option>)}
            </select>
          </label>
          <label>
            <span>Statistics period</span>
            <select value={statisticsPeriod} onChange={(event) => setStatisticsPeriod(event.target.value as StatisticsPeriod)}>
              {statisticsPeriods.map((period) => <option key={period}>{period}</option>)}
            </select>
          </label>
        </div>
        <label className="question-field">
          <span>Optional question or focus</span>
          <textarea
            value={customQuestion}
            maxLength={500}
            rows={4}
            placeholder="Example: Focus on recent defensive form and goalie performance."
            onChange={(event) => setCustomQuestion(event.target.value)}
          />
          <small>{customQuestion.length}/500</small>
        </label>

        {teamsError && <p className="inline-error" role="alert">{teamsError}</p>}
        <button className="generate-button" type="submit" disabled={isGenerating || teams.length === 0}>
          {isGenerating ? 'Generating analysis…' : 'Generate Analysis'}
        </button>
      </form>

      {isGenerating && (
        <section className="state-card" role="status">
          <span className="loader" aria-hidden="true" />
          <div><strong>Analyzing the matchup</strong><p>Loading NHL statistics and requesting structured Gemini output.</p></div>
        </section>
      )}

      {error && !isGenerating && (
        <section className="state-card error-state" role="alert">
          <div><strong>Analysis unavailable</strong><p>{error}</p></div>
        </section>
      )}

      {analysis && !isGenerating && (
        <section className="analysis-results" aria-live="polite">
          <div className="result-heading">
            <div>
              <span className="eyebrow">{analysis.analysisType}</span>
              <h2>{analysis.awayTeam} <span>at</span> {analysis.homeTeam}</h2>
            </div>
            <span className={`confidence confidence-${analysis.confidence}`}>
              {analysis.confidence} confidence
            </span>
          </div>

          <article className="analysis-card summary-card">
            <span>Analysis summary</span>
            <p>{analysis.summary}</p>
            {analysis.predictedWinner && <strong>Predicted winner: {analysis.predictedWinner}</strong>}
          </article>

          <div className="analysis-grid">
            <article className="analysis-card"><span>Home strengths</span><BulletList items={analysis.homeStrengths} /></article>
            <article className="analysis-card"><span>Away strengths</span><BulletList items={analysis.awayStrengths} /></article>
            <article className="analysis-card"><span>Key factors</span><BulletList items={analysis.keyFactors} /></article>
            <article className="analysis-card"><span>Goalie analysis</span><p>{analysis.goalieAnalysis ?? 'Goalie analysis is unavailable for this response.'}</p></article>
          </div>

          <aside className="disclaimer-card"><strong>Important</strong><p>{analysis.disclaimer}</p></aside>
          <details className="json-response">
            <summary>Show validated JSON response</summary>
            <pre>{JSON.stringify(analysis.toJSON(), null, 2)}</pre>
          </details>
        </section>
      )}
    </main>
  );
}
