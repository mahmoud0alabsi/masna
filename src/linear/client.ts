// Minimal Linear GraphQL client: just what the task pipeline needs. The API key
// comes from the env var the project names; it is sent as the Authorization
// header and never appears in errors or logs.

export interface LinearIssue {
  id: string;
  identifier: string;
  title: string;
  description: string;
  url: string;
  state: string;
  labels: string[];
  updatedAt: string;
  /** The Linear project's name, when the issue is in one. */
  project?: string;
  /** Who the issue is assigned to, and who opened it; null or absent when nobody. */
  assigneeId?: string | null;
  creatorId?: string | null;
}

export interface LinearUser {
  id: string;
  name: string;
  email: string;
}

export interface LinearComment {
  id: string;
  body: string;
  createdAt: string;
  userEmail: string | null;
  userName: string | null;
}

export interface LinearApi {
  /** Who the API key belongs to. */
  viewer(): Promise<LinearUser>;
  assign(issueId: string, userId: string): Promise<void>;
  listIssues(team: string, label: string, updatedSince: string | null, project?: string): Promise<LinearIssue[]>;
  /** These issues as they are now, whatever their label; ones that cannot be read are left out. */
  issuesById(ids: string[]): Promise<LinearIssue[]>;
  /** The issue's direct sub-issues, the first 50. */
  subIssues(issueId: string): Promise<LinearIssue[]>;
  comments(issueId: string): Promise<LinearComment[]>;
  teamStates(team: string): Promise<{ id: string; name: string }[]>;
  createIssue(team: string, label: string, title: string, description: string, project?: string, assigneeId?: string): Promise<LinearIssue>;
  setState(issueId: string, stateId: string): Promise<void>;
  comment(issueId: string, body: string): Promise<string>;
  editComment(commentId: string, body: string): Promise<void>;
  attachUrl(issueId: string, url: string, title: string): Promise<void>;
  /** Who last moved the issue to another status, from the issue history. */
  lastStateChange(issueId: string): Promise<{ toState: string; actorEmail: string | null; at: string } | null>;
}

const ISSUE_FIELDS = 'id identifier title description url updatedAt state { name } labels { nodes { name } } project { name } assignee { id } creator { id }';

function toIssue(n: any): LinearIssue {
  return {
    id: n.id,
    identifier: n.identifier,
    title: n.title ?? '',
    description: n.description ?? '',
    url: n.url,
    state: n.state?.name ?? '',
    labels: (n.labels?.nodes ?? []).map((l: any) => l.name),
    ...(n.project?.name ? { project: n.project.name } : {}),
    updatedAt: n.updatedAt,
    assigneeId: n.assignee?.id ?? null,
    creatorId: n.creator?.id ?? null,
  };
}

export class LinearClient implements LinearApi {
  private apiKey: string;
  private fetchFn: typeof fetch;
  private url: string;

  constructor(opts: { apiKey: string; fetchFn?: typeof fetch; url?: string }) {
    this.apiKey = opts.apiKey;
    this.fetchFn = opts.fetchFn ?? fetch;
    this.url = opts.url ?? 'https://api.linear.app/graphql';
  }

  private async gql<T = any>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const res = await this.fetchFn(this.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: this.apiKey, 'User-Agent': 'masna' },
      body: JSON.stringify({ query, variables }),
    });
    if (!res.ok) throw new Error(`Linear ${res.status}: ${(await res.text()).replaceAll(this.apiKey, '***').slice(0, 200)}`);
    const body: any = await res.json();
    if (body.errors?.length) throw new Error(`Linear: ${String(body.errors[0].message).replaceAll(this.apiKey, '***')}`);
    return body.data as T;
  }

  async viewer(): Promise<LinearUser> {
    const d: any = await this.gql('query { viewer { id name email } }');
    return { id: d.viewer.id, name: d.viewer.name ?? '', email: d.viewer.email ?? '' };
  }

  async assign(issueId: string, userId: string): Promise<void> {
    await this.gql(`mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success } }`, {
      id: issueId, input: { assigneeId: userId },
    });
  }

  async listIssues(team: string, label: string, updatedSince: string | null, project?: string): Promise<LinearIssue[]> {
    const filter: Record<string, unknown> = { team: { key: { eq: team } }, labels: { name: { eq: label } } };
    if (project) filter.project = { name: { eq: project } };
    if (updatedSince) filter.updatedAt = { gt: updatedSince };
    const out: LinearIssue[] = [];
    let after: string | null = null;
    for (let page = 0; page < 40; page++) {
      const d: any = await this.gql(
        `query($filter: IssueFilter, $after: String) { issues(first: 50, after: $after, filter: $filter, orderBy: updatedAt) {
           nodes { ${ISSUE_FIELDS} } pageInfo { hasNextPage endCursor } } }`,
        { filter, after },
      );
      out.push(...d.issues.nodes.map(toIssue));
      if (!d.issues.pageInfo?.hasNextPage) break;
      after = d.issues.pageInfo.endCursor;
    }
    return out;
  }

  async issuesById(ids: string[]): Promise<LinearIssue[]> {
    const out: LinearIssue[] = [];
    for (let i = 0; i < ids.length; i += 50) {
      const d: any = await this.gql(`query($ids: [ID!]) { issues(first: 50, filter: { id: { in: $ids } }) { nodes { ${ISSUE_FIELDS} } } }`, {
        ids: ids.slice(i, i + 50),
      });
      out.push(...d.issues.nodes.map(toIssue));
    }
    return out;
  }

  async subIssues(issueId: string): Promise<LinearIssue[]> {
    const d: any = await this.gql(`query($id: String!) { issue(id: $id) { children(first: 50) { nodes { ${ISSUE_FIELDS} } } } }`, { id: issueId });
    return (d.issue?.children?.nodes ?? []).map(toIssue);
  }

  async comments(issueId: string): Promise<LinearComment[]> {
    const d: any = await this.gql(
      `query($id: String!) { issue(id: $id) { comments(first: 100) { nodes { id body createdAt user { email name } } } } }`,
      { id: issueId },
    );
    return (d.issue?.comments?.nodes ?? []).map((c: any) => ({
      id: c.id, body: c.body ?? '', createdAt: c.createdAt, userEmail: c.user?.email ?? null, userName: c.user?.name ?? null,
    }));
  }

  async teamStates(team: string): Promise<{ id: string; name: string }[]> {
    const d: any = await this.gql(`query($team: String!) { teams(filter: { key: { eq: $team } }) { nodes { id states { nodes { id name } } } } }`, { team });
    const t = d.teams.nodes[0];
    if (!t) throw new Error(`Linear: no team with key ${team}`);
    return t.states.nodes;
  }

  async createIssue(team: string, label: string, title: string, description: string, project?: string, assigneeId?: string): Promise<LinearIssue> {
    const d: any = await this.gql(
      `query($team: String!, $label: String!, $project: String) {
         teams(filter: { key: { eq: $team } }) { nodes { id labels(filter: { name: { eq: $label } }) { nodes { id } }
           projects(filter: { name: { eq: $project } }) { nodes { id } } } }
         issueLabels(filter: { name: { eq: $label } }) { nodes { id team { id } } } }`,
      { team, label, project: project ?? '' },
    );
    const t = d.teams.nodes[0];
    if (!t) throw new Error(`Linear: no team with key ${team}`);
    const projectId: string | undefined = project ? t.projects?.nodes?.[0]?.id : undefined;
    if (project && !projectId) throw new Error(`Linear: no project named ${project} in team ${team}`);
    let labelId: string | undefined =
      t.labels?.nodes?.[0]?.id ?? (d.issueLabels?.nodes ?? []).find((l: any) => !l.team || l.team.id === t.id)?.id;
    if (!labelId) {
      const c: any = await this.gql(`mutation($input: IssueLabelCreateInput!) { issueLabelCreate(input: $input) { issueLabel { id } } }`, {
        input: { name: label, teamId: t.id },
      });
      labelId = c.issueLabelCreate.issueLabel.id;
    }
    const r: any = await this.gql(`mutation($input: IssueCreateInput!) { issueCreate(input: $input) { issue { ${ISSUE_FIELDS} } } }`, {
      input: { teamId: t.id, title, description, labelIds: [labelId], ...(projectId ? { projectId } : {}), ...(assigneeId ? { assigneeId } : {}) },
    });
    return toIssue(r.issueCreate.issue);
  }

  async setState(issueId: string, stateId: string): Promise<void> {
    await this.gql(`mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success } }`, {
      id: issueId, input: { stateId },
    });
  }

  async comment(issueId: string, body: string): Promise<string> {
    const d: any = await this.gql(`mutation($input: CommentCreateInput!) { commentCreate(input: $input) { comment { id } } }`, {
      input: { issueId, body },
    });
    return d.commentCreate.comment.id;
  }

  async editComment(commentId: string, body: string): Promise<void> {
    await this.gql(`mutation($id: String!, $input: CommentUpdateInput!) { commentUpdate(id: $id, input: $input) { success } }`, {
      id: commentId, input: { body },
    });
  }

  async lastStateChange(issueId: string): Promise<{ toState: string; actorEmail: string | null; at: string } | null> {
    const d: any = await this.gql(
      `query($id: String!) { issue(id: $id) { history(first: 25) { nodes { createdAt toState { name } actor { email } } } } }`,
      { id: issueId },
    );
    const moves = (d.issue?.history?.nodes ?? []).filter((h: any) => h.toState);
    moves.sort((a: any, b: any) => (a.createdAt < b.createdAt ? 1 : -1));
    const m = moves[0];
    return m ? { toState: m.toState.name, actorEmail: m.actor?.email ?? null, at: m.createdAt } : null;
  }

  async attachUrl(issueId: string, url: string, title: string): Promise<void> {
    await this.gql(`mutation($issueId: String!, $url: String!, $title: String) { attachmentLinkURL(issueId: $issueId, url: $url, title: $title) { success } }`, {
      issueId, url, title,
    });
  }
}
