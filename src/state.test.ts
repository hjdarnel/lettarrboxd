import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createListStore, loadSnapshot, reconcile, saveSnapshot, Snapshot } from './state';

jest.mock('./util/logger', () => ({
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
}));

const URL_A = 'https://letterboxd.com/user/watchlist/';

const movie = (tmdbId: string | null, slug = `/film/${tmdbId}/`) => ({
  id: Number(tmdbId ?? 0),
  name: `Film ${tmdbId}`,
  slug,
  tmdbId,
  imdbId: null,
  publishedYear: null,
});

const snapshot = (ids: (string | null)[], url = URL_A): Snapshot => ({
  version: 1,
  url,
  scrapedAt: '2026-12-14T00:00:00.000Z',
  movies: ids.map(id => movie(id)),
});

describe('reconcile', () => {
  it('accepts the first non-empty scrape', () => {
    expect(reconcile(null, snapshot(['1']), null).kind).toBe('accept');
  });

  it('accepts additions immediately', () => {
    expect(reconcile(snapshot(['1']), snapshot(['1', '2']), null).kind).toBe('accept');
  });

  it('holds a scrape that removes films', () => {
    const result = reconcile(snapshot(['1', '2', '3']), snapshot(['1']), null);
    expect(result).toEqual({ kind: 'hold', pendingKey: '1', removed: ['2', '3'] });
  });

  it('accepts a removal once the next scrape confirms it', () => {
    const prev = snapshot(['1', '2']);
    const first = reconcile(prev, snapshot(['1']), null);
    expect(first.kind).toBe('hold');

    const pendingKey = first.kind === 'hold' ? first.pendingKey : null;
    expect(reconcile(prev, snapshot(['1']), pendingKey).kind).toBe('accept');
  });

  it('does not confirm a removal with a different scrape', () => {
    const prev = snapshot(['1', '2', '3']);
    const result = reconcile(prev, snapshot(['2']), '1');
    expect(result).toEqual({ kind: 'hold', pendingKey: '2', removed: ['1', '3'] });
  });

  it('holds an empty scrape even without a previous list', () => {
    expect(reconcile(null, snapshot([]), null).kind).toBe('hold');
    expect(reconcile(null, snapshot([]), '').kind).toBe('accept');
  });

  it('accepts a different source without comparing films', () => {
    const other = 'https://letterboxd.com/user/list/other/';
    expect(reconcile(snapshot(['1', '2']), snapshot(['3'], other), null).kind).toBe('accept');
  });

  it('ignores films without a tmdb id when comparing', () => {
    expect(reconcile(snapshot(['1', null]), snapshot(['1']), null).kind).toBe('accept');
  });
});

describe('persistence', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lettarrboxd-'));
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('returns null when there is no state file', async () => {
    expect(await loadSnapshot(dir)).toBeNull();
  });

  it('round-trips a snapshot and creates the data dir', async () => {
    const nested = path.join(dir, 'nested');
    await saveSnapshot(nested, snapshot(['1']));
    expect(await loadSnapshot(nested)).toEqual(snapshot(['1']));
    expect(await fs.readdir(nested)).toEqual(['state.json']);
  });

  it('ignores a corrupt state file', async () => {
    await fs.writeFile(path.join(dir, 'state.json'), '{nope');
    expect(await loadSnapshot(dir)).toBeNull();
  });

  it('ignores a state file with the wrong shape', async () => {
    await fs.writeFile(path.join(dir, 'state.json'), JSON.stringify({ version: 2 }));
    expect(await loadSnapshot(dir)).toBeNull();
  });

  it('rethrows read errors other than a missing file', async () => {
    await fs.mkdir(path.join(dir, 'state.json'));
    await expect(loadSnapshot(dir)).rejects.toThrow();
  });
});

describe('createListStore', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lettarrboxd-'));
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('serves the stored list after load', async () => {
    await saveSnapshot(dir, snapshot(['1']));
    const store = createListStore(dir, URL_A);
    await store.load();
    expect(store.current()).toEqual(snapshot(['1']));
  });

  it('does not serve a stored list from another url', async () => {
    await saveSnapshot(dir, snapshot(['1'], 'https://letterboxd.com/other/watchlist/'));
    const store = createListStore(dir, URL_A);
    const stored = await store.load();
    expect(stored?.movies).toHaveLength(1);
    expect(store.current()).toBeNull();
  });

  it('persists accepted scrapes', async () => {
    const store = createListStore(dir, URL_A);
    await store.load();
    await store.offer([movie('1')]);

    expect(store.current()?.movies).toEqual([movie('1')]);
    expect((await loadSnapshot(dir))?.movies).toEqual([movie('1')]);
  });

  it('keeps serving the previous list until a removal is confirmed', async () => {
    const store = createListStore(dir, URL_A);
    await store.offer([movie('1'), movie('2')]);

    expect((await store.offer([movie('1')])).kind).toBe('hold');
    expect(store.current()?.movies).toHaveLength(2);

    expect((await store.offer([movie('1')])).kind).toBe('accept');
    expect(store.current()?.movies).toEqual([movie('1')]);
  });

  it('serves from memory when the state file cannot be written', async () => {
    const file = path.join(dir, 'blocker');
    await fs.writeFile(file, '');
    const store = createListStore(path.join(file, 'data'), URL_A);

    expect((await store.offer([movie('1')])).kind).toBe('accept');
    expect(store.current()?.movies).toEqual([movie('1')]);
  });
});
