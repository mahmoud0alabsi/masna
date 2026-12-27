import { Rules } from '../../../../components/pages/Rules';

export const dynamicParams = false;
export function generateStaticParams() {
  return [{ id: '_' }];
}

export default function Page() {
  return <Rules />;
}
