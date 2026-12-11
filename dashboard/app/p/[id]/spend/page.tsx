import { Spend } from '../../../../components/pages/Spend';

export const dynamicParams = false;
export function generateStaticParams() {
  return [{ id: '_' }];
}

export default function Page() {
  return <Spend />;
}
