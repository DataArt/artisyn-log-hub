import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type {
  OpenApiDocument,
  OpenApiParameter,
  OpenApiResponse,
} from '../../../models/openapi';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import { CopyButton } from '../api-keys/CopyButton';
import {
  constraintsOf,
  curlCommand,
  fieldsOf,
  resolveSchema,
  typeLabel,
  type ApiRoute,
} from './openapi-schema';
import { ReferenceMarkdown } from './ReferenceMarkdown';
import { SchemaTree } from './SchemaTree';

const CODE_BLOCK =
  'text-xs font-mono bg-muted/50 border border-border rounded px-3 py-2 overflow-auto';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {title}
      </h4>
      {children}
    </section>
  );
}

function ParameterRow({
  parameter,
  doc,
}: {
  parameter: OpenApiParameter;
  doc: OpenApiDocument;
}) {
  return (
    <li className="py-1.5">
      <div className="flex flex-wrap items-baseline gap-x-2 text-xs">
        <span className="font-mono font-semibold">{parameter.name}</span>
        <span className="font-mono text-muted-foreground">
          {typeLabel(parameter.schema, doc)}
        </span>
        <span className="text-muted-foreground">
          {parameter.in}, {parameter.required ? 'required' : 'optional'}
        </span>
      </div>
      {parameter.description && (
        <ReferenceMarkdown text={parameter.description} className="text-xs" />
      )}
      {constraintsOf(parameter.schema, doc).map((text) => (
        <p key={text} className="text-xs text-muted-foreground break-words">
          {text}
        </p>
      ))}
    </li>
  );
}

function ResponseSection({
  status,
  response,
  doc,
}: {
  status: string;
  response: OpenApiResponse;
  doc: OpenApiDocument;
}) {
  return (
    <>
      <Section title={`Response ${status}`}>
        {response.description && (
          <ReferenceMarkdown text={response.description} className="text-xs" />
        )}
        {Object.entries(response.content ?? {}).map(([type, { schema }]) => {
          const description = schema && resolveSchema(schema, doc).description;
          return (
            <div key={type} data-testid="api-route-fields">
              <p className="font-mono text-xs text-muted-foreground">
                {type}
                {schema && `: ${typeLabel(schema, doc)}`}
              </p>
              {description && description !== response.description && (
                <ReferenceMarkdown text={description} className="text-xs" />
              )}
              {schema && (
                <SchemaTree fields={fieldsOf(schema, doc)} doc={doc} />
              )}
            </div>
          );
        })}
      </Section>
      {Object.entries(response.content ?? {}).map(
        ([type, { example }]) =>
          example !== undefined && (
            <Section key={type} title="Example">
              <pre
                className={`${CODE_BLOCK} max-h-96`}
                data-testid="api-route-example"
              >
                {JSON.stringify(example, null, 2)}
              </pre>
            </Section>
          ),
      )}
    </>
  );
}

function RouteDetails({
  route,
  doc,
}: {
  route: ApiRoute;
  doc: OpenApiDocument;
}) {
  const { description, parameters = [], responses } = route.operation;
  const curl = curlCommand(route, window.location.origin);
  const { copied, copy } = useCopyToClipboard(curl);
  return (
    <div className="flex flex-col gap-4 border-t border-border px-4 py-3">
      {description && <ReferenceMarkdown text={description} />}
      {parameters.length > 0 && (
        <Section title="Parameters">
          <ul data-testid="api-route-parameters">
            {parameters.map((parameter) => (
              <ParameterRow
                key={`${parameter.in}:${parameter.name}`}
                parameter={parameter}
                doc={doc}
              />
            ))}
          </ul>
        </Section>
      )}
      {/* A shared answer is a `$ref`; the page shows those once, under "Errors". */}
      {Object.entries(responses)
        .filter(([, response]) => response.$ref === undefined)
        .map(([status, response]) => (
          <ResponseSection
            key={status}
            status={status}
            response={response}
            doc={doc}
          />
        ))}
      <Section title="curl">
        <div className="flex items-start gap-2">
          <pre
            className={`${CODE_BLOCK} flex-1 min-w-0`}
            data-testid="api-route-curl"
          >
            {curl}
          </pre>
          <CopyButton copied={copied} copy={copy} />
        </div>
      </Section>
    </div>
  );
}

/** One route: a header line that expands to the full description. */
export function RouteCard({
  route,
  doc,
}: {
  route: ApiRoute;
  doc: OpenApiDocument;
}) {
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <article
      className="rounded-md border border-border bg-card"
      data-testid={`api-route-${route.operation.operationId}`}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-left text-sm hover:bg-accent/50"
      >
        <Chevron className="size-4 shrink-0 text-muted-foreground" />
        <span className="rounded bg-blue-50 px-1.5 py-0.5 font-mono text-xs font-semibold text-blue-700">
          {route.method}
        </span>
        <span className="min-w-0 break-all font-mono text-xs">
          {route.path}
        </span>
        <span className="text-muted-foreground">{route.operation.summary}</span>
      </button>
      {open && <RouteDetails route={route} doc={doc} />}
    </article>
  );
}
