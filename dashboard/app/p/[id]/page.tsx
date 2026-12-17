import { Workflow } from '../../../components/pages/Workflow';

// Exported once as /p/_; the page reads the real project from the browser URL.
export const dynamicParams = false;
export function generateStaticParams() {
  return [{ id: '_' }];
}

export default function Page() {
  return <Workflow />;
}
