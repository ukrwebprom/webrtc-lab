import { apiFetch } from './network.js';

let registration;
export function registerServiceWorker() {
  if (!window.isSecureContext || !('serviceWorker' in navigator)) return Promise.resolve(null);
  if (!registration) registration = navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' })
    .catch((error) => { registration = null; throw error; });
  return registration;
}

export async function pushRequest(path, options) {
  const response = await apiFetch(`/api/push${path}`, options);
  const body = response.status === 204 ? null : await response.json();
  if (!response.ok) throw new Error(body?.error || 'Could not complete the notification request.');
  return body;
}

export function supportsNotifications() {
  return window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

async function deviceSubscription() {
  const worker = await registerServiceWorker();
  return worker?.pushManager.getSubscription();
}

function subscriptionRequest(path, method, subscription) {
  return pushRequest(path, { method, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint: subscription.endpoint }) });
}

export async function notificationsEnabled() {
  if (!supportsNotifications() || Notification.permission !== 'granted') return false;
  const subscription = await deviceSubscription();
  return subscription ? (await subscriptionRequest('/subscriptions/status', 'POST', subscription)).active : false;
}

export async function disableNotifications() {
  const subscription = await deviceSubscription();
  if (!subscription) return;
  await subscriptionRequest('/subscriptions', 'DELETE', subscription);
  await subscription.unsubscribe().catch(() => {});
}

export async function enableNotifications(config, userId) {
  if (!supportsNotifications() || !config?.enabled) throw new Error('Notifications are currently unavailable.');
  // Invoke synchronously from the menu click, BEFORE any network/worker await.
  const permission = Notification.permission === 'default' ? Notification.requestPermission() : Promise.resolve(Notification.permission);
  if (await permission !== 'granted') throw new Error('Notifications are blocked. You can change this in your browser’s site settings.');
  await registerServiceWorker();
  const worker = await navigator.serviceWorker.ready;
  const publicKey = Uint8Array.from(atob(config.publicKey.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0));
  let subscription = await worker.pushManager.getSubscription();
  const oldKey = subscription?.options.applicationServerKey;
  if (subscription && (!oldKey || publicKey.some((value, index) => value !== new Uint8Array(oldKey)[index]) || oldKey.byteLength !== publicKey.length)) {
    if (!await subscription.unsubscribe()) throw new Error('Could not update your notification subscription. Please try again.');
    subscription = null;
  }
  subscription ||= await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
  try {
    await pushRequest('/subscriptions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...subscription.toJSON(), userId }) });
  } catch (error) {
    await subscription.unsubscribe().catch(() => {});
    throw error;
  }
}

// Called only after successful logout/switch. SQLite has already revoked this
// session's subscription through ON DELETE CASCADE, even if the browser fails.
export async function clearDeviceNotifications() {
  if (!('serviceWorker' in navigator)) return;
  try {
    const worker = await navigator.serviceWorker.getRegistration('/');
    if (!worker) return;
    await Promise.allSettled([
      worker.getNotifications().then(items => items.forEach(item => item.close())),
      worker.pushManager.getSubscription().then(subscription => subscription?.unsubscribe()),
    ]);
  } catch { /* Revoked server-side; no further delivery is authorized. */ }
}
