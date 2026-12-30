/** A failure that the developer can act on. The message says what failed. */
export class WalkthroughError extends Error {
  readonly whatToDo: string;

  constructor(message: string, whatToDo: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'WalkthroughError';
    this.whatToDo = whatToDo;
  }
}
