import { Moved } from '../../../components/pages/Insights';

// The bare project address was the Workflow page. It opens the project's Inbox now (or the
// Workflow step an old link names). Exported once as /p/_.
export const dynamicParams = false;
export function generateStaticParams() {
  return [{ id: '_' }];
}

export default function Page() {
  return <Moved />;
}
