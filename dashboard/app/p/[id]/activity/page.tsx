import { Activity } from '../../../../components/pages/Activity';

export const dynamicParams = false;
export function generateStaticParams() {
  return [{ id: '_' }];
}

export default function Page() {
  return <Activity />;
}
