// Tasks live inside each project. The old all-projects addresses (/tasks, /tasks/new) send you to
// the project's own page when there is only one project to go to.

export function tasksTarget(kind: 'tasks' | 'newTask', projects: { id: string }[]): string | null {
  if (projects.length !== 1) return null;
  const base = `/p/${encodeURIComponent(projects[0].id)}/tasks`;
  return kind === 'newTask' ? `${base}/new` : base;
}
