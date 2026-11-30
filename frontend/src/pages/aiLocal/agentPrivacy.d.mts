export function prepareAgentQuestion(raw: string, scope?: 'target' | 'mapping'): {
  display: string;
  prompt: string;
  notice: string;
  mixed: boolean;
};
export function maskAgentText(text: string): string;
export function sanitizeAgentHistory(text: string): string;
