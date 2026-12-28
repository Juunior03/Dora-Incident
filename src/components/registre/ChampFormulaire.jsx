// Champ de formulaire du registre et de l'annuaire des prestataires
import PropTypes from 'prop-types';
import { inputClasses } from './formulaire';

// Type HTML du champ de saisie libre
const typeDeSaisie = (type) => (['date', 'number'].includes(type) ? type : 'text');

export default function Champ({ field, value, onChange, disabled, fkOptions, aCorriger }) {
  const id = `ri-${field.name}`;
  // Champ à compléter ou corriger pour résoudre l'anomalie ouverte depuis le rapport
  const classes = aCorriger ? `${inputClasses} border-red-500 dark:border-red-500 ring-2 ring-red-500/50` : inputClasses;
  let control;
  if (field.type === 'select' || field.type === 'fk' || field.type === 'bool' || field.type === 'boolRequired') {
    let options = field.options || [];
    if (field.type === 'fk') options = fkOptions || [];
    if (field.type === 'bool' || field.type === 'boolRequired') {
      options = [{ value: 'true', label: 'Oui' }, { value: 'false', label: 'Non' }];
    }
    const toutes = field.groups ? field.groups.flatMap((g) => g.options) : options;
    // Valeur déjà enregistrée mais absente de la liste (ex. saisie libre antérieure) : on la garde visible
    const horsListe = value !== '' && !toutes.some((o) => String(o.value) === value);
    control = (
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={classes} disabled={disabled}>
        <option value="">{field.required ? 'Choisir…' : '—'}</option>
        {horsListe && <option value={value}>{value} (valeur hors liste, à remplacer)</option>}
        {field.groups
          ? field.groups.map((g) => (
            <optgroup key={g.label} label={g.label}>
              {g.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </optgroup>
          ))
          : options.map((o) => (
            <option key={String(o.value)} value={String(o.value)}>{o.label}</option>
          ))}
      </select>
    );
  } else if (field.type === 'textarea') {
    control = (
      <textarea id={id} value={value} onChange={(e) => onChange(e.target.value)} rows={2}
        maxLength={field.maxLength} className={classes} disabled={disabled} />
    );
  } else {
    const listId = field.suggestions ? `${id}-suggestions` : undefined;
    control = (
      <>
        <input id={id} list={listId} value={value} onChange={(e) => onChange(e.target.value)}
          type={typeDeSaisie(field.type)}
          step={field.type === 'number' ? 'any' : undefined}
          className={classes} disabled={disabled} />
        {field.suggestions && (
          <datalist id={listId}>
            {field.suggestions.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </datalist>
        )}
      </>
    );
  }

  return (
    <div data-a-corriger={aCorriger || undefined}>
      <label htmlFor={id} className={`text-sm font-medium ${aCorriger ? 'text-red-700 dark:text-red-300' : ''}`}>
        {field.label}{field.required && <span className="text-red-600"> *</span>}
        <span className="ml-2 text-xs opacity-50">{field.code}</span>
      </label>
      {control}
      {field.help && <p className="text-xs opacity-60 mt-1">{field.help}</p>}
    </div>
  );
}

Champ.propTypes = {
  field: PropTypes.object.isRequired,
  value: PropTypes.string.isRequired,
  onChange: PropTypes.func.isRequired,
  disabled: PropTypes.bool,
  fkOptions: PropTypes.array,
  aCorriger: PropTypes.bool,
};
