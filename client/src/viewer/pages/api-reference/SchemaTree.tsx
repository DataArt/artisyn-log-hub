import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import type { OpenApiDocument } from '../../../models/openapi';
import {
  constraintsOf,
  fieldsOf,
  resolveSchema,
  typeLabel,
  type SchemaField,
} from './openapi-schema';
import { ReferenceMarkdown } from './ReferenceMarkdown';

function FieldRow({
  field,
  doc,
}: {
  field: SchemaField;
  doc: OpenApiDocument;
}) {
  const [open, setOpen] = useState(false);
  const { description } = resolveSchema(field.schema, doc);
  const constraints = constraintsOf(field.schema, doc);
  const children = fieldsOf(field.schema, doc);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <li className="py-1.5">
      <div className="flex flex-wrap items-baseline gap-x-2 text-xs">
        {children.length > 0 ? (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className="-ml-4 inline-flex items-center gap-0.5 font-mono font-semibold hover:text-primary"
          >
            <Chevron className="size-3.5 shrink-0" />
            {field.name}
          </button>
        ) : (
          <span className="font-mono font-semibold">{field.name}</span>
        )}
        <span className="font-mono text-muted-foreground">
          {typeLabel(field.schema, doc)}
        </span>
        {!field.required && (
          <span className="text-muted-foreground">may be absent</span>
        )}
      </div>
      {description && (
        <ReferenceMarkdown text={description} className="text-xs" />
      )}
      {constraints.map((text) => (
        <p key={text} className="text-xs text-muted-foreground break-words">
          {text}
        </p>
      ))}
      {open && <SchemaTree fields={children} doc={doc} />}
    </li>
  );
}

/** Response fields; a field with fields of its own opens on a click. */
export function SchemaTree({
  fields,
  doc,
}: {
  fields: SchemaField[];
  doc: OpenApiDocument;
}) {
  if (fields.length === 0) return null;
  return (
    <ul className="ml-1 border-l border-border pl-5">
      {fields.map((field) => (
        <FieldRow key={field.name} field={field} doc={doc} />
      ))}
    </ul>
  );
}
