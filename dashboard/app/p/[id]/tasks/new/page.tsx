import { TaskBoard } from '../../../../../components/pages/TaskBoard';

// The project's task list with the New task dialog open.
export const dynamicParams = false;
export function generateStaticParams() {
  return [{ id: '_' }];
}

export default function Page() {
  return <TaskBoard />;
}
