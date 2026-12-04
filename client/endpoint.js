import * as SecureStore from 'expo-secure-store';
import { validEndpoint } from '../core/settings.js';
import { copy } from './platform.js';

const tokenKey = 'endpoint-token';

export async function endpointToken() {
  return (await SecureStore.getItemAsync(tokenKey)) ?? '';
}
/** Stored in the Keychain / Keystore, never in settings or history. @param {string} token */
export async function setEndpointToken(token) {
  if (token) await SecureStore.setItemAsync(tokenKey, token);
  else await SecureStore.deleteItemAsync(tokenKey);
}

/** POST one day's JSON. Re-sending a date sends a complete new snapshot, so the endpoint
 * should replace or upsert by date.
 * @param {string} url @param {string} body */
export async function postDay(url, body) {
  if (!validEndpoint(url, copy.localHttp)) throw new Error(copy.endpointRule);
  const token = await endpointToken();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body,
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`The endpoint answered ${response.status}.`);
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError')
      throw new Error('The endpoint did not answer within 30 seconds.');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
