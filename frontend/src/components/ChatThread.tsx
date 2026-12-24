import { useEffect, useRef, type ReactNode } from 'react';
import type { Citation, Message } from '../lib/api';
import type { Ask, Turn } from '../lib/useAsk';
import { Answer, Question } from './ChatMessage';
import { Button, ErrorMessage, TextField } from './ui';

function progressText({ found }: Turn): string {
  if (!found) return 'Searching the documents…';
  const files = [...new Set(found.sources.map((source) => source.fileName))];
  return files.length ? `Reading ${files.join(', ')}…` : 'Writing the answer…';
}

interface ChatThreadProps {
  messages: Message[];
  /** The question being answered, shown under the finished ones. */
  turn: Turn | null;
  onOpen?: (citation: Citation) => void;
  /** Shown above the messages: hints, loading and errors. */
  children?: ReactNode;
}

/** The questions and answers of one conversation. */
export function ChatThread({ messages, turn, onOpen = () => {}, children }: ChatThreadProps) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'nearest' });
  }, [turn, messages.length]);

  return (
    <div className="max-h-[60dvh] space-y-4 overflow-y-auto">
      {children}
      {messages.map((message) =>
        message.role === 'user' ? (
          <Question key={message.id} text={message.content} />
        ) : (
          <Answer key={message.id} {...message} text={message.content} onOpen={onOpen} />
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
              onOpen={onOpen}
            />
          )}
        </>
      )}
      <div ref={end} />
    </div>
  );
}

interface QuestionFormProps {
  ask: Ask;
  conversationId?: string;
  placeholder: string;
}

export function QuestionForm({ ask, conversationId, placeholder }: QuestionFormProps) {
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void ask.submit(conversationId);
      }}
      className="flex items-end gap-3"
    >
      <div className="min-w-0 flex-1">
        <TextField
          label="Question"
          value={ask.draft}
          onChange={(event) => ask.setDraft(event.target.value)}
          required
          maxLength={1000}
          autoComplete="off"
          dir="auto"
          placeholder={placeholder}
        />
      </div>
      {ask.busy ? (
        <Button variant="secondary" onClick={ask.stop}>
          Stop
        </Button>
      ) : (
        <Button type="submit">Ask</Button>
      )}
    </form>
  );
}
