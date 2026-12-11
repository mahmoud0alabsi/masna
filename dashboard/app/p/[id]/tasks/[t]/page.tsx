import { TaskPage } from '../../../../../components/pages/TaskPage';

export const dynamicParams = false;
export function generateStaticParams() {
  return [{ id: '_', t: '_' }];
}

export default function Page() {
  return <TaskPage />;
}
