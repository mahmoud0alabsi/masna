import { Orchestration } from '../../../components/pages/Orchestration';

// Exported once as /p/_; the page reads the real project from the browser URL.
export const dynamicParams = false;
export function generateStaticParams() {
  return [{ id: '_' }];
}

export default function Page() {
  return <Orchestration />;
}
