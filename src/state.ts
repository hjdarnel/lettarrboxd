import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { LetterboxdMovie } from './scraper';
import logger from './util/logger';

const movieSchema = z.object({
    id: z.number(),
    name: z.string(),
    imdbId: z.string().nullish(),
    tmdbId: z.string().nullish(),
    publishedYear: z.number().nullish(),
    slug: z.string()
});

const snapshotSchema = z.object({
    version: z.literal(1),
    url: z.string(),
    scrapedAt: z.string(),
    movies: z.array(movieSchema)
});

export type Snapshot = z.infer<typeof snapshotSchema>;

export type Reconciliation =
    | { kind: 'accept'; snapshot: Snapshot }
    | { kind: 'hold'; pendingKey: string; removed: string[] };

const STATE_FILE = 'state.json';

function tmdbIds(movies: LetterboxdMovie[]): string[] {
    return movies.flatMap(movie => movie.tmdbId ? [movie.tmdbId] : []);
}

function keyOf(movies: LetterboxdMovie[]): string {
    return [...new Set(tmdbIds(movies))].sort().join(',');
}

// A Cloudflare challenge or a half-rendered page can scrape as a short or empty
// list without throwing. With Radarr's "Clean Library" on, serving that would
// unmonitor or delete films, so a scrape that removes films (or is empty) is only
// accepted once the next scrape returns the same list.
export function reconcile(previous: Snapshot | null, incoming: Snapshot, pendingKey: string | null): Reconciliation {
    const incomingKey = keyOf(incoming.movies);
    const sameSource = previous !== null && previous.url === incoming.url;
    const incomingIds = new Set(tmdbIds(incoming.movies));
    const removed = sameSource ? tmdbIds(previous.movies).filter(id => !incomingIds.has(id)) : [];
    const suspicious = removed.length > 0 || incoming.movies.length === 0;

    if (!suspicious || incomingKey === pendingKey) {
        return { kind: 'accept', snapshot: incoming };
    }

    return { kind: 'hold', pendingKey: incomingKey, removed };
}

export async function loadSnapshot(dataDir: string): Promise<Snapshot | null> {
    const file = path.join(dataDir, STATE_FILE);

    let raw: string;
    try {
        raw = await fs.readFile(file, 'utf8');
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            return null;
        }
        throw error;
    }

    try {
        const result = snapshotSchema.safeParse(JSON.parse(raw));
        if (result.success) {
            return result.data;
        }
        logger.warn({ issues: result.error.issues }, `Ignoring invalid ${file}`);
    } catch (error) {
        logger.warn({ err: error }, `Ignoring unreadable ${file}`);
    }
    return null;
}

export async function saveSnapshot(dataDir: string, snapshot: Snapshot): Promise<void> {
    const file = path.join(dataDir, STATE_FILE);
    const tmp = `${file}.tmp`;
    await fs.mkdir(dataDir, { recursive: true });
    await fs.writeFile(tmp, JSON.stringify(snapshot, null, 2));
    await fs.rename(tmp, file);
}

export function createListStore(dataDir: string, url: string) {
    let current: Snapshot | null = null;
    let pendingKey: string | null = null;

    return {
        current: (): Snapshot | null => current,

        async load(): Promise<Snapshot | null> {
            const stored = await loadSnapshot(dataDir);
            if (stored && stored.url !== url) {
                logger.info(`Stored list was scraped from ${stored.url}; it will be replaced after the first scrape of ${url}`);
            }
            current = stored?.url === url ? stored : null;
            return stored;
        },

        async offer(movies: LetterboxdMovie[]): Promise<Reconciliation> {
            const incoming: Snapshot = { version: 1, url, scrapedAt: new Date().toISOString(), movies };
            const result = reconcile(current, incoming, pendingKey);

            if (result.kind === 'hold') {
                pendingKey = result.pendingKey;
                logger.warn(
                    { removed: result.removed, movies: movies.length },
                    'Scrape removed films or came back empty; keeping the previous list until the next scrape confirms it'
                );
                return result;
            }

            pendingKey = null;
            current = result.snapshot;
            try {
                await saveSnapshot(dataDir, result.snapshot);
            } catch (error) {
                logger.error({ err: error }, `Could not write ${STATE_FILE} to ${dataDir}; serving the list from memory`);
            }
            return result;
        }
    };
}

export type ListStore = ReturnType<typeof createListStore>;
