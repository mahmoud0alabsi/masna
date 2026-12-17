import { Workflow } from '../../../../components/pages/Workflow';

// An old link: /p/<id>/pipeline shows the Workflow screen.

export const dynamicParams = false;
export function generateStaticParams() {
  return [{ id: '_' }];
}

export default function Page() {
  return <Workflow />;
}
