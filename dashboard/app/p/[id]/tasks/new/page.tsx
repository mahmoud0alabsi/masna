import { NewTask } from '../../../../../components/pages/NewTask';

export const dynamicParams = false;
export function generateStaticParams() {
  return [{ id: '_' }];
}

export default function Page() {
  return <NewTask />;
}
