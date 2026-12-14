import { LetterboxdMovie } from '.';

// A film's TMDB id never changes, so a film page only needs scraping once.
// Films without a TMDB id (usually TV shows) are refetched in case Letterboxd adds one later.
const movies = new Map<string, LetterboxdMovie>();

export function getCachedMovie(slug: string): LetterboxdMovie | undefined {
    return movies.get(slug);
}

export function cacheMovie(movie: LetterboxdMovie): void {
    if (movie.tmdbId) {
        movies.set(movie.slug, movie);
    }
}

export function resetMovieCache(seed: LetterboxdMovie[] = []): void {
    movies.clear();
    seed.forEach(cacheMovie);
}
