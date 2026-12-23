import { useSearchParams } from 'react-router-dom';
import { ToggleGroup, ToggleGroupItem } from '@/ui/toggle-group';
import { PatSettingsCard } from './PatSettingsCard';
import { PatTokenList } from './PatTokenList';
import { PatUsageView } from './PatUsageView';

/** Personal access tokens of the whole server; `view=usage` in the URL opens the usage. */
export function AdminAccessTokensTab() {
  const [searchParams, setSearchParams] = useSearchParams();
  const view = searchParams.get('view') === 'usage' ? 'usage' : 'tokens';

  function setView(next: string) {
    const nextParams = new URLSearchParams(searchParams);
    if (next === 'usage') nextParams.set('view', next);
    else nextParams.delete('view');
    setSearchParams(nextParams, { replace: true });
  }

  return (
    <div
      className="flex flex-col gap-4 p-4"
      data-testid="admin-access-tokens-tab"
    >
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        value={view}
        onValueChange={(next) => {
          // Empty when the active item is clicked again.
          if (next) setView(next);
        }}
        aria-label="View"
      >
        <ToggleGroupItem value="tokens" data-testid="admin-pat-view-tokens">
          Tokens
        </ToggleGroupItem>
        <ToggleGroupItem value="usage" data-testid="admin-pat-view-usage">
          Usage
        </ToggleGroupItem>
      </ToggleGroup>
      {view === 'tokens' ? (
        <>
          <PatSettingsCard />
          <PatTokenList />
        </>
      ) : (
        <PatUsageView />
      )}
    </div>
  );
}
