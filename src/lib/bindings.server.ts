type AppEnv = { HF_ENV?: string; APP_SLUG?: string; GEMINI_API_KEY?: string; DB?: { prepare: (sql: string) => { first: <T>() => Promise<T | null> } } };
export function bindings(): AppEnv {
  return { HF_ENV: process.env.HF_ENV, APP_SLUG: process.env.APP_SLUG, GEMINI_API_KEY: process.env.GEMINI_API_KEY };
}
