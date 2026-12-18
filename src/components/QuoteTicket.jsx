import { useEffect, useId, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { wikiForBreedName } from '../lib/breedWiki';
import AnimatedPrice from './AnimatedPrice';
import ZonePicker from './ZonePicker';
import { AlertIcon, CatIcon, ChatIcon, CheckIcon, CloseIcon, CoatIcon, CopyIcon, GemIcon, PawIcon, PinIcon, StarIcon, ToothIcon } from './Icons';
import { gemFor, gemForRow } from '../lib/gems';
import { coatDescriptions } from '../data/coats';
import { getCatServiceDescription, getServiceDescription } from '../data/serviceDescriptions';
import { breedCoat, isDentalCleaning, isDiscountEligible, itemKey, labelWithRange, parsePrice } from '../lib/search';
import { isFavorite, toggleFavorite } from '../lib/favorites';
import { buildBreedSuggestion, buildQuoteMessage, catEquivalent, hasBreedSuggestion } from '../lib/quoteMessage';
import { countUsage, fillTemplate, openMessages, templateById, useMessageTemplates } from '../lib/messageTemplates';
import fifo from '../assets/fifo.webp';
import './QuoteTicket.css';

const money = (n) => `$${n.toFixed(2)}`;

function EmptyTicket() {
  return (
    <div className="ticket ticket--empty">
      <img src={fifo} alt="" className="ticket__fifo" />
      <p className="ticket__empty-title">Arma la cotización</p>
      <p className="ticket__empty-body">Busca una raza, un peso o un servicio y elige un resultado. Aquí aparece el precio listo para decirlo en la llamada.</p>
      <p className="ticket__empty-keys">
        <span>
          <kbd>/</kbd> para buscar
        </span>
        <span>
          <kbd>Enter</kbd> elige el primero
        </span>
      </p>
    </div>
  );
}

export default function QuoteTicket({ item, descriptions, rows, breedFromQuery, lang, onLangChange, onClose }) {
  if (!item) return <EmptyTicket />;
  return (
    <FilledTicket
      key={itemKey(item)}
      item={item}
      descriptions={descriptions}
      rows={rows}
      breedFromQuery={breedFromQuery}
      lang={lang}
      onLangChange={onLangChange}
      onClose={onClose}
    />
  );
}

function FilledTicket({ item, descriptions, rows, breedFromQuery, lang, onLangChange, onClose }) {
  const isBundle = item.type === 'breed_bundle';
  const [optionIndex, setOptionIndex] = useState(0);
  const setLang = onLangChange;
  const [favorited, setFavorited] = useState(() => isFavorite(item));
  const [favPulse, setFavPulse] = useState(0);
  const [copied, setCopied] = useState(false);
  const [suggestionCopied, setSuggestionCopied] = useState(false);
  const [suggestionOpen, setSuggestionOpen] = useState(false);
  const [zipCopied, setZipCopied] = useState(false);
  const { items: templates } = useMessageTemplates();
  const navigate = useNavigate();
  const wikiBreed = item.is_cat ? null : wikiForBreedName(breedFromQuery || (isBundle ? item.breed : null));
  const [zone, setZone] = useState(null);
  const [discountText, setDiscountText] = useState('');
  const discountId = useId();

  useEffect(() => {
    if (!copied) return undefined;
    const t = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(t);
  }, [copied]);

  useEffect(() => {
    if (!suggestionCopied) return undefined;
    const t = setTimeout(() => setSuggestionCopied(false), 1800);
    return () => clearTimeout(t);
  }, [suggestionCopied]);

  const option = isBundle ? item.options?.[optionIndex] : null;
  const title = isBundle ? item.breed : labelWithRange(item);
  const subtitle = isBundle ? (item.weight_min_lbs != null ? `${item.weight_min_lbs}-${item.weight_max_lbs} lbs` : null) : item.category_name;
  const coat = item.coat || breedCoat(breedFromQuery);
  const dentalCleaning = isBundle ? isDentalCleaning({ label: option?.name }) : isDentalCleaning(item);
  const doubleCoat = !item.is_cat && !dentalCleaning && coat === 'doble_capa';
  const gem = isBundle ? gemFor(item.company_slug, option?.name) : gemForRow(item);
  const priceText = isBundle ? option?.price : item.price_display;
  const needsReview = isBundle ? option?.needs_review : item.needs_review;
  const specialtyLabel =
    !isBundle && /raza especial|double-coated|special breed|doodles\/curly/i.test(item.category_name || '')
      ? item.pill_label || (item.label || '').split(' - ')[0].split(' (')[0].trim()
      : '';
  const serviceName = isBundle ? option?.name : item.is_cat ? catEquivalent(item, rows) : specialtyLabel || item.pill_label || item.category_name;
  const description = item.is_cat
    ? getCatServiceDescription(descriptions, item, serviceName, lang)
    : getServiceDescription(descriptions, serviceName, item.company_slug, lang);
  const surchargeApplied = !isBundle && item.surcharge_amount_applied && item.original_price_display;

  const base = parsePrice(priceText);
  const pct = parseFloat(discountText);
  const discount = isDiscountEligible(item) && discountText.trim() && pct > 0 && pct <= 100 ? { pct } : null;
  const zoneFee = item.company_slug === 'cruzin' && zone ? zone.fee : 0;
  const afterDiscount = base != null && discount ? base - (base * pct) / 100 : base;
  const total = afterDiscount != null ? afterDiscount + zoneFee : null;
  const showTotal = total != null && (discount || (zone && item.company_slug === 'cruzin'));

  const message = buildQuoteMessage({
    item: isBundle ? item : { ...item, price_display: priceText },
    rows,
    descriptions,
    lang,
    breedFromQuery,
    optionIndex,
    zone: item.company_slug === 'cruzin' && zone ? zone : null,
    zoneTotal: total != null ? money(total) : null,
    discount,
    discountTotal: afterDiscount != null ? money(afterDiscount) : null,
  });

  const suggestionAvailable = hasBreedSuggestion({ item, rows, breedFromQuery, optionIndex });
  const suggestion = suggestionAvailable && suggestionOpen ? buildBreedSuggestion({ item, rows, descriptions, lang, breedFromQuery, optionIndex }) : null;

  const handleCopySuggestion = async () => {
    try {
      await navigator.clipboard.writeText(suggestion);
      setSuggestionCopied(true);
    } catch {
      setSuggestionCopied(false);
    }
  };

  useEffect(() => {
    if (!zipCopied) return undefined;
    const t = setTimeout(() => setZipCopied(false), 1800);
    return () => clearTimeout(t);
  }, [zipCopied]);

  const handleCopyZip = async () => {
    const template = templateById(templates, 'pedir-zip');
    if (!template) return;
    try {
      await navigator.clipboard.writeText(fillTemplate(template[lang] || template.es, { empresa: item.company_name }));
      countUsage('pedir-zip');
      setZipCopied(true);
    } catch {
      setZipCopied(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const handleFavorite = () => {
    setFavorited(toggleFavorite(item));
    setFavPulse((n) => n + 1);
  };

  return (
    <article className="ticket" aria-live="polite">
      <header className="ticket__head">
        <span className="ticket__company">
          <span className="ticket__company-dot" aria-hidden="true" />
          {item.company_name}
        </span>
        <div className="ticket__actions">
          <button
            type="button"
            className={favorited ? 'ticket__icon-btn is-on' : 'ticket__icon-btn'}
            onClick={handleFavorite}
            aria-pressed={favorited}
            aria-label={favorited ? 'Quitar de favoritos' : 'Guardar en favoritos'}
            title={favorited ? 'Quitar de favoritos' : 'Guardar en favoritos'}
          >
            <StarIcon key={favPulse} filled={favorited} className={favPulse ? 'pop' : undefined} />
          </button>
          {onClose && (
            <button type="button" className="ticket__icon-btn ticket__close" onClick={onClose} aria-label="Quitar esta cotización" title="Quitar esta cotización (Esc)">
              <CloseIcon size={20} />
            </button>
          )}
        </div>
      </header>

      <div className="ticket__titles">
        {(item.is_cat || dentalCleaning || doubleCoat || gem || item.tag) && (
          <div className="ticket__tags">
            {item.tag && (
              <span className="zone-tag zone-tag--big">
                <PinIcon size={15} />
                Precio de {item.tag}
              </span>
            )}
            {gem && (
              <span className="ticket__cat ticket__tag--gem" style={{ '--gem': gem.color }}>
                <GemIcon gem={gem} size={16} />
                {gem.name}
              </span>
            )}
            {item.is_cat && (
              <span className="ticket__cat">
                <CatIcon size={16} />
                Servicio para gatos
              </span>
            )}
            {dentalCleaning && (
              <span className="ticket__cat ticket__tag--dental">
                <ToothIcon size={16} />
                Limpieza dental
              </span>
            )}
            {doubleCoat && (
              <span className="ticket__cat ticket__tag--coat">
                <CoatIcon size={16} />
                Raza de doble manto
              </span>
            )}
          </div>
        )}
        <h2 className="ticket__title">{title}</h2>
        {subtitle && <p className="ticket__subtitle">{subtitle}</p>}
        {coat && coatDescriptions[coat] && <p className="ticket__coat">{coatDescriptions[coat]}</p>}
        {wikiBreed && (
          <button type="button" className="ticket__wiki" onClick={() => navigate('/razas', { state: { breed: wikiBreed.key } })}>
            <PawIcon size={14} />
            Ver ficha de {wikiBreed.name}
          </button>
        )}
      </div>

      {isBundle && item.options?.length > 1 && (
        <div className="ticket__options" role="radiogroup" aria-label="Servicio">
          {item.options.map((opt, i) => (
            <button
              key={`${opt.name}-${i}`}
              type="button"
              role="radio"
              aria-checked={i === optionIndex}
              className={i === optionIndex ? 'ticket__option is-active' : 'ticket__option'}
              onClick={() => setOptionIndex(i)}
            >
              {opt.name}
            </button>
          ))}
        </div>
      )}

      <div className="ticket__price-block">
        {surchargeApplied && <span className="ticket__price-old">{item.original_price_display}</span>}
        <AnimatedPrice display={priceText} className="ticket__price" />
        {needsReview && <span className="ticket__badge">Verificar precio</span>}
      </div>

      <div className="ticket__perforation" aria-hidden="true" />

      {description && (
        <div className="ticket__description">
          <span className="ticket__description-label">{lang === 'en' ? 'Includes' : 'Incluye'}</span>
          <p key={`${lang}-${description}`} className="ticket__description-text">
            {description}
          </p>
        </div>
      )}

      {item.company_slug === 'cruzin' && !isBundle && <ZonePicker zone={zone} onChange={setZone} />}

      {isDiscountEligible(item) && (
        <div className="ticket-field">
          <label htmlFor={discountId} className="ticket-field__label">
            Descuento (%)
          </label>
          <input
            id={discountId}
            className="ticket-field__input"
            inputMode="decimal"
            placeholder="Ej. 30"
            value={discountText}
            onChange={(e) => setDiscountText(e.target.value.replace(/[^0-9.]/g, ''))}
          />
        </div>
      )}

      {showTotal && (
        <div className="ticket__total">
          {discount && (
            <div className="ticket__line">
              <span>Descuento {pct}%</span>
              <span>-{money(base - afterDiscount)}</span>
            </div>
          )}
          {zone && zoneFee > 0 && (
            <div className="ticket__line">
              <span>Millaje, {zone.name}</span>
              <span>+{money(zoneFee)}</span>
            </div>
          )}
          <div className="ticket__line ticket__line--total">
            <span>Total</span>
            <AnimatedPrice display={money(total)} className="ticket__total-value" />
          </div>
        </div>
      )}

      <div className="ticket__alerts">
        {item.suggested && !item.heavier_than && !item.companion && <p className="ticket__alert ticket__alert--info">Sugerido por el peso, no por el nombre.</p>}
        {item.companion && (
          <p className="ticket__alert ticket__alert--info">
            Para razas de doble manto {item.company_name} cobra el Double-coated hair a $110 de 40 a 100 lbs. Este Full Grooming Extra Large es la otra opción para perros de 60 lbs
            o más, si el cliente quiere el corte completo.
          </p>
        )}
        {item.heavier_than && (
          <p className="ticket__alert ticket__alert--info">
            Esta raza suele pesar hasta {item.heavier_than} lbs. Usa este precio si el cliente dice que pesa más; pregunta el peso para confirmar.
          </p>
        )}
        {item.only_gold_alert && (
          <p className="ticket__alert">
            <AlertIcon size={16} />
            {item.only_gold_alert}: esta raza siempre se cotiza como servicio completo.
          </p>
        )}
        {item.surcharge_alert && (
          <p className="ticket__alert">
            <AlertIcon size={16} />
            {item.surcharge_alert}.
          </p>
        )}
        {item.double_coat_large_alert && (
          <p className="ticket__alert">
            <AlertIcon size={16} />
            {item.double_coat_large_alert}
          </p>
        )}
        {item.service_note && <p className="ticket__alert ticket__alert--info">{item.service_note}</p>}
      </div>

      <div className="ticket__lang">
        <span className="ticket__lang-label">Idioma del mensaje</span>
        <div className="lang-toggle" role="group" aria-label="Idioma del mensaje">
          <span className="lang-toggle__thumb" style={{ transform: lang === 'en' ? 'translateX(100%)' : 'none' }} aria-hidden="true" />
          <button type="button" aria-pressed={lang === 'es'} onClick={() => setLang('es')}>
            Español
          </button>
          <button type="button" aria-pressed={lang === 'en'} onClick={() => setLang('en')}>
            English
          </button>
        </div>
      </div>

      <details className="ticket__preview">
        <summary>Ver el mensaje que se copia</summary>
        <p key={message} className="ticket__preview-text">
          {message}
        </p>
      </details>

      <button type="button" className={copied ? 'ticket__copy is-done' : 'ticket__copy'} onClick={handleCopy}>
        <span className="ticket__copy-icon">{copied ? <CheckIcon /> : <CopyIcon />}</span>
        {copied ? 'Mensaje copiado' : 'Copiar mensaje para el cliente'}
      </button>

      <div className="ticket__quick">
        <button type="button" className={zipCopied ? 'ticket__quick-btn is-done' : 'ticket__quick-btn'} onClick={handleCopyZip}>
          {zipCopied ? <CheckIcon size={16} /> : <CopyIcon size={16} />}
          {zipCopied ? 'ZIP copiado' : 'Pedir ZIP'}
        </button>
        <button type="button" className="ticket__quick-btn" onClick={() => openMessages({ companySlug: item.company_slug, lang })}>
          <ChatIcon size={16} />
          Más mensajes
        </button>
      </div>

      {suggestionAvailable && (
        <button
          type="button"
          className={suggestionOpen ? 'suggestion-toggle is-open' : 'suggestion-toggle'}
          aria-expanded={suggestionOpen}
          onClick={() => setSuggestionOpen((o) => !o)}
        >
          <PawIcon size={18} />
          <span>Sugerencia para {breedFromQuery || 'esta raza'}</span>
          <span className="suggestion-toggle__chev" aria-hidden="true" />
        </button>
      )}

      {suggestion && (
        <section className="suggestion" aria-label="Sugerencia para esta raza">
          <header className="suggestion__head">
            <span className="suggestion__title">
              <PawIcon size={18} />
              Recomendación completa
            </span>
            <button type="button" className={suggestionCopied ? 'suggestion__copy is-done' : 'suggestion__copy'} onClick={handleCopySuggestion}>
              {suggestionCopied ? <CheckIcon size={16} /> : <CopyIcon size={16} />}
              {suggestionCopied ? 'Copiada' : 'Copiar'}
            </button>
          </header>
          <p key={suggestion} className="suggestion__text">
            {suggestion}
          </p>
        </section>
      )}
    </article>
  );
}
