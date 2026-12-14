import { main, startScheduledMonitoring } from './index';
import * as scraperModule from './scraper';
import * as radarrModule from './api/radarr';
import * as stateModule from './state';
import * as serverModule from './server';
import * as cacheModule from './scraper/cache';
import env from './util/env';
import logger from './util/logger';
import { ListStore, Reconciliation } from './state';

jest.mock('./util/env', () => ({
  SYNC_MODE: 'push',
  CHECK_INTERVAL_MINUTES: 10,
  LETTERBOXD_URL: 'https://letterboxd.com/user/watchlist',
  DATA_DIR: '/data',
  LIST_SERVER_PORT: 3000,
}));
jest.mock('./util/logger', () => ({
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
}));
jest.mock('./scraper');
jest.mock('./scraper/cache');
jest.mock('./api/radarr');
jest.mock('./state');
jest.mock('./server');

const mockEnv = env as { SYNC_MODE: string };

const mockMovies = [
  {
    id: 1,
    name: 'Movie 1',
    slug: '/film/movie1/',
    tmdbId: '123',
    imdbId: null,
    publishedYear: null,
  },
];

function fakeStore(result?: Reconciliation): jest.Mocked<ListStore> {
  return {
    current: jest.fn().mockReturnValue(null),
    load: jest.fn().mockResolvedValue(null),
    offer: jest.fn().mockResolvedValue(
      result ?? {
        kind: 'accept',
        snapshot: { version: 1, url: 'u', scrapedAt: 't', movies: mockMovies },
      }
    ),
  };
}

async function flush() {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
}

describe('main application', () => {
  let setIntervalSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    setIntervalSpy = jest.spyOn(global, 'setInterval');
    mockEnv.SYNC_MODE = 'push';
    (scraperModule.fetchMoviesFromUrl as jest.Mock).mockResolvedValue(mockMovies);
    (radarrModule.upsertMovies as jest.Mock).mockResolvedValue(undefined);
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    setIntervalSpy.mockRestore();
  });

  describe('startScheduledMonitoring', () => {
    it('should run immediately and schedule interval', async () => {
      startScheduledMonitoring(fakeStore());
      await flush();

      expect(scraperModule.fetchMoviesFromUrl).toHaveBeenCalledWith('https://letterboxd.com/user/watchlist');
      expect(radarrModule.upsertMovies).toHaveBeenCalledWith(mockMovies);
      expect(setIntervalSpy).toHaveBeenCalledWith(expect.any(Function), 600000);
    });

    it('should offer scraped movies to the store and reseed the cache when accepted', async () => {
      const store = fakeStore();
      startScheduledMonitoring(store);
      await flush();

      expect(store.offer).toHaveBeenCalledWith(mockMovies);
      expect(cacheModule.resetMovieCache).toHaveBeenCalledWith(mockMovies);
    });

    it('should leave the cache alone when the store holds a scrape', async () => {
      startScheduledMonitoring(fakeStore({ kind: 'hold', pendingKey: '', removed: ['1'] }));
      await flush();

      expect(cacheModule.resetMovieCache).not.toHaveBeenCalled();
      expect(radarrModule.upsertMovies).toHaveBeenCalledWith(mockMovies);
    });

    it('should not push to Radarr in list mode', async () => {
      mockEnv.SYNC_MODE = 'list';
      const store = fakeStore();
      startScheduledMonitoring(store);
      await flush();

      expect(store.offer).toHaveBeenCalledWith(mockMovies);
      expect(radarrModule.upsertMovies).not.toHaveBeenCalled();
    });

    it('should run again on interval', async () => {
      startScheduledMonitoring(fakeStore());
      await flush();

      jest.advanceTimersByTime(600000);
      await flush();

      expect(scraperModule.fetchMoviesFromUrl).toHaveBeenCalledTimes(2);
      expect(radarrModule.upsertMovies).toHaveBeenCalledTimes(2);
    });

    it('should log and keep scheduling when a run fails', async () => {
      const error = new Error('Could not get quality profile ID.');
      (radarrModule.upsertMovies as jest.Mock).mockRejectedValue(error);

      startScheduledMonitoring(fakeStore());
      await flush();

      expect(logger.error).toHaveBeenCalledWith({ err: error }, 'Sync run failed');

      jest.advanceTimersByTime(600000);
      await flush();

      expect(scraperModule.fetchMoviesFromUrl).toHaveBeenCalledTimes(2);
    });
  });

  describe('main', () => {
    it('should load state, seed the cache, start the server and schedule', async () => {
      const store = fakeStore();
      const stored = { version: 1 as const, url: 'u', scrapedAt: 't', movies: mockMovies };
      store.load.mockResolvedValue(stored);
      (stateModule.createListStore as jest.Mock).mockReturnValue(store);

      await main();
      await flush();

      expect(stateModule.createListStore).toHaveBeenCalledWith('/data', 'https://letterboxd.com/user/watchlist');
      expect(cacheModule.resetMovieCache).toHaveBeenCalledWith(mockMovies);
      expect(serverModule.startListServer).toHaveBeenCalledWith(3000, store.current);
      expect(setIntervalSpy).toHaveBeenCalled();
      expect(scraperModule.fetchMoviesFromUrl).toHaveBeenCalled();
    });
  });
});
