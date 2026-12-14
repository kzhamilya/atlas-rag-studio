import { GoogleGenAI } from '@google/genai';

let cachedClient: GoogleGenAI | null = null;

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add it in Settings > Secrets (or .env for local runs).'
    );
  }

  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }

  return cachedClient;
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  maxAttempts = 6,
  baseDelayMs = 1000
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isDailyQuota =
        msg.includes('PerDay') || msg.includes('per day');
      const isTransient =
        !isDailyQuota &&
        (msg.includes('503') ||
          msg.includes('UNAVAILABLE') ||
          msg.includes('429') ||
          msg.includes('RESOURCE_EXHAUSTED'));

      if (!isTransient || attempt === maxAttempts) {
        throw err;
      }

      // Parse explicit retryDelay like `"retryDelay":"5s"` or `retry in 5.3s`
      let delay = baseDelayMs * Math.pow(2, attempt - 1);
      const retryMatch = /(?:retryDelay["']?\s*:\s*["']|retry in )(\d+(?:\.\d+)?)s/i.exec(msg);
      if (retryMatch) {
        delay = Math.max(delay, Math.ceil(Number.parseFloat(retryMatch[1]) * 1000) + 750);
      }
      delay = Math.min(delay, 65000);

      if (delay >= 2000) {
        console.warn(`[Gemini Retry] Transient 429/503 (attempt ${attempt}/${maxAttempts}), waiting ${(delay / 1000).toFixed(1)}s...`);
      }

      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}
