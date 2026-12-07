import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import type { SecretValueContext } from '../../../../models/secrets';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../../ui/dialog';
import { jwtSummary } from './secret-exposure-ui';

function Row({ label, value }: { label: string; value: string }) {
  return (
    <tr className="border-t border-border/60 align-top">
      <td className="py-1 pr-3 text-muted-foreground">{label}</td>
      <td className="py-1 break-all font-mono">{value}</td>
    </tr>
  );
}

/**
 * "Decode" on a JWT finding: a dialog with who issued the token to whom (iss → aud, sub), its
 * dates (issued, valid from, expires, already expired?) and the other claims — from the claims
 * the scan stored in the finding's context, never the token or its signature.
 */
export function JwtDecodeButton({
  context,
}: {
  context: SecretValueContext | null | undefined;
}) {
  const [open, setOpen] = useState(false);
  const jwt = context?.jwt;
  if (!jwt) return null;
  const s = jwtSummary(jwt, Date.now());
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid="secret-jwt-decode"
        className="ml-1 inline-flex items-center gap-0.5 rounded px-1 text-[11px] text-primary ring-1 ring-border hover:bg-accent"
      >
        <KeyRound className="size-3" />
        Decode
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-xl" data-testid="secret-jwt-dialog">
          <DialogHeader>
            <DialogTitle>Decoded token claims</DialogTitle>
            <DialogDescription>
              Header and claims as the scan decoded them. The token itself and
              its signature are never stored.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            <p data-testid="secret-jwt-parties">
              Issued by{' '}
              <span className="font-mono">{s.issuer ?? 'unknown issuer'}</span>{' '}
              to{' '}
              <span className="font-mono">{s.audience ?? 'any audience'}</span>
              {s.subject !== null && (
                <>
                  {' '}
                  for subject <span className="font-mono">{s.subject}</span>
                </>
              )}
              .
            </p>
            {context?.noAction === 'github-image-link' ? (
              <p className="text-emerald-700" data-testid="secret-jwt-expiry">
                A short-lived GitHub image-link token: it only opens one image
                and expires within minutes — no action needed.
              </p>
            ) : (
              s.expired !== null && (
                <p
                  className={
                    s.expired ? 'text-emerald-700' : 'font-medium text-red-700'
                  }
                  data-testid="secret-jwt-expiry"
                >
                  {s.expired
                    ? 'Already expired — it no longer works, unless it is refreshed.'
                    : 'Not expired yet — it still works until it expires.'}
                </p>
              )
            )}
            <table className="w-full text-xs">
              <tbody>
                {s.times.map((t) => (
                  <Row key={t.claim} label={t.label} value={t.date} />
                ))}
                {s.header.map(([k, v]) => (
                  <Row key={`h-${k}`} label={k} value={v} />
                ))}
                {s.rest.map(([k, v]) => (
                  <Row key={`c-${k}`} label={k} value={v} />
                ))}
              </tbody>
            </table>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
