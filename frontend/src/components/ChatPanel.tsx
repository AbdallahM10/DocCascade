import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  fetchConversations,
  fetchMessages,
  workspaceChatPath,
  type Citation,
  type FinishedTurn,
  type Message,
} from '../lib/api';
import { useAsk } from '../lib/useAsk';
import { ChatThread, QuestionForm } from './ChatThread';
import SourceViewer from './SourceViewer';
import { Button, ErrorMessage, Loading } from './ui';

const messagesKey = (conversationId: string) => ['messages', conversationId] as const;

export default function ChatPanel({ workspaceId }: { workspaceId: string }) {
  const queryClient = useQueryClient();
  const [conversationId, setConversationId] = useState('');
  const [opened, setOpened] = useState<Citation | null>(null);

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

  function saveTurn({ conversationId: id, messages: added }: FinishedTurn) {
    if (id === null) return; // only on the public page
    queryClient.setQueryData<Message[]>(messagesKey(id), (old = []) => [...old, ...added]);
    setConversationId(id);
    void queryClient.invalidateQueries({ queryKey: conversationsKey });
  }
  const ask = useAsk(workspaceChatPath(workspaceId), saveTurn);
  const { busy, turn } = ask;

  function openConversation(id: string) {
    ask.clear();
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

      <ChatThread
        messages={conversationId ? (messages.data ?? []) : []}
        turn={turn}
        onOpen={setOpened}
      >
        {conversationId && messages.isPending && <Loading />}
        {conversationId && messages.isError && (
          <ErrorMessage error={messages.error} onRetry={() => void messages.refetch()} />
        )}
        {!conversationId && !turn && (
          <p className="text-sm text-slate-600">
            Answers come only from this workspace’s documents, with the page they were found on.
          </p>
        )}
      </ChatThread>

      <QuestionForm
        ask={ask}
        conversationId={conversationId || undefined}
        placeholder="What do I do if a patient is allergic to penicillin?"
      />
      {opened && <SourceViewer citation={opened} onClose={() => setOpened(null)} />}
    </section>
  );
}
