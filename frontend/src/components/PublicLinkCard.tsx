import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { turnOffPublicPage, turnOnPublicPage } from '../lib/api';
import { workspaceKey } from '../lib/useWorkspace';
import { Button, ErrorMessage, TextField } from './ui';

/** Lets an admin turn the public page on or off and copy its link. */
export default function PublicLinkCard({
  workspaceId,
  token,
}: {
  workspaceId: string;
  token: string | null;
}) {
  const queryClient = useQueryClient();
  const [copied, setCopied] = useState(false);
  const change = useMutation({
    mutationFn: async (on: boolean) => {
      await (on ? turnOnPublicPage(workspaceId) : turnOffPublicPage(workspaceId));
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: workspaceKey(workspaceId) }),
  });
  const link = `${window.location.origin}/public/${token}`;

  function turnOff() {
    if (window.confirm('Turn off the public page? This link will stop working for good.')) {
      setCopied(false);
      change.mutate(false);
    }
  }

  return (
    <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
      <h2 className="font-medium">Public page</h2>
      <p className="text-sm text-slate-600">
        Anyone with the link can ask questions without an account, as a visitor. They cannot open
        the files, but{' '}
        <strong>answers can contain anything from the documents in this workspace</strong>.
      </p>
      {change.isError && <ErrorMessage error={change.error} />}
      {token === null ? (
        <Button disabled={change.isPending} onClick={() => change.mutate(true)}>
          Turn on
        </Button>
      ) : (
        <>
          <TextField
            label="Public link"
            value={link}
            readOnly
            onFocus={(event) => event.currentTarget.select()}
          />
          <div className="flex flex-wrap gap-2">
            {/* Browsers offer the clipboard only over HTTPS and on localhost. */}
            {'clipboard' in navigator && (
              <Button
                onClick={() => void navigator.clipboard.writeText(link).then(() => setCopied(true))}
              >
                {copied ? 'Copied' : 'Copy link'}
              </Button>
            )}
            <a
              href={link}
              target="_blank"
              rel="noreferrer"
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
            >
              Open page
            </a>
            <Button variant="danger" disabled={change.isPending} onClick={turnOff}>
              Turn off
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
