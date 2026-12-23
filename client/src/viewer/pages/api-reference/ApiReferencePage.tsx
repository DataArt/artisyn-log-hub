import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useDeferredValue, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { OpenApiDocument } from '../../../models/openapi';
import { API_REFERENCE_URL, fetchApiReference } from '../../api';
import { PageState } from '../../components/PageState';
import { routes } from '../../hooks/useHashRoute';
import { Button } from '../../ui/button';
import { Input } from '../../ui/input';
import { matchesSearch, routesOf } from './openapi-schema';
import { ReferenceMarkdown } from './ReferenceMarkdown';
import { RouteCard } from './RouteCard';

function Reference({ doc }: { doc: OpenApiDocument }) {
  const [searchText, setSearchText] = useState('');
  const search = useDeferredValue(searchText.trim());
  const groupRefs = useRef(new Map<string, HTMLElement>());

  const allRoutes = useMemo(() => routesOf(doc), [doc]);
  const groups = useMemo(() => {
    const shown = allRoutes.filter((route) => matchesSearch(route, search));
    return doc.tags
      .map((tag) => ({
        ...tag,
        routes: shown.filter((r) => r.operation.tags.includes(tag.name)),
      }))
      .filter((group) => group.routes.length > 0);
  }, [doc, allRoutes, search]);

  return (
    <div className="flex h-full flex-col" data-testid="api-reference">
      <header className="flex flex-wrap items-center gap-3 border-b border-border px-6 py-3">
        <h1 className="text-lg font-semibold">
          {doc.info.title}{' '}
          <span className="text-sm font-normal text-muted-foreground">
            version {doc.info.version}
          </span>
        </h1>
        <Input
          type="search"
          aria-label="Search routes"
          placeholder="Search routes"
          className="h-8 w-72"
          data-testid="api-reference-search"
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
        />
        <div className="ml-auto flex items-center gap-4 text-sm">
          <Link
            to={routes.apiKeysTab('access-tokens')}
            className="text-primary hover:underline"
          >
            Access tokens
          </Link>
          <Link to={routes.main} className="text-primary hover:underline">
            Open Log Hub
          </Link>
          <Button asChild variant="outline" size="sm">
            <a href={API_REFERENCE_URL} download="log-hub-openapi-v1.json">
              <Download className="size-4" />
              Download JSON
            </a>
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <nav
          aria-label="Groups"
          className="hidden w-56 shrink-0 overflow-y-auto border-r border-border bg-muted/40 py-3 md:block"
        >
          {groups.map((group) => (
            <button
              key={group.name}
              type="button"
              onClick={() =>
                groupRefs.current.get(group.name)?.scrollIntoView()
              }
              className="flex w-full justify-between px-4 py-1.5 text-left text-sm text-muted-foreground hover:bg-accent"
            >
              {group.name}
              <span className="tabular-nums">{group.routes.length}</span>
            </button>
          ))}
        </nav>

        <main className="flex min-w-0 flex-1 flex-col gap-8 overflow-y-auto p-6">
          {search === '' && (
            <div className="max-w-4xl">
              <ReferenceMarkdown text={doc.info.description} />
              <div className="prose prose-sm max-w-none">
                <h2>Errors</h2>
              </div>
              <dl className="mt-2 flex flex-col gap-2 text-sm">
                {Object.entries(doc.components.responses).map(
                  ([status, { description }]) => (
                    <div key={status} className="flex gap-3">
                      <dt className="w-14 shrink-0 font-mono text-xs leading-6">
                        {status === 'default' ? 'other' : status}
                      </dt>
                      <dd className="min-w-0">
                        <ReferenceMarkdown text={description ?? ''} />
                      </dd>
                    </div>
                  ),
                )}
              </dl>
            </div>
          )}
          {groups.map((group) => (
            <section
              key={group.name}
              ref={(el) => {
                if (el) groupRefs.current.set(group.name, el);
                else groupRefs.current.delete(group.name);
              }}
              className="flex flex-col gap-2"
            >
              <h2 className="text-base font-semibold">{group.name}</h2>
              {group.description && (
                <p className="text-sm text-muted-foreground">
                  {group.description}
                </p>
              )}
              {group.routes.map((route) => (
                <RouteCard
                  key={route.operation.operationId}
                  route={route}
                  doc={doc}
                />
              ))}
            </section>
          ))}
          {groups.length === 0 && (
            <p className="text-sm text-muted-foreground">No routes match.</p>
          )}
        </main>
      </div>
    </div>
  );
}

/**
 * The reference of the public API, built from the OpenAPI document that the server ships as a
 * static file. It works signed out and offline and calls no API route.
 */
export function ApiReferencePage() {
  const { data, isLoading } = useQuery({
    queryKey: ['api-reference'],
    queryFn: fetchApiReference,
    staleTime: Infinity,
  });
  return (
    <div className="h-screen bg-background text-foreground font-sans">
      {data ? (
        <Reference doc={data} />
      ) : (
        <PageState
          message={isLoading ? 'Loading…' : 'Error'}
          variant={isLoading ? 'muted' : 'error'}
        />
      )}
    </div>
  );
}
