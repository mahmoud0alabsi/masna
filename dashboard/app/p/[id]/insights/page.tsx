import { Insights } from '../../../../components/pages/Insights';

export const dynamicParams = false;
export function generateStaticParams() {
  return [{ id: '_' }];
}

export default function Page() {
  return <Insights />;
}
