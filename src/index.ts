require('dotenv').config();


import env from './util/env';
import logger from './util/logger';
import { fetchMoviesFromUrl } from './scraper';
import { resetMovieCache } from './scraper/cache';
import { upsertMovies } from './api/radarr';
import { createListStore, ListStore } from './state';
import { startListServer } from './server';

function startScheduledMonitoring(store: ListStore): void {
  const intervalMs = env.CHECK_INTERVAL_MINUTES * 60 * 1000;

  logger.info(`Starting scheduled monitoring. Will check every ${env.CHECK_INTERVAL_MINUTES} minutes.`);

  // Run immediately on startup
  run(store);

  // Then run on interval
  setInterval(async () => {
    await run(store);
  }, intervalMs);
}

async function run(store: ListStore) {
  try {
    const movies = await fetchMoviesFromUrl(env.LETTERBOXD_URL);

    const result = await store.offer(movies);
    if (result.kind === 'accept') {
      resetMovieCache(result.snapshot.movies);
    }

    if (env.SYNC_MODE === 'push') {
      await upsertMovies(movies);
    }
  } catch (error) {
    // Log and keep the scheduler alive; the next interval will retry.
    logger.error({ err: error }, 'Sync run failed');
  }
}

export async function main() {
  const store = createListStore(env.DATA_DIR, env.LETTERBOXD_URL);
  const stored = await store.load();
  resetMovieCache(stored?.movies);

  logger.info(`Sync mode: ${env.SYNC_MODE}`);
  startListServer(env.LIST_SERVER_PORT, store.current);
  startScheduledMonitoring(store);
}

export { startScheduledMonitoring };

// Only run main if this file is executed directly
if (require.main === module) {
  logger.info(`Lettarrboxd version ${process.env.APP_VERSION || 'dev'}`);
  main().catch(err => logger.error({ err }, 'Fatal error'));
}
