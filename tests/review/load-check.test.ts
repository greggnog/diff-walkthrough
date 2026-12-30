import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { LoadCheck } from '../../src/extension/load-check.ts';

describe('a panel that does not load', () => {
  const onFailed = vi.fn();
  let check: LoadCheck;

  beforeEach(() => {
    vi.useFakeTimers();
    onFailed.mockReset();
    check = new LoadCheck(onFailed);
    check.setVisible(true);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test('is reported once after 10 seconds', () => {
    vi.advanceTimersByTime(9_999);
    expect(onFailed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    check.setVisible(false);
    check.setVisible(true);
    vi.advanceTimersByTime(60_000);
    expect(onFailed).toHaveBeenCalledTimes(1);
  });

  test('is not reported if it loads in time or is closed', () => {
    vi.advanceTimersByTime(9_000);
    check.stop();
    vi.advanceTimersByTime(60_000);
    expect(onFailed).not.toHaveBeenCalled();
  });

  test('is not reported while it is hidden, because hidden pages do not load', () => {
    check.setVisible(false);
    vi.advanceTimersByTime(60_000);
    expect(onFailed).not.toHaveBeenCalled();
  });

  test('is checked again when it is shown again', () => {
    check.stop();
    check.setVisible(false);
    check.setVisible(true);
    vi.advanceTimersByTime(10_000);
    expect(onFailed).toHaveBeenCalledTimes(1);
  });
});
