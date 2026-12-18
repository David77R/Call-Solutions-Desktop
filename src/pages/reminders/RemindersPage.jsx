import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DndContext, DragOverlay, KeyboardSensor, PointerSensor, closestCorners, useDroppable, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import CompanyTabs, { shortCompanyName } from '../../components/CompanyTabs';
import { useCatalog } from '../../lib/useCatalog';
import { useAuth } from '../../lib/AuthContext';
import {
  MAX_REMINDER_IMAGES,
  STATUS,
  STATUS_ORDER,
  compressReminderImage,
  createReminder,
  formatDateTime,
  isImageFile,
  moveReminder,
  reminderOrder,
  removeReminder,
  updateReminder,
  useReminders,
} from '../../lib/reminders';
import { REPEAT, askNotificationPermission, buildAlarm, describeAlarm, localDayKey } from '../../lib/reminderAlarm';
import { ClockIcon, CloseIcon, ImageIcon } from '../../components/Icons';
import SyncNotice from '../../components/SyncNotice';
import './RemindersPage.css';

function defaultTime() {
  const d = new Date(Date.now() + 60 * 60000);
  d.setMinutes(0);
  return `${String(d.getHours()).padStart(2, '0')}:00`;
}

async function processImageFiles(fileList, existingCount) {
  const files = Array.from(fileList || []).filter(isImageFile);
  if (!files.length) return { added: [], error: 'Elige una imagen (JPG, PNG, WebP o HEIC).' };
  const slots = MAX_REMINDER_IMAGES - existingCount;
  if (slots <= 0) return { added: [], error: `Máximo ${MAX_REMINDER_IMAGES} imágenes por recordatorio.` };
  const slice = files.slice(0, slots);
  const added = [];
  let failed = 0;
  for (const file of slice) {
    try {
      added.push(await compressReminderImage(file));
    } catch {
      failed += 1;
    }
  }
  const truncated = files.length > slots ? `Se agregaron hasta el límite de ${MAX_REMINDER_IMAGES} imágenes.` : '';
  const error = failed ? 'Una imagen no se pudo procesar. Prueba con otra foto.' : truncated;
  return { added, error };
}

function ImageLightbox({ state, onClose, onStep }) {
  useEffect(() => {
    if (!state) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        onClose();
      } else if (e.key === 'ArrowLeft' && state.images.length > 1) {
        onStep(-1);
      } else if (e.key === 'ArrowRight' && state.images.length > 1) {
        onStep(1);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [state, onClose, onStep]);

  if (!state) return null;
  const { images, index } = state;
  const src = images[index];
  if (!src) return null;

  return createPortal(
    <div className="rem-lightbox" role="dialog" aria-modal="true" aria-label="Imagen del recordatorio" onClick={onClose}>
      <button type="button" className="rem-lightbox__close" onClick={onClose} aria-label="Cerrar imagen">
        <CloseIcon size={22} />
      </button>
      {images.length > 1 && (
        <button
          type="button"
          className="rem-lightbox__nav rem-lightbox__nav--prev"
          onClick={(e) => {
            e.stopPropagation();
            onStep(-1);
          }}
          aria-label="Imagen anterior"
        >
          ‹
        </button>
      )}
      <img src={src} alt={`Imagen ${index + 1} de ${images.length}`} className="rem-lightbox__img" onClick={(e) => e.stopPropagation()} />
      {images.length > 1 && (
        <>
          <button
            type="button"
            className="rem-lightbox__nav rem-lightbox__nav--next"
            onClick={(e) => {
              e.stopPropagation();
              onStep(1);
            }}
            aria-label="Imagen siguiente"
          >
            ›
          </button>
          <span className="rem-lightbox__count">
            {index + 1} / {images.length}
          </span>
        </>
      )}
    </div>,
    document.body
  );
}

function AlarmFields({ value, onChange, idPrefix }) {
  return (
    <div className="alarm-fields">
      <label htmlFor={`${idPrefix}-time`} className="alarm-fields__item">
        <span>Hora</span>
        <input id={`${idPrefix}-time`} type="time" className="composer__select" value={value.time} onChange={(e) => onChange({ ...value, time: e.target.value })} />
      </label>
      <label htmlFor={`${idPrefix}-repeat`} className="alarm-fields__item">
        <span>Repetir</span>
        <select id={`${idPrefix}-repeat`} className="composer__select" value={value.repeat} onChange={(e) => onChange({ ...value, repeat: e.target.value })}>
          {Object.entries(REPEAT).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {value.repeat === 'once' && (
        <label htmlFor={`${idPrefix}-date`} className="alarm-fields__item">
          <span>Día</span>
          <input id={`${idPrefix}-date`} type="date" className="composer__select" min={localDayKey()} value={value.date} onChange={(e) => onChange({ ...value, date: e.target.value })} />
        </label>
      )}
    </div>
  );
}

function alarmDraft(alarm) {
  return { time: alarm?.time || defaultTime(), repeat: alarm?.repeat || 'once', date: alarm?.date || localDayKey() };
}

function ReminderCard({ reminder, company, agentName, expanded, onToggle, onPreview, overlay }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(reminder.text || '');
  const [confirming, setConfirming] = useState(false);
  const [alarmOpen, setAlarmOpen] = useState(false);
  const [alarm, setAlarm] = useState(() => alarmDraft(reminder.alarm));
  const [imgBusy, setImgBusy] = useState(false);
  const [imgError, setImgError] = useState('');
  const fileRef = useRef(null);
  const fieldId = useId();
  const currentIndex = STATUS_ORDER.indexOf(reminder.status);
  const images = reminder.images || [];

  const saveText = async () => {
    const text = draft.trim();
    if (text !== (reminder.text || '') && (text || images.length)) {
      await updateReminder(reminder.id, { text }, agentName);
    } else {
      setDraft(reminder.text || '');
    }
    setEditing(false);
  };

  const saveAlarm = (next) => {
    updateReminder(reminder.id, { alarm: next }, agentName);
    if (next) askNotificationPermission();
    setAlarmOpen(false);
  };

  const move = (dir) => {
    const next = STATUS_ORDER[currentIndex + dir];
    if (next) updateReminder(reminder.id, { status: next }, agentName);
  };

  const addCardImages = async (e) => {
    const list = e.target.files;
    if (!list?.length) return;
    setImgBusy(true);
    setImgError('');
    try {
      const { added, error } = await processImageFiles(list, images.length);
      if (error) setImgError(error);
      if (added.length) {
        await updateReminder(reminder.id, { images: [...images, ...added].slice(0, MAX_REMINDER_IMAGES) }, agentName);
      }
    } finally {
      e.target.value = '';
      setImgBusy(false);
    }
  };

  const removeCardImage = async (idx) => {
    const nextImages = images.filter((_, i) => i !== idx);
    if (!nextImages.length && !(reminder.text || '').trim()) {
      setImgError('Agrega texto antes de quitar la única imagen, o borra el recordatorio.');
      return;
    }
    setImgError('');
    await updateReminder(reminder.id, { images: nextImages }, agentName);
  };

  return (
    <div className={`rem-card${expanded ? ' is-open' : ''}${overlay ? ' is-overlay' : ''}`} style={{ '--co': company?.color_primary || 'var(--moon)' }}>
      <button type="button" className="rem-card__summary" onClick={onToggle} onKeyDown={(e) => e.stopPropagation()} aria-expanded={expanded}>
        <span className="rem-card__top">
          <span className="rem-card__company">{company ? shortCompanyName(company.name) : 'General'}</span>
          <span className="rem-card__time">{formatDateTime(reminder.created_at)}</span>
        </span>
        {reminder.text ? <span className="rem-card__preview">{reminder.text}</span> : <span className="rem-card__preview rem-card__preview--muted">Imagen adjunta</span>}
        {images.length > 0 && (
          <span className="rem-card__thumbs" aria-hidden="true">
            {images.slice(0, 3).map((src, i) => (
              <img key={i} src={src} alt="" className="rem-card__thumb" />
            ))}
            {images.length > 3 && <span className="rem-card__thumb-more">+{images.length - 3}</span>}
          </span>
        )}
        <span className="rem-card__badges">
          {reminder.alarm?.time && (
            <span className="rem-card__pill">
              <ClockIcon size={13} />
              {describeAlarm(reminder.alarm)}
            </span>
          )}
          {images.length > 0 && (
            <span className="rem-card__pill rem-card__pill--img">
              <ImageIcon size={13} />
              {images.length} {images.length === 1 ? 'imagen' : 'imágenes'}
            </span>
          )}
          <span className="rem-card__chev" aria-hidden="true" />
        </span>
      </button>

      <div className="rem-card__fold" aria-hidden={!expanded}>
        <div className="rem-card__inner" inert={!expanded} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          {editing ? (
            <textarea
              className="rem-card__edit"
              value={draft}
              autoFocus
              placeholder="Escribe el texto del recordatorio…"
              onChange={(e) => setDraft(e.target.value)}
              onBlur={saveText}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  saveText();
                }
                if (e.key === 'Escape') {
                  setDraft(reminder.text || '');
                  setEditing(false);
                }
              }}
            />
          ) : reminder.text ? (
            <p className="rem-card__text" onDoubleClick={() => setEditing(true)}>
              {reminder.text}
            </p>
          ) : null}

          {images.length > 0 && (
            <div className="rem-card__gallery">
              {images.map((src, idx) => (
                <div key={idx} className="rem-card__photo">
                  <button type="button" className="rem-card__photo-btn" onClick={() => onPreview?.(images, idx)} aria-label={`Ver imagen ${idx + 1} en grande`}>
                    <img src={src} alt={`Adjunto ${idx + 1}`} />
                  </button>
                  <button type="button" className="rem-card__photo-del" onClick={() => removeCardImage(idx)} aria-label={`Quitar imagen ${idx + 1}`} title="Quitar imagen">
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}

          {imgError && <p className="rem-card__img-error">{imgError}</p>}

          {reminder.alarm?.time && !alarmOpen && (
            <button type="button" className="rem-card__alarm" onClick={() => setAlarmOpen(true)} title="Cambiar el aviso">
              <ClockIcon size={15} />
              {describeAlarm(reminder.alarm)}
            </button>
          )}

          {alarmOpen && (
            <div className="rem-card__alarm-edit">
              <AlarmFields value={alarm} onChange={setAlarm} idPrefix={fieldId} />
              <div className="rem-card__alarm-actions">
                <button type="button" className="sf-chip rem-card__next" disabled={!alarm.time} onClick={() => saveAlarm(buildAlarm(alarm))}>
                  Guardar aviso
                </button>
                {reminder.alarm?.time && (
                  <button type="button" className="sf-chip" onClick={() => saveAlarm(null)}>
                    Quitar aviso
                  </button>
                )}
                <button type="button" className="sf-chip" onClick={() => setAlarmOpen(false)}>
                  Cancelar
                </button>
              </div>
            </div>
          )}

          <p className="rem-card__meta">
            Creado por {reminder.created_by}
            {reminder.updated_by && reminder.updated_at ? `. ${STATUS[reminder.status]?.label} por ${reminder.updated_by}, ${formatDateTime(reminder.updated_at)}` : ''}
          </p>

          <div className="rem-card__actions">
            {confirming ? (
              <>
                <button type="button" className="sf-chip sf-chip--danger" onClick={() => removeReminder(reminder.id)}>
                  Sí, borrar
                </button>
                <button type="button" className="sf-chip" onClick={() => setConfirming(false)}>
                  No
                </button>
              </>
            ) : (
              <>
                {currentIndex > 0 && (
                  <button type="button" className="sf-chip" onClick={() => move(-1)} aria-label={`Mover a ${STATUS[STATUS_ORDER[currentIndex - 1]].label}`}>
                    ←
                  </button>
                )}
                {currentIndex < STATUS_ORDER.length - 1 && (
                  <button type="button" className="sf-chip rem-card__next" onClick={() => move(1)}>
                    {STATUS[STATUS_ORDER[currentIndex + 1]].label} →
                  </button>
                )}
                <button
                  type="button"
                  className="sf-chip"
                  onClick={() => {
                    setDraft(reminder.text || '');
                    setEditing(true);
                  }}
                >
                  {reminder.text ? 'Editar' : 'Agregar texto'}
                </button>
                {images.length < MAX_REMINDER_IMAGES && (
                  <>
                    <button type="button" className="sf-chip" disabled={imgBusy} onClick={() => fileRef.current?.click()}>
                      {imgBusy ? 'Subiendo…' : 'Subir imagen'}
                    </button>
                    <input ref={fileRef} type="file" accept="image/*,.heic,.heif" multiple hidden onChange={addCardImages} />
                  </>
                )}
                {!reminder.alarm?.time && !alarmOpen && (
                  <button
                    type="button"
                    className="sf-chip"
                    onClick={() => {
                      setAlarm(alarmDraft(null));
                      setAlarmOpen(true);
                    }}
                  >
                    Programar aviso
                  </button>
                )}
                <button type="button" className="sf-chip" onClick={() => setConfirming(true)}>
                  Borrar
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function SortableCard({ reminder, index, ...props }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: reminder.id });
  return (
    <li
      ref={setNodeRef}
      className={isDragging ? 'rem-slot is-dragging' : 'rem-slot'}
      style={{ transform: CSS.Transform.toString(transform), transition, '--i': Math.min(index, 12) }}
      {...attributes}
      {...listeners}
    >
      <ReminderCard reminder={reminder} {...props} />
    </li>
  );
}

function Column({ status, reminders, children }) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  return (
    <section ref={setNodeRef} className={isOver ? 'column is-over' : 'column'} style={{ '--st': STATUS[status].color }}>
      <header className="column__bar">
        <span className="column__dot" aria-hidden="true" />
        <h2>{STATUS[status].label}</h2>
        <span key={reminders.length} className="column__count">
          {reminders.length}
        </span>
      </header>
      <SortableContext items={reminders.map((r) => r.id)} strategy={verticalListSortingStrategy}>
        <ul className="column__list">
          {children}
          {!reminders.length && <li className="column__empty">Suelta aquí una tarjeta.</li>}
        </ul>
      </SortableContext>
    </section>
  );
}

const ORDER_GAP = 1000;

function groupByStatus(list, overrides) {
  const columns = Object.fromEntries(STATUS_ORDER.map((st) => [st, []]));
  for (const r of list) {
    const o = overrides[r.id];
    const item = o ? { ...r, status: o.status, order: o.order } : r;
    (columns[item.status] || columns.pending).push(item);
  }
  for (const st of STATUS_ORDER) columns[st].sort((a, b) => reminderOrder(a) - reminderOrder(b));
  return columns;
}

function orderBetween(prev, next) {
  if (prev && next) return (reminderOrder(prev) + reminderOrder(next)) / 2;
  if (next) return reminderOrder(next) - ORDER_GAP;
  if (prev) return reminderOrder(prev) + ORDER_GAP;
  return -Date.now();
}

export default function RemindersPage() {
  const { companies } = useCatalog();
  const { user } = useAuth();
  const { items, fromCache, error: syncError } = useReminders();
  const [filter, setFilter] = useState(null);
  const [text, setText] = useState('');
  const [images, setImages] = useState([]);
  const [imgBusy, setImgBusy] = useState(false);
  const [imgError, setImgError] = useState('');
  const [fileDrop, setFileDrop] = useState(false);
  const [lightbox, setLightbox] = useState(null);
  const [newCompany, setNewCompany] = useState('');
  const [overrides, setOverrides] = useState({});
  const [dragCols, setDragCols] = useState(null);
  const [activeId, setActiveId] = useState(null);
  const [expanded, setExpanded] = useState(() => new Set());
  const [withAlarm, setWithAlarm] = useState(false);
  const [alarm, setAlarm] = useState(() => alarmDraft(null));
  const composerFileRef = useRef(null);
  const id = useId();
  const agentName = user?.displayName || 'Agente';

  const visible = filter ? items.filter((r) => r.company_slug === filter) : items;
  const companyOf = (slug) => companies.find((c) => c.slug === slug);

  const attachFiles = async (fileList) => {
    if (!fileList?.length) return;
    setImgBusy(true);
    setImgError('');
    try {
      const { added, error } = await processImageFiles(fileList, images.length);
      if (error) setImgError(error);
      if (added.length) setImages((prev) => [...prev, ...added].slice(0, MAX_REMINDER_IMAGES));
    } finally {
      setImgBusy(false);
    }
  };

  const onComposerFiles = async (e) => {
    const list = e.target.files;
    await attachFiles(list);
    e.target.value = '';
  };

  const onComposerPaste = (e) => {
    const pastedFiles = Array.from(e.clipboardData?.items || [])
      .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
      .map((it) => it.getAsFile())
      .filter(Boolean);
    if (!pastedFiles.length) return;
    e.preventDefault();
    attachFiles(pastedFiles);
  };

  const add = async (e) => {
    e.preventDefault();
    const t = text.trim();
    if ((!t && !images.length) || imgBusy) return;
    const nextAlarm = withAlarm ? buildAlarm(alarm) : null;
    const nextImages = images;
    setText('');
    setImages([]);
    setImgError('');
    setWithAlarm(false);
    setAlarm(alarmDraft(null));
    if (nextAlarm) askNotificationPermission();
    await createReminder(t, newCompany || filter, agentName, nextAlarm, nextImages);
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const grouped = useMemo(() => groupByStatus(visible, overrides), [visible, overrides]);
  const byId = useMemo(() => Object.fromEntries(visible.map((r) => [r.id, r])), [visible]);
  const columns = dragCols
    ? Object.fromEntries(STATUS_ORDER.map((st) => [st, dragCols[st].map((rid) => byId[rid]).filter(Boolean)]))
    : grouped;

  const containerOf = (cols, itemId) => (cols[itemId] ? itemId : STATUS_ORDER.find((st) => cols[st].includes(itemId)));

  const onDragStart = ({ active }) => {
    setActiveId(active.id);
    setDragCols(Object.fromEntries(STATUS_ORDER.map((st) => [st, grouped[st].map((r) => r.id)])));
  };

  const onDragOver = ({ active, over }) => {
    if (!over || !dragCols) return;
    const from = containerOf(dragCols, active.id);
    const to = containerOf(dragCols, over.id);
    if (!from || !to || from === to) return;
    setDragCols((cols) => {
      const target = cols[to].filter((x) => x !== active.id);
      const overIndex = target.indexOf(over.id);
      target.splice(overIndex < 0 ? target.length : overIndex, 0, active.id);
      return { ...cols, [from]: cols[from].filter((x) => x !== active.id), [to]: target };
    });
  };

  const onDragEnd = ({ active, over }) => {
    const cols = dragCols;
    setActiveId(null);
    setDragCols(null);
    if (!over || !cols) return;
    const to = containerOf(cols, active.id);
    if (!to) return;
    let list = cols[to];
    const oldIndex = list.indexOf(active.id);
    const newIndex = over.id === to ? list.length - 1 : list.indexOf(over.id);
    if (newIndex >= 0 && oldIndex !== newIndex) list = arrayMove(list, oldIndex, newIndex);
    const reminder = byId[active.id];
    if (!reminder) return;
    if (reminder.status === to && grouped[to].map((r) => r.id).join() === list.join()) return;
    const pos = list.indexOf(active.id);
    const order = orderBetween(byId[list[pos - 1]], byId[list[pos + 1]]);
    setOverrides((prev) => ({ ...prev, [active.id]: { status: to, order } }));
    moveReminder(active.id, to, order, reminder.status !== to, agentName).finally(() =>
      setOverrides((prev) => {
        const next = { ...prev };
        delete next[active.id];
        return next;
      })
    );
  };

  const toggle = (rid) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(rid)) next.delete(rid);
      else next.add(rid);
      return next;
    });

  const openLightbox = (imgs, idx) => setLightbox({ images: imgs, index: idx });
  const stepLightbox = (dir) =>
    setLightbox((prev) => (prev ? { ...prev, index: (prev.index + dir + prev.images.length) % prev.images.length } : null));

  const activeReminder = activeId ? byId[activeId] : null;

  return (
    <div className="reminders">
      <div className="reminders__head">
        <h1 className="reminders__title">Recordatorios</h1>
        <p className="reminders__sub">Compartidos con todo el equipo. Arrastra las tarjetas para ordenarlas o cambiarlas de columna, y tócalas para ver el detalle o las imágenes.</p>
      </div>

      <SyncNotice fromCache={fromCache} error={syncError} what="los recordatorios del equipo" />

      <CompanyTabs companies={companies} activeSlug={filter} onChange={setFilter} />

      <form
        className={fileDrop ? 'composer is-drop' : 'composer'}
        onSubmit={add}
        onDragOver={(e) => {
          if (Array.from(e.dataTransfer?.types || []).includes('Files')) {
            e.preventDefault();
            setFileDrop(true);
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setFileDrop(false);
        }}
        onDrop={(e) => {
          if (e.dataTransfer?.files?.length) {
            e.preventDefault();
            setFileDrop(false);
            attachFiles(e.dataTransfer.files);
          }
        }}
      >
        <label htmlFor={`${id}-text`} className="sf-sr">
          Nuevo recordatorio
        </label>
        <textarea
          id={`${id}-text`}
          className="composer__text"
          placeholder="Escribe un recordatorio para el equipo… (también puedes pegar o arrastrar capturas aquí)"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={onComposerPaste}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) add(e);
          }}
        />
        {images.length > 0 && (
          <div className="composer__images">
            {images.map((src, idx) => (
              <div key={idx} className="composer__thumb">
                <button type="button" className="composer__thumb-btn" onClick={() => openLightbox(images, idx)} aria-label={`Ver imagen adjunta ${idx + 1}`}>
                  <img src={src} alt={`Adjunto ${idx + 1}`} />
                </button>
                <button
                  type="button"
                  className="composer__thumb-del"
                  onClick={() => setImages((prev) => prev.filter((_, i) => i !== idx))}
                  aria-label={`Quitar imagen ${idx + 1}`}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        {imgError && <p className="composer__img-error">{imgError}</p>}
        <div className="composer__row">
          <label htmlFor={`${id}-company`} className="composer__label">
            Empresa
          </label>
          <select id={`${id}-company`} className="composer__select" value={newCompany || filter || ''} onChange={(e) => setNewCompany(e.target.value)}>
            <option value="">General</option>
            {companies.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={images.length ? 'composer__img-toggle has-images' : 'composer__img-toggle'}
            disabled={imgBusy || images.length >= MAX_REMINDER_IMAGES}
            onClick={() => composerFileRef.current?.click()}
          >
            <ImageIcon size={16} />
            {imgBusy ? 'Procesando…' : images.length ? `Imágenes (${images.length}/${MAX_REMINDER_IMAGES})` : 'Subir imagen'}
          </button>
          <input ref={composerFileRef} type="file" accept="image/*,.heic,.heif" multiple hidden onChange={onComposerFiles} />
          <button type="button" className="composer__alarm-toggle" aria-pressed={withAlarm} onClick={() => setWithAlarm((v) => !v)}>
            <ClockIcon size={16} />
            {withAlarm ? 'Con aviso' : 'Programar aviso'}
          </button>
          <button type="submit" className="composer__add" disabled={(!text.trim() && !images.length) || imgBusy || (withAlarm && !alarm.time)}>
            Agregar
          </button>
        </div>
        {withAlarm && (
          <div className="composer__alarm">
            <AlarmFields value={alarm} onChange={setAlarm} idPrefix={`${id}-alarm`} />
            <p className="composer__alarm-hint">A esa hora le sale un aviso animado a todo el equipo que tenga la app abierta, con sonido.</p>
          </div>
        )}
      </form>

      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={() => {
          setActiveId(null);
          setDragCols(null);
        }}
      >
        <div className="board">
          {STATUS_ORDER.map((status) => (
            <Column key={status} status={status} reminders={columns[status]}>
              {columns[status].map((r, i) => (
                <SortableCard
                  key={r.id}
                  reminder={r}
                  index={i}
                  company={companyOf(r.company_slug)}
                  agentName={agentName}
                  expanded={expanded.has(r.id)}
                  onToggle={() => toggle(r.id)}
                  onPreview={openLightbox}
                />
              ))}
            </Column>
          ))}
        </div>
        {createPortal(
          <DragOverlay dropAnimation={{ duration: 260, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }}>
            {activeReminder ? <ReminderCard reminder={activeReminder} company={companyOf(activeReminder.company_slug)} agentName={agentName} expanded={false} overlay /> : null}
          </DragOverlay>,
          document.body
        )}
      </DndContext>

      <ImageLightbox state={lightbox} onClose={() => setLightbox(null)} onStep={stepLightbox} />
    </div>
  );
}
