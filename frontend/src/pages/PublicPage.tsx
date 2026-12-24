import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router';
import { ChatThread, QuestionForm } from '../components/ChatThread';
import { ErrorMessage, Loading } from '../components/ui';
import { fetchPublicPage, publicChatPath, type Message } from '../lib/api';
import { useAsk } from '../lib/useAsk';

/** The conversation lives only in this browser tab: the server saves none of it for the visitor. */
function PublicChat({ token }: { token: string }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const ask = useAsk(publicChatPath(token), (result) =>
    setMessages((old) => [...old, ...result.messages]),
  );
  return (
    <section className="mt-6 space-y-4">
      <ChatThread messages={messages} turn={ask.turn} />
      <QuestionForm ask={ask} placeholder="Type your question" />
    </section>
  );
}

/** What anybody with the public link sees. It works without an account. */
export default function PublicPage() {
  const { token = '' } = useParams();
  const page = useQuery({ queryKey: ['public', token], queryFn: () => fetchPublicPage(token) });
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      {page.isPending && <Loading />}
      {page.isError && <ErrorMessage error={page.error} onRetry={() => void page.refetch()} />}
      {page.data && (
        <>
          <h1 className="text-2xl font-semibold tracking-tight break-words">
            Ask {page.data.name}
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            An AI answers from the documents of {page.data.name} and names the page it used. It can
            make mistakes, so check important answers with them.
          </p>
          <PublicChat key={token} token={token} />
          <p className="mt-6 text-xs text-slate-500">
            Do not type personal information. Questions are recorded and sent to an AI service. Each
            question is answered on its own, without the earlier ones. Made with DocCascade.
          </p>
        </>
      )}
    </main>
  );
}
