export function getChromeRuntime(): typeof chrome.runtime | undefined {
  const globalWithChrome = globalThis as { readonly chrome?: typeof chrome };
  return globalWithChrome.chrome?.runtime;
}
