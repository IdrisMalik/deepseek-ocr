/** Browser-local storage for the user-supplied API key. */
import { clientConfig } from '../utils/config.js';

export function loadKey(): string {
  try {
    return localStorage.getItem(clientConfig.keyStorageName) ?? '';
  } catch {
    return '';
  }
}

export function saveKey(key: string): boolean {
  try {
    localStorage.setItem(clientConfig.keyStorageName, key);
    return true;
  } catch {
    return false;
  }
}

export function clearKey(): boolean {
  try {
    localStorage.removeItem(clientConfig.keyStorageName);
    return true;
  } catch {
    return false;
  }
}
