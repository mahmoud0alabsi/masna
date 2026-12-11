import { PrList } from '../../../../components/pages/PrList';

export const dynamicParams = false;
export function generateStaticParams() {
  return [{ id: '_' }];
}

export default function Page() {
  return <PrList />;
}
