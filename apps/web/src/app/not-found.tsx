import { Message, Page } from '@/views/parts';
import { CircleHelp } from 'lucide-react';

export default function NotFound() {
  return (
    <Page>
      <Message
        icon={<CircleHelp size={28} />}
        title="Page not found"
        actions={
          <a className="button button--wide" href="/">
            Join a class
          </a>
        }
      >
        <p className="lead">Check the link your instructor sent you, or enter the code.</p>
      </Message>
    </Page>
  );
}
