/** The browser and system, as an admin sees them in the sessions list ("Chrome on Windows"). */
export function describeBrowser(userAgent: string): { browser: string; system: string } {
  const has = (text: string) => userAgent.includes(text);
  const browser = has('Edg/')
    ? 'Edge'
    : has('OPR/')
      ? 'Opera'
      : has('SamsungBrowser/')
        ? 'Samsung Internet'
        : has('Firefox/') || has('FxiOS/')
          ? 'Firefox'
          : has('Chrome/') || has('CriOS/')
            ? 'Chrome'
            : has('Safari/')
              ? 'Safari'
              : 'Browser';
  const system = has('Android')
    ? 'Android'
    : has('iPhone') || has('iPad')
      ? 'iOS'
      : has('Windows')
        ? 'Windows'
        : has('CrOS')
          ? 'ChromeOS'
          : has('Mac OS')
            ? 'macOS'
            : has('Linux')
              ? 'Linux'
              : 'Unknown';
  return { browser, system };
}
