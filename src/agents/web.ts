// Where a planner or a reviewer may read pages, to check a version or an API before saying so: package
// registries and official documentation, never a site anyone can publish to. A project can add sites
// (web_sites) or allow any site (web_access: any).

/** One owner per name: a site where anyone may host pages (github.io, readthedocs.io, vercel.app) is never listed whole. */
const GROUPS = [
  // Python
  ['pypi.org', 'docs.python.org', 'packaging.python.org', 'peps.python.org', 'pip.pypa.io', 'docs.astral.sh', 'docs.djangoproject.com', 'www.django-rest-framework.org',
  'docs.pytest.org', 'fastapi.tiangolo.com', 'flask.palletsprojects.com', 'docs.sqlalchemy.org', 'alembic.sqlalchemy.org', 'docs.pydantic.dev', 'docs.celeryq.dev',
  'redis.readthedocs.io', 'gunicorn.org', 'docs.gunicorn.org', 'www.uvicorn.org', 'python-poetry.org', 'mypy.readthedocs.io', 'numpy.org', 'pandas.pydata.org',],
  // JavaScript and the web
  ['www.npmjs.com', 'registry.npmjs.org', 'docs.npmjs.com', 'nodejs.org', 'pnpm.io', 'yarnpkg.com', 'bun.sh', 'docs.deno.com', 'jsr.io', 'www.typescriptlang.org',
  'developer.mozilla.org', 'web.dev', 'developer.chrome.com', 'www.w3.org', 'html.spec.whatwg.org', 'tc39.es', 'react.dev', 'reactnative.dev', 'docs.expo.dev',
  'nextjs.org', 'vuejs.org', 'nuxt.com', 'angular.dev', 'svelte.dev', 'docs.astro.build', 'remix.run', 'reactrouter.com', 'vite.dev', 'vitest.dev', 'jestjs.io',
  'playwright.dev', 'docs.cypress.io', 'testing-library.com', 'eslint.org', 'typescript-eslint.io', 'prettier.io', 'biomejs.dev', 'webpack.js.org', 'esbuild.github.io',
  'rollupjs.org', 'tailwindcss.com', 'ui.shadcn.com', 'www.radix-ui.com', 'tanstack.com', 'expressjs.com', 'docs.nestjs.com', 'fastify.dev', 'hono.dev',
  'www.prisma.io', 'orm.drizzle.team', 'zod.dev', 'trpc.io', 'socket.io', 'www.electronjs.org',],
  // Other languages
  ['go.dev', 'pkg.go.dev', 'crates.io', 'docs.rs', 'doc.rust-lang.org', 'rubygems.org', 'guides.rubyonrails.org', 'api.rubyonrails.org', 'docs.ruby-lang.org',
  'www.ruby-lang.org', 'packagist.org', 'www.php.net', 'getcomposer.org', 'laravel.com', 'symfony.com', 'docs.oracle.com', 'docs.spring.io', 'spring.io',
  'central.sonatype.com', 'maven.apache.org', 'docs.gradle.org', 'kotlinlang.org', 'developer.android.com', 'developer.apple.com', 'docs.swift.org', 'www.swift.org',
  'dart.dev', 'docs.flutter.dev', 'api.flutter.dev', 'pub.dev', 'learn.microsoft.com', 'www.nuget.org', 'elixir-lang.org', 'hexdocs.pm', 'docs.scala-lang.org', 'en.cppreference.com',],
  // Data
  ['www.postgresql.org', 'dev.mysql.com', 'mariadb.com', 'www.sqlite.org', 'redis.io', 'valkey.io', 'www.mongodb.com', 'www.elastic.co', 'clickhouse.com',
  'kafka.apache.org', 'spark.apache.org', 'airflow.apache.org', 'cassandra.apache.org', 'httpd.apache.org', 'www.rabbitmq.com', 'nginx.org', 'caddyserver.com', 'supabase.com',],
  // Containers, CI, cloud and services
  ['docs.docker.com', 'docs.github.com', 'docs.gitlab.com', 'kubernetes.io', 'helm.sh', 'developer.hashicorp.com', 'registry.terraform.io', 'docs.ansible.com',
  'docs.aws.amazon.com', 'cloud.google.com', 'developers.google.com', 'firebase.google.com', 'developers.cloudflare.com', 'vercel.com', 'docs.netlify.com', 'fly.io',
  'render.com', 'docs.digitalocean.com', 'docs.sentry.io', 'opentelemetry.io', 'prometheus.io', 'grafana.com', 'docs.stripe.com', 'www.twilio.com',
  'platform.openai.com', 'docs.claude.com', 'platform.claude.com', 'code.claude.com', 'linear.app', 'git-scm.com', 'www.openssl.org', 'owasp.org', 'cheatsheetseries.owasp.org',
  'datatracker.ietf.org', 'www.rfc-editor.org', 'semver.org', 'spec.openapis.org', 'json-schema.org', 'yaml.org'],
];

export const TRUSTED_SITES = GROUPS.flat();

/** Codex's web search takes at most this many domains. */
const CODEX_MAX = 100;

/**
 * The domains for Codex: the project's own, then the trusted ones a few from each group in turn, so
 * the cut leaves no language or tool out. Codex includes subdomains and takes no patterns.
 */
export function codexDomains(w: WebAccess | undefined): string[] {
  const turns = Array.from({ length: Math.max(...GROUPS.map((g) => g.length)) }, (_, i) => GROUPS.flatMap((g) => g[i] ?? [])).flat();
  return [...new Set([...(w?.sites ?? []).map((s) => s.replace(/^\*\./, '')), ...turns])].slice(0, CODEX_MAX);
}

/** Sites with official documentation beside pages anyone can write: only what is under the path may be read. */
export const DOCS_ONLY: Record<string, string> = {
  'www.postgresql.org': '/docs/', 'www.mongodb.com': '/docs/', 'grafana.com': '/docs/', 'datatracker.ietf.org': '/doc/html/rfc',
};

/** GitHub organisations whose releases and files may be read: the ones CI workflows and common stacks come from. */
export const GITHUB_OWNERS = [
  'actions', 'github', 'docker', 'docker-library', 'aws-actions', 'azure', 'google-github-actions', 'hashicorp', 'kubernetes', 'helm', 'nodejs', 'npm', 'pnpm', 'yarnpkg',
  'oven-sh', 'denoland', 'vercel', 'facebook', 'vuejs', 'angular', 'sveltejs', 'vitejs', 'vitest-dev', 'jestjs', 'microsoft', 'python', 'pypa', 'astral-sh', 'django', 'encode',
  'pallets', 'fastapi', 'pydantic', 'golang', 'rust-lang', 'ruby', 'rails', 'laravel', 'symfony', 'spring-projects', 'gradle', 'prisma', 'drizzle-team', 'redis', 'postgres',
  'aquasecurity', 'codecov', 'anthropics',
];

/**
 * Whether a page is an official one that a site's name alone cannot tell: an official GitHub
 * organisation's releases and files, or a Docker official image. Never issues, pull requests,
 * discussions or a commit by its hash, where anyone's words or a fork's files show under the
 * organisation's name. Self-contained: the agent's container runs its source.
 */
export function officialPage(address: string, owners: string[], docs: Record<string, string> = {}): boolean {
  let u: URL;
  try {
    u = new URL(address);
  } catch {
    return false;
  }
  // An escaped letter or a doubled slash is read differently here than by the site: none is allowed.
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password || u.port || u.pathname.includes('%') || u.pathname.includes('//')) return false;
  if (Object.hasOwn(docs, u.hostname)) return u.pathname.startsWith(docs[u.hostname]!);
  const [first, second, third, fourth] = u.pathname.split('/').slice(1);
  const branchOrTag = (ref: string | undefined) => Boolean(ref) && ref !== 'refs' && ref !== 'pull' && !/^[0-9a-f]{7,40}$/i.test(ref!);
  const official = () => owners.includes((first ?? '').toLowerCase());
  if (u.hostname === 'github.com') {
    if (!official()) return false;
    if (!third) return true;
    if (third === 'releases' || third === 'tags') return true;
    return (third === 'blob' || third === 'tree' || third === 'raw') && branchOrTag(fourth);
  }
  if (u.hostname === 'raw.githubusercontent.com') return official() && branchOrTag(third);
  if (u.hostname === 'hub.docker.com') return /^\/(_\/|r\/library\/|v2\/repositories\/library\/|v2\/namespaces\/library\/)/.test(u.pathname);
  return false;
}

/** What a project says about the web. */
export interface WebAccess {
  any: boolean;
  /** Hosts the project added: example.com, or *.example.com for its subdomains. */
  sites: string[];
}

/** The sites open whole: every trusted one but those limited to their documentation, and the project's own. */
export const sitesOf = (w: WebAccess | undefined): string[] => [...new Set([...TRUSTED_SITES.filter((s) => !Object.hasOwn(DOCS_ONLY, s)), ...(w?.sites ?? [])])];

/**
 * A PreToolUse hook for Claude Code, whose own rules match a site's name only: it allows the official
 * pages, and refuses the rest of a documentation-only site, some of which Claude Code would open unasked.
 */
export function officialPagesHook(): string {
  const source = `const ok=${officialPage.toString()},docs=${JSON.stringify(DOCS_ONLY)};let d='';process.stdin.on('data',(c)=>(d+=c)).on('end',()=>{try{const u=JSON.parse(d).tool_input.url;const yes=ok(u,${JSON.stringify(GITHUB_OWNERS)},docs);if(yes||Object.hasOwn(docs,new URL(u).hostname))console.log(JSON.stringify({hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:yes?'allow':'deny'}}))}catch{}})`;
  return `node -e "eval(Buffer.from('${Buffer.from(source).toString('base64')}','base64').toString())"`;
}

/** Told to the planner and reviewers, so they do not spend calls on pages that will be refused. */
export function webNote(w: WebAccess | undefined, paths: boolean): string {
  if (w?.any) return '';
  const official = paths
    ? ` You can also open releases and files (by branch or tag) of official GitHub organisations (${GITHUB_OWNERS.join(', ')}), Docker official images on hub.docker.com, and these pages: ${Object.entries(DOCS_ONLY).map(([h, at]) => h + at + '...').join(', ')}.`
    : '';
  return `\n\n## Pages you can open\n\nPage reading is limited to these sites: ${(paths ? sitesOf(w) : codexDomains(w)).join(', ')}.${official} Anything else is refused, so do not try it.`;
}
