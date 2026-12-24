import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  askQuestion,
  fetchConversations,
  fetchMessages,
  type Citation,
  type Message,
  type SourcesEvent,
} from '../lib/api';
import { Answer, Question } from './ChatMessage';
import SourceViewer from './SourceViewer';
import { Button, ErrorMessage, Loading, TextField } from './ui';

/** The question being answered right now. Finished ones are in the query cache. */
interface Turn {
  question: string;
  found: SourcesEvent | null;
  text: string;
  error: Error | null;
}

const messagesKey = (conversationId: string) => ['messages', conversationId] as const;

function progressText({ found }: Turn): string {
  if (!found) return 'Searching your documents…';
  const files = [...new Set(found.sources.map((source) => source.fileName))];
  return files.length ? `Reading ${files.join(', ')}…` : 'Writing the answer…';
}

export default function ChatPanel({ workspaceId }: { workspaceId: string }) {
  const queryClient = useQueryClient();
  const [conversationId, setConversationId] = useState('');
  const [draft, setDraft] = useState('');
  const [turn, setTurn] = useState<Turn | null>(null);
  const [opened, setOpened] = useState<Citation | null>(null);
  const request = useRef<AbortController>(null);
  const end = useRef<HTMLDivElement>(null);

  const conversationsKey = ['conversations', workspaceId] as const;
  const conversations = useQuery({
    queryKey: conversationsKey,
    queryFn: () => fetchConversations(workspaceId),
  });
  const messages = useQuery({
    queryKey: messagesKey(conversationId),
    queryFn: () => fetchMessages(conversationId),
    enabled: conversationId !== '',
  });
  const shown = conversationId ? (messages.data ?? []) : [];
  const busy = turn !== null && turn.error === null;

  // Leaving the page stops the answer, so the model does not work for nobody.
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'nearest' });
  }, [turn, shown.length]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const question = draft.trim();
    if (!question || busy) return;
    const controller = new AbortController();
    request.current = controller;
    const update = (change: (turn: Turn) => Partial<Turn>) =>
      setTurn((current) => current && { ...current, ...change(current) });

    setDraft('');
    setTurn({ question, found: null, text: '', error: null });
    try {
      const result = await askQuestion(
        workspaceId,
        { question, conversationId: conversationId || undefined },
        {
          onSources: (found) => update(() => ({ found })),
          onToken: (token) => update(({ text }) => ({ text: text + token })),
        },
        controller.signal,
      );
      queryClient.setQueryData<Message[]>(messagesKey(result.conversationId), (old = []) => [
        ...old,
        ...result.messages,
      ]);
      setConversationId(result.conversationId);
      setTurn(null);
      void queryClient.invalidateQueries({ queryKey: conversationsKey });
    } catch (err) {
      if (controller.signal.aborted) {
        setTurn(null);
      } else {
        const error = err instanceof Error ? err : new Error('Something went wrong. Try again.');
        update(() => ({ error, text: '' }));
      }
      setDraft((current) => current || question); // lets the user send it again
    }
  }

  function openConversation(id: string) {
    setTurn(null);
    setConversationId(id);
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-medium">Ask your documents</h2>
        {conversations.data && conversations.data.length > 0 && (
          <div className="flex min-w-0 items-center gap-2">
            <select
              aria-label="Conversation"
              value={conversationId}
              disabled={busy}
              onChange={(event) => openConversation(event.target.value)}
              className="max-w-64 min-w-0 truncate rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">New conversation</option>
              {conversations.data.map(({ id, title }) => (
                <option key={id} value={id}>
                  {title}
                </option>
              ))}
            </select>
            {conversationId && (
              <Button variant="secondary" disabled={busy} onClick={() => openConversation('')}>
                New
              </Button>
            )}
          </div>
        )}
      </div>
      {conversations.isError && (
        <ErrorMessage error={conversations.error} onRetry={() => void conversations.refetch()} />
      )}

      <div className="max-h-[60dvh] space-y-4 overflow-y-auto">
        {conversationId && messages.isPending && <Loading />}
        {conversationId && messages.isError && (
          <ErrorMessage error={messages.error} onRetry={() => void messages.refetch()} />
        )}
        {!conversationId && !turn && (
          <p className="text-sm text-slate-600">
            Answers come only from this workspace’s documents, with the page they were found on.
          </p>
        )}
        {shown.map((message) =>
          message.role === 'user' ? (
            <Question key={message.id} text={message.content} />
          ) : (
            <Answer key={message.id} {...message} text={message.content} onOpen={setOpened} />
          ),
        )}
        {turn && (
          <>
            <Question text={turn.question} />
            {turn.error && <ErrorMessage error={turn.error} />}
            {!turn.error && turn.text === '' && (
              <p role="status" className="text-sm text-slate-500">
                {progressText(turn)}
              </p>
            )}
            {turn.text && (
              <Answer
                text={turn.text}
                citations={[]}
                writing
                route={turn.found?.route ?? null}
                searchMs={turn.found?.searchMs ?? null}
                onOpen={setOpened}
              />
            )}
          </>
        )}
        <div ref={end} />
      </div>

      <form onSubmit={(event) => void handleSubmit(event)} className="flex items-end gap-3">
        <div className="min-w-0 flex-1">
          <TextField
            label="Question"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            required
            maxLength={1000}
            autoComplete="off"
            dir="auto"
            placeholder="What do I do if a patient is allergic to penicillin?"
          />
        </div>
        {busy ? (
          <Button variant="secondary" onClick={() => request.current?.abort()}>
            Stop
          </Button>
        ) : (
          <Button type="submit">Ask</Button>
        )}
      </form>
      {opened && <SourceViewer citation={opened} onClose={() => setOpened(null)} />}
    </section>
  );
}
