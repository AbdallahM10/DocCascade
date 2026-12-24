export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface GenerateOptions {
  maxTokens: number;
  /** Stops the generation, for example when the user closes the page. */
  signal: AbortSignal;
}

/** One way to reach a language model. The rest of the app does not know which one is used. */
export interface LlmProvider {
  generateStream(messages: LlmMessage[], options: GenerateOptions): AsyncIterable<string>;
}

/** The model could not answer. The message is safe to show to the user. */
export class LlmError extends Error {}
