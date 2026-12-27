/**
 * Ulto static copy worker: serves the built PWA and gives the frontend a clear
 * answer for backend routes, which are not part of this static deployment.
 */
export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/health' || pathname === '/api' || pathname.startsWith('/api/')) {
      return Response.json(
        { detail: 'The AI backend is not included in this static copy of Ulto.' },
        { status: 503, headers: { 'cache-control': 'no-store' } },
      );
    }
    return env.ASSETS.fetch(request);
  },
};
