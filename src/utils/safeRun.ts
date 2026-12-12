export function safeRun<T>(
  fn: () => T,
  onError?: (error: unknown) => void
): T | undefined {
  try {
    return fn();
  } catch (error) {
    if (onError) {
      try {
        onError(error);
      } catch {
        // Never allow error handler itself to throw
      }
    }
    return undefined;
  }
}

export function safeRunWithFallback<T>(
  fn: () => T,
  fallback: T,
  onError?: (error: unknown) => void
): T {
  try {
    return fn();
  } catch (error) {
    if (onError) {
      try {
        onError(error);
      } catch {
        // Ignore secondary error in callback
      }
    }
    return fallback;
  }
}

export async function safeRunAsync<T>(
  fn: () => Promise<T>,
  onError?: (error: unknown) => void
): Promise<T | undefined> {
  try {
    return await fn();
  } catch (error) {
    if (onError) {
      try {
        onError(error);
      } catch {
        // Ignore secondary error in callback
      }
    }
    return undefined;
  }
}
