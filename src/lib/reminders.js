import { useSyncExternalStore } from 'react';
import { collection, deleteDoc, doc, onSnapshot, setDoc } from 'firebase/firestore';
import { db } from './firebase';

const COLLECTION = 'reminders';

export const STATUS = {
  pending: { label: 'Pendiente', color: '#ff8a7a' },
  en_proceso: { label: 'En proceso', color: '#f2c94c' },
  listo: { label: 'Listo', color: '#5fd39a' },
};

export const STATUS_ORDER = ['pending', 'en_proceso', 'listo'];

let remindersSnapshot = { items: [], loading: true, fromCache: true, error: null };
let remindersStarted = false;
const remindersListeners = new Set();

function emitReminders(next) {
  remindersSnapshot = next;
  remindersListeners.forEach((listener) => listener());
}

function subscribeReminders(listener) {
  if (!remindersStarted) {
    remindersStarted = true;
    onSnapshot(
      collection(db, COLLECTION),
      { includeMetadataChanges: true },
      (snap) => {
        const items = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
        emitReminders({ items, loading: false, fromCache: snap.metadata.fromCache, error: null });
      },
      (err) => emitReminders({ ...remindersSnapshot, loading: false, error: err.code || 'error' })
    );
  }
  remindersListeners.add(listener);
  return () => remindersListeners.delete(listener);
}

const getRemindersSnapshot = () => remindersSnapshot;

export function useReminders() {
  return useSyncExternalStore(subscribeReminders, getRemindersSnapshot);
}

export function useOpenRemindersCount() {
  const { items } = useReminders();
  return items.filter((r) => r.status === 'pending' || r.status === 'en_proceso').length;
}

export const MAX_REMINDER_IMAGES = 4;
const MAX_IMAGE_DIM = 1080;
const FALLBACK_IMAGE_DIM = 840;
const MAX_DATA_URL_LEN = 210000;
const HEIC_EXT = /\.(heic|heif)$/i;

export const isImageFile = (file) => Boolean(file && ((file.type && file.type.startsWith('image/')) || /image\/hei[cf]/i.test(file.type || '') || HEIC_EXT.test(file.name || '')));

async function toReadableBlob(file) {
  if (!(/image\/hei[cf]/i.test(file.type || '') || HEIC_EXT.test(file.name || ''))) return file;
  const { default: heic2any } = await import('heic2any');
  const out = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.88 });
  return Array.isArray(out) ? out[0] : out;
}

function loadImgElement(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('unreadable'));
    };
    img.src = url;
  });
}

async function decodeBitmap(blob) {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(blob, { imageOrientation: 'from-image' });
    } catch {
      return loadImgElement(blob);
    }
  }
  return loadImgElement(blob);
}

function renderScaled(img, maxDim, quality) {
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (!srcW || !srcH) throw new Error('unreadable');
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const w = Math.max(1, Math.round(srcW * scale));
  const h = Math.max(1, Math.round(srcH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  const webp = canvas.toDataURL('image/webp', quality);
  if (webp.startsWith('data:image/webp')) return webp;
  return canvas.toDataURL('image/jpeg', quality);
}

export async function compressReminderImage(file) {
  const blob = await toReadableBlob(file);
  const img = await decodeBitmap(blob);
  try {
    let dataUrl = renderScaled(img, MAX_IMAGE_DIM, 0.78);
    if (dataUrl.length > MAX_DATA_URL_LEN) dataUrl = renderScaled(img, FALLBACK_IMAGE_DIM, 0.64);
    return dataUrl;
  } finally {
    if (typeof img.close === 'function') img.close();
  }
}

export function createReminder(text, companySlug, agentName, alarm = null, images = []) {
  const id = `rem_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const cleanImages = Array.isArray(images) ? images.filter(Boolean).slice(0, MAX_REMINDER_IMAGES) : [];
  return setDoc(doc(db, COLLECTION, id), {
    text,
    alarm,
    images: cleanImages,
    company_slug: companySlug || null,
    created_by: agentName || 'Agente',
    created_at: new Date().toISOString(),
    order: -Date.now(),
    status: 'pending',
    updated_by: null,
    updated_at: null,
  });
}

export function updateReminder(id, fields, agentName) {
  return setDoc(doc(db, COLLECTION, id), { ...fields, updated_by: agentName || 'Agente', updated_at: new Date().toISOString() }, { merge: true });
}

export function reminderOrder(reminder) {
  if (typeof reminder.order === 'number') return reminder.order;
  const created = Date.parse(reminder.created_at || '');
  return Number.isNaN(created) ? 0 : -created;
}

export function moveReminder(id, status, order, statusChanged, agentName) {
  const fields = statusChanged ? { status, order, updated_by: agentName || 'Agente', updated_at: new Date().toISOString() } : { order };
  return setDoc(doc(db, COLLECTION, id), fields, { merge: true });
}

export function removeReminder(id) {
  return deleteDoc(doc(db, COLLECTION, id));
}

export function formatDateTime(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('es-VE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
