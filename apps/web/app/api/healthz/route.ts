// Web-tier healthcheck. Used by compose / load balancer to know the Next.js
// process is up and serving. Intentionally cheap — no upstream API ping; that
// is the API's own /health concern and adding it here couples liveness across
// tiers (a brief api blip would mark the web tier unhealthy too).

export const dynamic = 'force-dynamic';

export async function GET() {
  return Response.json({ status: 'ok', service: 'web' });
}
