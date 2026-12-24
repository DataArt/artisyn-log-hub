import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { cn } from '../../lib/cn';

const remarkPlugins = [remarkGfm];

/** A description from the OpenAPI document. */
export function ReferenceMarkdown({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'prose prose-sm max-w-none break-words [&_p]:my-1 [&_code]:text-[0.95em]! [&_code]:font-medium!',
        className,
      )}
    >
      <ReactMarkdown remarkPlugins={remarkPlugins}>{text}</ReactMarkdown>
    </div>
  );
}
