import type { FastifyInstance } from 'fastify';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { requirePlatformPermission } from '../../plugins/platformAuth.js';
import { fail, ERROR_CODES } from '../../lib/errors.js';

// /v1/platform/docs — repo-root markdown viewer for KasirOS staff. Lives on
// the platform surface because these are engineering / SaaS docs (architecture,
// technical design, PRD, sprint plan). Tenant operators never need to read
// them to run their shop.
//
// Files live at the repo root which is `/workspace` inside both dev (bind-mount)
// and prod (Dockerfile COPY) containers.

type DocEntry = {
  slug: string;
  title: string;
  filename: string;
  description: string;
};

// Whitelist — never read arbitrary files. Order = display order in the UI.
const DOCS: DocEntry[] = [
  {
    slug: 'readme',
    title: 'README',
    filename: 'README.md',
    description: 'Project overview, run instructions, deferred items.'
  },
  {
    slug: 'roles',
    title: 'Roles & access',
    filename: 'ROLES.md',
    description: '6 tenant roles, full permission matrix, sidebar visibility per role, workflows.'
  },
  {
    slug: 'platform',
    title: 'Platform Console',
    filename: 'PLATFORM.md',
    description: 'SaaS-layer roles + console — for KasirOS staff managing customer tenants.'
  },
  {
    slug: 'architecture',
    title: 'Architecture',
    filename: 'ARCHITECTURE.md',
    description: 'System architecture, multi-tenant model, RLS, module boundaries.'
  },
  {
    slug: 'technical-design',
    title: 'Technical design',
    filename: 'TECHNICAL_DESIGN.md',
    description: 'Per-engine API surface, schemas, journal recipes, sprint deliverables.'
  },
  {
    slug: 'sprint-plan',
    title: 'Sprint plan',
    filename: 'SPRINT_PLAN.md',
    description: 'Sprint-by-sprint plan with checked-off deliverables.'
  },
  {
    slug: 'prd',
    title: 'PRD v2.1',
    filename: 'KasirOS_PRD_v2.1.md',
    description: 'Product requirements — Indonesian-market POS/inventory/finance for warungs.'
  }
];

// Read lazily — bonus that tests can swap KASIROS_DOCS_ROOT at any time.
const docsRoot = () => resolve(process.env.KASIROS_DOCS_ROOT ?? '/workspace');

export async function registerPlatformDocsRoutes(fastify: FastifyInstance) {
  fastify.get(
    '/',
    { preHandler: requirePlatformPermission('platform.tenant.read') },
    async () => {
      return {
        data: DOCS.map(({ slug, title, description }) => ({ slug, title, description }))
      };
    }
  );

  fastify.get(
    '/:slug',
    { preHandler: requirePlatformPermission('platform.tenant.read') },
    async (request, reply) => {
      const { slug } = request.params as { slug: string };
      const entry = DOCS.find((d) => d.slug === slug);
      if (!entry) {
        return fail(reply, ERROR_CODES.NOT_FOUND, `unknown doc slug: ${slug}`);
      }
      // Path is whitelisted via DOCS lookup above — no directory traversal risk.
      const path = join(docsRoot(), entry.filename);
      try {
        const content = await readFile(path, 'utf8');
        return {
          data: {
            slug: entry.slug,
            title: entry.title,
            filename: entry.filename,
            description: entry.description,
            content
          }
        };
      } catch (caught) {
        request.log.warn({ err: caught, path }, 'doc not found on disk');
        return fail(reply, ERROR_CODES.NOT_FOUND,
          `doc file not packaged in this image: ${entry.filename}`);
      }
    }
  );
}
