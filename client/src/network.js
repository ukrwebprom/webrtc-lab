import { clientEndpoints } from '../config/endpoints.js';

const endpoints = clientEndpoints(import.meta.env);
export const socketUrl = endpoints.socket;

export function apiFetch(path, options = {}) {
  return fetch(`${endpoints.api}${path}`, { ...options, credentials: 'include' });
}
