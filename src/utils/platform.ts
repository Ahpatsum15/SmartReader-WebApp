export type OSFamily = 'mac' | 'windows' | 'linux';

export function detectOS(): OSFamily {
  if (typeof navigator === 'undefined') return 'linux';
  const ua = `${navigator.platform || ''} ${navigator.userAgent || ''}`.toLowerCase();
  if (ua.includes('mac') || ua.includes('darwin')) return 'mac';
  if (ua.includes('win')) return 'windows';
  return 'linux';
}

export const IS_MAC = detectOS() === 'mac';
export const MOD_LABEL = IS_MAC ? '⌘' : 'Ctrl';

export function getBaseName(filePath: string | null | undefined): string {
  if (!filePath) return '';
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

export function isElectronEnv(): boolean {
  return typeof window !== 'undefined' && Boolean((window as any).smartReader);
}

export function getDefaultZoteroPlaceholder(): string {
  const os = detectOS();
  if (os === 'windows') return 'C:\\Users\\YourName\\Zotero';
  if (os === 'mac') return '~/Zotero';
  return '~/Zotero';
}

export function getDefaultVaultPlaceholder(): string {
  const os = detectOS();
  if (os === 'windows') return 'C:\\Users\\YourName\\Documents\\MyVault';
  if (os === 'mac') return '~/Documents/MyVault';
  return '~/Documents/MyVault';
}
