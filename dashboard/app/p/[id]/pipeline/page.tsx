import { Moved } from '../../../../components/pages/Insights';

// An older address of the Workflow page.
export const dynamicParams = false;
export function generateStaticParams() {
  return [{ id: '_' }];
}

export default function Page() {
  return <Moved />;
}
