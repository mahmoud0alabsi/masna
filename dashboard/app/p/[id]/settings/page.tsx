import { Settings } from '../../../../components/pages/Settings';

export const dynamicParams = false;
export function generateStaticParams() {
  return [{ id: '_' }];
}

export default function Page() {
  return <Settings />;
}
