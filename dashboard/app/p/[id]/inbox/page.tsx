import { Inbox } from '../../../../components/pages/Inbox';

// A project's home. Exported once as /p/_/inbox; the page reads the real project from the browser URL.
export const dynamicParams = false;
export function generateStaticParams() {
  return [{ id: '_' }];
}

export default function Page() {
  return <Inbox />;
}
