import { ConnectError } from '@connectrpc/connect';
import { useEffect, useRef, useState } from 'react';

import { hockeyStatsClient } from '../grpc/client';
import type { Game, Team } from '../grpc/generated/hockeystats_pb';

type RequestState = 'idle' | 'loading' | 'success' | 'error';
type StreamState = 'idle' | 'streaming' | 'completed' | 'error' | 'cancelled';

function today(): string {
  const date = new Date();
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
}

function errorMessage(error: unknown): string {
  if (error instanceof ConnectError) return error.rawMessage || error.message;
  if (error instanceof Error) return error.message;
  return 'Unknown RPC error.';
}

function score(game: Game): string {
  if (game.homeScore === undefined || game.awayScore === undefined) return 'Not started';
  return `${game.awayScore}–${game.homeScore}`;
}

interface GameListProps {
  games: Game[];
  emptyMessage: string;
  onSelect?: (game: Game) => void;
}

function GameList({ games, emptyMessage, onSelect }: GameListProps) {
  if (games.length === 0) return <p className="grpc-empty">{emptyMessage}</p>;
  return (
    <ul className="grpc-game-list">
      {games.map((game) => (
        <li key={game.gameId.toString()}>
          <button
            className="grpc-game-row"
            type="button"
            onClick={() => onSelect?.(game)}
            disabled={!onSelect}
          >
            <span><strong>{game.awayTeam}</strong> at <strong>{game.homeTeam}</strong></span>
            <span>{score(game)}</span>
            <span>{game.gameState}</span>
            <small>ID {game.gameId.toString()}</small>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function GrpcDemoPage() {
  const [date, setDate] = useState(today);
  const [teams, setTeams] = useState<Team[]>([]);
  const [games, setGames] = useState<Game[]>([]);
  const [selectedGame, setSelectedGame] = useState<Game | null>(null);
  const [streamedGames, setStreamedGames] = useState<Game[]>([]);
  const [teamsState, setTeamsState] = useState<RequestState>('idle');
  const [gamesState, setGamesState] = useState<RequestState>('idle');
  const [detailsState, setDetailsState] = useState<RequestState>('idle');
  const [streamState, setStreamState] = useState<StreamState>('idle');
  const [error, setError] = useState<string | null>(null);
  const streamController = useRef<AbortController | null>(null);

  useEffect(() => () => streamController.current?.abort(), []);

  async function loadTeams(): Promise<void> {
    setTeamsState('loading');
    setError(null);
    try {
      const response = await hockeyStatsClient.getTeams({});
      setTeams(response.teams);
      setTeamsState('success');
    } catch (requestError) {
      setTeamsState('error');
      setError(errorMessage(requestError));
    }
  }

  async function loadGames(): Promise<void> {
    setGamesState('loading');
    setSelectedGame(null);
    setError(null);
    try {
      const response = await hockeyStatsClient.getGamesByDate({ date });
      setGames(response.games);
      setGamesState('success');
    } catch (requestError) {
      setGames([]);
      setGamesState('error');
      setError(errorMessage(requestError));
    }
  }

  async function loadDetails(game: Game): Promise<void> {
    setDetailsState('loading');
    setError(null);
    try {
      setSelectedGame(await hockeyStatsClient.getGameDetails({ gameId: game.gameId }));
      setDetailsState('success');
    } catch (requestError) {
      setSelectedGame(null);
      setDetailsState('error');
      setError(errorMessage(requestError));
    }
  }

  async function streamGames(): Promise<void> {
    streamController.current?.abort();
    const controller = new AbortController();
    streamController.current = controller;
    setStreamedGames([]);
    setStreamState('streaming');
    setError(null);

    try {
      for await (const game of hockeyStatsClient.streamGamesByDate(
        { date },
        { signal: controller.signal },
      )) {
        setStreamedGames((current) => [...current, game]);
      }
      if (!controller.signal.aborted) setStreamState('completed');
    } catch (requestError) {
      if (controller.signal.aborted) setStreamState('cancelled');
      else {
        setStreamState('error');
        setError(errorMessage(requestError));
      }
    } finally {
      if (streamController.current === controller) streamController.current = null;
    }
  }

  function cancelStream(): void {
    streamController.current?.abort();
  }

  return (
    <main className="grpc-page">
      <section className="grpc-hero">
        <span className="eyebrow">NALOGA 5 · PROTOCOL BUFFERS</span>
        <h1>gRPC-Web <em>demo</em></h1>
        <p>
          Browser requests typed NHL data from the HockeyStats RPC server. The
          streaming call renders each protobuf message as soon as it arrives.
        </p>
      </section>

      {error && <div className="grpc-alert" role="alert">{error}</div>}

      <div className="grpc-grid">
        <section className="grpc-panel">
          <div className="grpc-panel-heading">
            <div><span>Unary RPC</span><h2>Teams</h2></div>
            <button type="button" onClick={loadTeams} disabled={teamsState === 'loading'}>
              {teamsState === 'loading' ? 'Loading…' : 'Load teams via gRPC'}
            </button>
          </div>
          {teamsState === 'success' && (
            teams.length > 0 ? (
              <ul className="grpc-team-list">
                {teams.map((team) => (
                  <li key={team.abbreviation}>
                    {team.logo && <img src={team.logo} alt="" />}
                    <span><strong>{team.abbreviation}</strong>{team.name}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="grpc-empty">No teams were returned.</p>
          )}
        </section>

        <section className="grpc-panel">
          <div className="grpc-panel-heading grpc-date-heading">
            <div><span>Unary RPC</span><h2>Games by date</h2></div>
            <label>
              <span>Date</span>
              <input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
            </label>
          </div>
          <button type="button" onClick={loadGames} disabled={gamesState === 'loading' || !date}>
            {gamesState === 'loading' ? 'Loading…' : 'Load games via gRPC'}
          </button>
          {gamesState === 'success' && (
            <GameList games={games} emptyMessage="No games are scheduled for this date." onSelect={loadDetails} />
          )}
          {detailsState === 'loading' && <p className="grpc-status">Loading game details…</p>}
          {selectedGame && detailsState === 'success' && (
            <article className="grpc-details">
              <span>GetGameDetails response</span>
              <h3>{selectedGame.awayTeam} at {selectedGame.homeTeam}</h3>
              <p>{score(selectedGame)} · {selectedGame.gameState} · {selectedGame.date}</p>
              <small>Game ID {selectedGame.gameId.toString()}</small>
            </article>
          )}
        </section>

        <section className="grpc-panel grpc-stream-panel">
          <div className="grpc-panel-heading">
            <div><span>Server streaming RPC</span><h2>Games message stream</h2></div>
            <div className="grpc-actions">
              <button type="button" onClick={streamGames} disabled={streamState === 'streaming' || !date}>
                Stream games via gRPC
              </button>
              {streamState === 'streaming' && (
                <button className="secondary" type="button" onClick={cancelStream}>Cancel stream</button>
              )}
            </div>
          </div>
          <p className={`grpc-stream-state state-${streamState}`} aria-live="polite">
            {streamState === 'idle' && 'Ready to stream.'}
            {streamState === 'streaming' && `Streaming… ${streamedGames.length} received`}
            {streamState === 'completed' && `Stream completed · ${streamedGames.length} received`}
            {streamState === 'error' && 'Streaming error'}
            {streamState === 'cancelled' && 'Stream cancelled'}
          </p>
          <GameList games={streamedGames} emptyMessage="Streamed games will appear here one by one." />
        </section>
      </div>
    </main>
  );
}
