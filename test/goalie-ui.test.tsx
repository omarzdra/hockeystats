// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GoalieComparisonPage } from '../src/pages/GoalieComparisonPage';
import { demoGoalies } from './fixtures/goalies';
import { compare } from '../server/ipc/analytics';

vi.mock('react-chartjs-2', () => ({ Line: () => <div>Line chart</div>, Bar: () => <div>Bar chart</div> }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const profiles = [
  { goalieId: '1', name: 'Test Aurora', team: 'AAA', headshot: 'https://example.test/1.png', teamLogo: null },
  { goalieId: '2', name: 'Test Borealis', team: 'BBB', headshot: 'https://example.test/2.png', teamLogo: null },
  { goalieId: '3', name: 'Test Céline', team: 'CCC', headshot: null, teamLogo: null },
];
function setup() {
  const state = { available: false, nhlAvailable: true };
  const fetcher = vi.fn(async (input: string, init?: RequestInit) => {
    if (!state.nhlAvailable && !input.endsWith('/status')) return Response.json({ error: { source: 'nhl', message: 'NHL unavailable', code: 'NHL_UNAVAILABLE' } }, { status: 503 });
    if (input.endsWith('/seasons')) return Response.json({ data: { seasons: ['20262027', '20252026'], currentSeason: '20262027' }, sources: [] });
    if (input.includes('/goalies?')) return Response.json({ data: profiles, sources: [] });
    if (input.includes('/players/')) return Response.json({ data: profiles.find(p => input.endsWith('/' + p.goalieId)), sources: [] });
    if (!state.available) return Response.json({ error: { source: 'ipc', message: 'Worker unavailable', code: 'ENOENT' } }, { status: 503 });
    if (input.endsWith('/status')) return Response.json({ success: true });
    const body = JSON.parse(String(init?.body));
    return Response.json({ requestId: 'ui-test', success: true, transport: 'named-pipe',
      data: compare({ ...demoGoalies[0], goalieId: body.firstId }, { ...demoGoalies[1], goalieId: body.secondId }),
      metadata: { processingTimeMs: 1.23, workerPid: 123 }, players: { first: profiles.find(p => p.goalieId === body.firstId), second: profiles.find(p => p.goalieId === body.secondId) },
      selection: { ...body, firstAvailable: 10, secondAvailable: 10 }, sources: [] });
  });
  vi.stubGlobal('fetch', fetcher);
  return { state, fetcher };
}
it('shows worker failure separately, retries and displays the comparison and photos', async () => {
  const { state } = setup();
  render(<GoalieComparisonPage />);
  await waitFor(() => expect(screen.getByText(/Named Pipe: Disconnected/)).toBeTruthy());
  await waitFor(() => expect((screen.getByText('Compare goalies →') as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByText('Compare goalies →'));
  expect((await screen.findByRole('alert')).textContent).toContain('Statistics Worker / Named Pipe');
  state.available = true;
  fireEvent.click(screen.getByText('Retry'));
  expect(await screen.findByText(/Results received via Named Pipe/)).toBeTruthy();
  expect(screen.getByText('Head to head')).toBeTruthy();
  expect(screen.getByAltText('Test Aurora')).toBeTruthy();
  expect(screen.getByText('SV% standard deviation')).toBeTruthy();
});
it('supports name search, season/playoff/range selection and submits IDs rather than fabricated game logs', async () => {
  const { state, fetcher } = setup(); state.available = true;
  render(<GoalieComparisonPage />);
  await screen.findByText('Test Aurora', { selector: 'h2' });
  fireEvent.change(screen.getByLabelText('Search goalie two'), { target: { value: 'celine' } });
  expect(within(screen.getByLabelText('Select goalie two')).getByRole('option', { name: 'Test Céline · CCC' })).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Select goalie two'), { target: { value: '3' } });
  fireEvent.change(screen.getByLabelText('Season'), { target: { value: '20252026' } });
  fireEvent.change(screen.getByLabelText('Competition'), { target: { value: '3' } });
  fireEvent.change(screen.getByLabelText('Compare range'), { target: { value: '20' } });
  await waitFor(() => expect((screen.getByText('Compare goalies →') as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByText('Compare goalies →'));
  await screen.findByText('Head to head');
  const call = fetcher.mock.calls.find(([, init]) => init?.method === 'POST');
  expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({ firstId: '1', secondId: '3', season: '20252026', gameType: 3, limit: 20 });
  expect(String(call?.[1]?.body)).not.toContain('games');
});
it('labels NHL failures separately and reloads the directory with Retry', async () => {
  const { state } = setup(); state.nhlAvailable = false; state.available = true;
  render(<GoalieComparisonPage />);
  expect((await screen.findByRole('alert')).textContent).toContain('NHL data');
  expect(screen.queryByText('Head to head')).toBeNull();
  state.nhlAvailable = true;
  fireEvent.click(screen.getByText('Retry NHL data'));
  expect(await screen.findByText('Test Aurora', { selector: 'h2' })).toBeTruthy();
});
