import { Ledger } from '../../../../components/pages/Ledger';

export const dynamicParams = false;
export function generateStaticParams() {
  return [{ id: '_' }];
}

export default function Page() {
  return <Ledger />;
}
