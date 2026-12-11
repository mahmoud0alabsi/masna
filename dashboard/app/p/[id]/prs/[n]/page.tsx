import { PrPage } from '../../../../../components/pages/PrPage';

export const dynamicParams = false;
export function generateStaticParams() {
  return [{ id: '_', n: '_' }];
}

export default function Page() {
  return <PrPage />;
}
