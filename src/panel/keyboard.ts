import { useEffect } from 'preact/hooks';

/** Alt+Right and Alt+Left move between steps while the panel has focus. */
export function useStepKeys(move: (offset: 1 | -1) => void): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      // Alt+Arrow moves the cursor by word on macOS, so leave it alone while typing.
      if (event.target instanceof HTMLTextAreaElement) return;
      event.preventDefault();
      move(event.key === 'ArrowRight' ? 1 : -1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [move]);
}
