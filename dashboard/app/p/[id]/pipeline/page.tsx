import { Pipeline } from '../../../../components/pages/Pipeline';

export const dynamicParams = false;
export function generateStaticParams() {
  return [{ id: '_' }];
}

export default function Page() {
  return <Pipeline />;
}
