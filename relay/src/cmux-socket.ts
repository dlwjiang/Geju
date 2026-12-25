export class CmuxSocketRateLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CmuxSocketRateLimitError';
  }
}
