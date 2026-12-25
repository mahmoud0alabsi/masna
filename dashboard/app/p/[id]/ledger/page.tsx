import { Moved } from '../../../../components/pages/Insights';

// An old address: this page is a tab of Insights now.
export const dynamicParams = false;
export function generateStaticParams() {
  return [{ id: '_' }];
}

export default function Page() {
  return <Moved />;
}
