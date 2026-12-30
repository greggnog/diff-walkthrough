const TIME_LIMIT = 10_000;

/**
 * Notices when the panel's page does not load, such as when VS Code cannot start its own service worker. VS Code
 * reports that without saying what to do. The page is discarded while hidden, and loads again each time it is shown.
 */
export class LoadCheck {
  readonly #onFailed: () => void;
  #timer: NodeJS.Timeout | undefined;
  #isVisible = false;
  #isReported = false;

  constructor(onFailed: () => void) {
    this.#onFailed = onFailed;
  }

  setVisible(isVisible: boolean): void {
    if (isVisible === this.#isVisible) return;
    this.#isVisible = isVisible;
    this.stop();
    if (!isVisible || this.#isReported) return;
    this.#timer = setTimeout(() => {
      this.#isReported = true;
      this.#onFailed();
    }, TIME_LIMIT);
  }

  /** The page has loaded, or the panel was closed. */
  stop(): void {
    clearTimeout(this.#timer);
  }
}
