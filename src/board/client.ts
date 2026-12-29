import { githubFetch } from '../hosts/request.ts';
// Minimal GitHub Projects GraphQL client: just what the board sync needs. A board on a
// personal account is out of reach of GitHub Apps and fine-grained tokens, so this uses
// the person's own classic token (scope: project), from the env var the project names.
// The token is sent as the Authorization header and never appears in errors or logs.

export interface BoardRef {
  ownerKind: 'user' | 'organization';
  owner: string;
  number: number;
}

/** https://github.com/users/NAME/projects/3 or /orgs/NAME/projects/3, with or without a view after it. */
export function parseBoardUrl(url: string): BoardRef | null {
  const m = /^https:\/\/[^/\s?#]+\/(users|orgs)\/([A-Za-z0-9][A-Za-z0-9-]*)\/projects\/(\d+)(?:[/?#]\S*)?$/.exec(url.trim());
  return m ? { ownerKind: m[1] === 'users' ? 'user' : 'organization', owner: m[2], number: Number(m[3]) } : null;
}

export interface Board {
  id: string;
  title: string;
  /** The board's Status field and its columns. */
  statusFieldId: string;
  columns: { id: string; name: string }[];
}

export interface BoardItem {
  id: string;
  /** redacted: the token may not read it (an issue in a private repository). */
  kind: 'draft' | 'issue' | 'other' | 'redacted';
  title: string;
  body: string;
  /** The Status column, or null when the card has none. */
  status: string | null;
  archived: boolean;
  /** A link a person can open: the issue, or the card on the board. */
  url: string;
  draftId?: string;
  issue?: { number: number; repo: string; author: string };
}

/** The token's request limit, as GitHub last reported it. */
export interface RateLimit {
  remaining: number;
  limit: number;
  /** When it resets, in ms since 1970. */
  resetAt: number;
}

export interface BoardApi {
  /** Null until GitHub has answered once, or when it does not say. */
  limit?(): RateLimit | null;
  /** The login the token belongs to. */
  viewer(): Promise<string>;
  board(): Promise<Board>;
  /** Every card, archived ones included. */
  items(boardId: string): Promise<BoardItem[]>;
  item(itemId: string): Promise<BoardItem | null>;
  setStatus(boardId: string, itemId: string, fieldId: string, columnId: string): Promise<void>;
  addDraft(boardId: string, title: string, body: string): Promise<BoardItem>;
  editDraft(draftId: string, body: string): Promise<void>;
}

const ITEM_FIELDS = `id databaseId type isArchived
  fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
  content {
    ... on DraftIssue { id title body }
    ... on Issue { title body url number repository { nameWithOwner } author { login } }
    ... on PullRequest { title }
  }`;

export class BoardClient implements BoardApi {
  private token: string;
  private boardUrl: string;
  private url: string;
  private fetchFn: typeof fetch;
  private login: string | null = null;
  private rate: RateLimit | null = null;

  constructor(opts: { token: string; boardUrl: string; apiUrl?: string; fetchFn?: typeof fetch }) {
    this.token = opts.token;
    this.boardUrl = opts.boardUrl;
    // GitHub Enterprise Server serves GraphQL at /api/graphql, next to /api/v3.
    this.url = `${(opts.apiUrl ?? 'https://api.github.com').replace(/\/+$/, '').replace(/\/api\/v3$/, '/api')}/graphql`;
    this.fetchFn = opts.fetchFn ?? fetch;
  }

  private async gql<T = any>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const res = await githubFetch(this.fetchFn, this.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.token}`, 'User-Agent': 'masna' },
      body: JSON.stringify({ query, variables }),
    });
    this.readLimit(res);
    const clean = (s: string) => s.replaceAll(this.token, '***');
    if (!res.ok) throw new Error(`GitHub board ${res.status}: ${clean(await res.text()).slice(0, 200)}`);
    const body: any = await res.json();
    // A card the token cannot read comes back as an error beside the data: keep the data.
    const fatal = (body.errors ?? []).filter((e: any) => !(body.data && e.path?.includes('content')));
    if (fatal.length) throw new Error(`GitHub board: ${clean(String(fatal[0].message)).slice(0, 300)}`);
    return body.data as T;
  }

  limit(): RateLimit | null {
    return this.rate;
  }

  private readLimit(res: Response): void {
    const num = (name: string) => (res.headers.get(name) === null ? NaN : Number(res.headers.get(name)));
    const retry = num('retry-after');
    // GitHub's limit on bursts says only how long to stay away.
    if ((res.status === 403 || res.status === 429) && retry > 0) {
      this.rate = { remaining: 0, limit: 1, resetAt: Date.now() + retry * 1000 };
      return;
    }
    const [remaining, limit, reset] = [num('x-ratelimit-remaining'), num('x-ratelimit-limit'), num('x-ratelimit-reset')];
    if (Number.isFinite(remaining) && limit > 0 && reset > 0) this.rate = { remaining, limit, resetAt: reset * 1000 };
  }

  async viewer(): Promise<string> {
    this.login ??= (await this.gql<any>('query { viewer { login } }')).viewer.login as string;
    return this.login;
  }

  async board(): Promise<Board> {
    const ref = parseBoardUrl(this.boardUrl);
    if (!ref) throw new Error('GitHub board: the board address is not a project URL');
    const d: any = await this.gql(
      `query($owner: String!, $number: Int!) { ${ref.ownerKind}(login: $owner) { projectV2(number: $number) {
         id title field(name: "Status") { ... on ProjectV2SingleSelectField { id options { id name } } } } } }`,
      { owner: ref.owner, number: ref.number },
    );
    const p = d[ref.ownerKind]?.projectV2;
    if (!p) throw new Error(`GitHub board: no project ${ref.number} for ${ref.owner}, or the token may not see it`);
    if (!p.field?.id) throw new Error(`GitHub board: "${p.title}" has no Status field`);
    return { id: p.id, title: p.title, statusFieldId: p.field.id, columns: p.field.options };
  }

  private toItem(n: any): BoardItem {
    const c = n.content ?? {};
    const kind: BoardItem['kind'] = n.type === 'DRAFT_ISSUE' ? 'draft' : n.type === 'ISSUE' && c.url ? 'issue' : n.type === 'REDACTED' || (n.type === 'ISSUE' && !c.url) ? 'redacted' : 'other';
    const card = `${this.boardUrl.replace(/[?#].*$/, '').replace(/\/views\/\d+\/?$/, '').replace(/\/+$/, '')}?pane=item&itemId=${n.databaseId}`;
    return {
      id: n.id,
      kind,
      title: c.title ?? '',
      body: c.body ?? '',
      status: n.fieldValueByName?.name ?? null,
      archived: Boolean(n.isArchived),
      url: kind === 'issue' ? c.url : card,
      ...(kind === 'draft' ? { draftId: c.id } : {}),
      ...(kind === 'issue' ? { issue: { number: c.number, repo: c.repository.nameWithOwner, author: c.author?.login ?? '' } } : {}),
    };
  }

  async items(boardId: string): Promise<BoardItem[]> {
    const out: BoardItem[] = [];
    let after: string | null = null;
    for (let page = 0; page < 50; page++) {
      const d: any = await this.gql(
        `query($id: ID!, $after: String) { node(id: $id) { ... on ProjectV2 {
           items(first: 100, after: $after, archivedStates: [ARCHIVED, NOT_ARCHIVED]) { nodes { ${ITEM_FIELDS} } pageInfo { hasNextPage endCursor } } } } }`,
        { id: boardId, after },
      );
      const items = d.node?.items;
      if (!items) throw new Error('GitHub board: the board could not be read');
      out.push(...items.nodes.filter(Boolean).map((n: any) => this.toItem(n)));
      if (!items.pageInfo.hasNextPage) break;
      after = items.pageInfo.endCursor;
    }
    return out;
  }

  async item(itemId: string): Promise<BoardItem | null> {
    const d: any = await this.gql(`query($id: ID!) { node(id: $id) { ... on ProjectV2Item { ${ITEM_FIELDS} } } }`, { id: itemId });
    return d.node?.id ? this.toItem(d.node) : null;
  }

  async setStatus(boardId: string, itemId: string, fieldId: string, columnId: string): Promise<void> {
    await this.gql(
      `mutation($input: UpdateProjectV2ItemFieldValueInput!) { updateProjectV2ItemFieldValue(input: $input) { projectV2Item { id } } }`,
      { input: { projectId: boardId, itemId, fieldId, value: { singleSelectOptionId: columnId } } },
    );
  }

  async addDraft(boardId: string, title: string, body: string): Promise<BoardItem> {
    const d: any = await this.gql(`mutation($input: AddProjectV2DraftIssueInput!) { addProjectV2DraftIssue(input: $input) { projectItem { ${ITEM_FIELDS} } } }`, {
      input: { projectId: boardId, title, body },
    });
    return this.toItem(d.addProjectV2DraftIssue.projectItem);
  }

  async editDraft(draftId: string, body: string): Promise<void> {
    await this.gql(`mutation($input: UpdateProjectV2DraftIssueInput!) { updateProjectV2DraftIssue(input: $input) { draftIssue { id } } }`, {
      input: { draftIssueId: draftId, body },
    });
  }
}
