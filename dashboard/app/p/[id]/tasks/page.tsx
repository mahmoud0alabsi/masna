import { Tasks } from '../../../../components/pages/Tasks';

export const dynamicParams = false;
export function generateStaticParams() {
  return [{ id: '_' }];
}

export default function Page() {
  return <Tasks />;
}
