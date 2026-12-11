import { useSearchParams } from 'react-router-dom';
import { EFFORT_SPLIT_PARAM, EFFORT_SPLIT_VALUE } from '../lib/effort-split';

/**
 * The "Split by effort" switch state of a by-model view, kept in the URL (`split=effort` by
 * default, 2026-12-11 effort-level-per-call) so it survives a refresh and can be shared. Off =
 * the param is absent. An overlay over any page (the Live modal) passes its own `param`.
 */
export function useEffortSplitParam(
  param: string = EFFORT_SPLIT_PARAM,
): [boolean, (on: boolean) => void] {
  const [searchParams, setSearchParams] = useSearchParams();
  const on = searchParams.get(param) === EFFORT_SPLIT_VALUE;
  function set(next: boolean) {
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        if (next) params.set(param, EFFORT_SPLIT_VALUE);
        else params.delete(param);
        return params;
      },
      { replace: true },
    );
  }
  return [on, set];
}
