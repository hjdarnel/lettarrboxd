import http from 'node:http';
import { Snapshot } from './state';
import logger from './util/logger';

// Radarr's "Custom Lists" import list expects [{ id: <tmdbId> }]; extra fields are ignored.
export function toRadarrList(snapshot: Snapshot): { id: number; title: string }[] {
    return snapshot.movies.flatMap(movie =>
        movie.tmdbId ? [{ id: Number(movie.tmdbId), title: movie.name }] : []
    );
}

function send(res: http.ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
}

export function createListServer(getSnapshot: () => Snapshot | null): http.Server {
    return http.createServer((req, res) => {
        const { pathname } = new URL(req.url ?? '/', 'http://localhost');

        if (req.method !== 'GET') {
            return send(res, 405, { error: 'Method not allowed' });
        }

        const snapshot = getSnapshot();

        if (pathname === '/health') {
            return send(res, 200, {
                status: 'ok',
                scrapedAt: snapshot?.scrapedAt ?? null,
                movies: snapshot ? toRadarrList(snapshot).length : null
            });
        }

        if (pathname === '/' || pathname === '/list') {
            // A non-200 makes Radarr fail the sync instead of treating the list as empty.
            if (!snapshot) {
                return send(res, 503, { error: 'List has not been scraped yet' });
            }
            return send(res, 200, toRadarrList(snapshot));
        }

        return send(res, 404, { error: 'Not found' });
    });
}

export function startListServer(port: number, getSnapshot: () => Snapshot | null): http.Server {
    const server = createListServer(getSnapshot);
    server.listen(port, () => logger.info(`Serving Radarr import list on port ${port}`));
    return server;
}
