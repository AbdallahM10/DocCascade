import { useEffect, useRef, useState } from 'react';
import { askQuestion, type FinishedTurn, type SourcesEvent } from './api';

/** The question being answered right now. */
export interface Turn {
  question: string;
  found: SourcesEvent | null;
  text: string;
  error: Error | null;
}

/** Sends questions to `path` and follows the answer while it is being written. */
export function useAsk(path: string, onFinished: (result: FinishedTurn) => void) {
  const [draft, setDraft] = useState('');
  const [turn, setTurn] = useState<Turn | null>(null);
  const request = useRef<AbortController>(null);
  const busy = turn !== null && turn.error === null;

  // Leaving the page stops the answer, so the model does not work for nobody.
  useEffect(() => () => request.current?.abort(), []);

  async function submit(conversationId?: string) {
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
        path,
        { question, conversationId },
        {
          onSources: (found) => update(() => ({ found })),
          onToken: (token) => update(({ text }) => ({ text: text + token })),
        },
        controller.signal,
      );
      onFinished(result);
      setTurn(null);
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

  return {
    draft,
    setDraft,
    turn,
    busy,
    submit,
    stop: () => request.current?.abort(),
    clear: () => setTurn(null),
  };
}

export type Ask = ReturnType<typeof useAsk>;
