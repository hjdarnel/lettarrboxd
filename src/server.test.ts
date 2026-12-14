import http from 'node:http';
import { AddressInfo } from 'node:net';
import { createListServer, startListServer, toRadarrList } from './server';
import { Snapshot } from './state';

jest.mock('./util/logger', () => ({
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
}));

const snapshot: Snapshot = {
  version: 1,
  url: 'https://letterboxd.com/user/watchlist/',
  scrapedAt: '2026-12-14T00:00:00.000Z',
  movies: [
    { id: 1, name: 'The Matrix', slug: '/film/the-matrix/', tmdbId: '603', imdbId: null, publishedYear: 1999 },
    { id: 2, name: 'A TV Show', slug: '/film/a-tv-show/', tmdbId: null, imdbId: null, publishedYear: null },
  ],
};

describe('toRadarrList', () => {
  it('maps films to numeric tmdb ids and drops films without one', () => {
    expect(toRadarrList(snapshot)).toEqual([{ id: 603, title: 'The Matrix' }]);
  });
});

describe('list server', () => {
  let server: http.Server;
  let current: Snapshot | null;

  const request = async (pathname: string, method = 'GET') => {
    const { port } = server.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}${pathname}`, { method });
    return { status: res.status, body: await res.json() };
  };

  beforeEach(async () => {
    current = snapshot;
    server = createListServer(() => current);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  });

  afterEach(async () => {
    await new Promise(resolve => server.close(resolve));
  });

  it.each(['/', '/list'])('serves the Radarr list at %s', async pathname => {
    expect(await request(pathname)).toEqual({ status: 200, body: [{ id: 603, title: 'The Matrix' }] });
  });

  it('returns 503 before the first scrape so Radarr does not see an empty list', async () => {
    current = null;
    expect((await request('/')).status).toBe(503);
  });

  it('reports health', async () => {
    expect(await request('/health')).toEqual({
      status: 200,
      body: { status: 'ok', scrapedAt: snapshot.scrapedAt, movies: 1 },
    });

    current = null;
    expect((await request('/health')).body).toEqual({ status: 'ok', scrapedAt: null, movies: null });
  });

  it('returns 404 for unknown paths and 405 for other methods', async () => {
    expect((await request('/nope')).status).toBe(404);
    expect((await request('/', 'POST')).status).toBe(405);
  });
});

describe('startListServer', () => {
  it('listens on the given port', async () => {
    const server = startListServer(0, () => null);
    await new Promise(resolve => server.once('listening', resolve));
    expect(server.listening).toBe(true);
    await new Promise(resolve => server.close(resolve));
  });
});
