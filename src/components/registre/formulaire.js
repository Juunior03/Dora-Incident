// Conversions entre les valeurs stockées en base et les valeurs saisies dans les formulaires du
// registre et de l'annuaire des prestataires

export const inputClasses = 'mt-1 p-2 rounded-lg border dark:border-gray-600 bg-white dark:bg-gray-800 w-full disabled:opacity-60';

// Valeur stockée -> valeur de formulaire
export function versFormulaire(field, value) {
  if (value === null || value === undefined) return '';
  if (field.type === 'countries') return Array.isArray(value) ? value.join(', ') : '';
  if (field.type === 'bool' || field.type === 'boolRequired') return value ? 'true' : 'false';
  return String(value);
}

// Valeur de formulaire -> valeur stockée
export function versBase(field, raw) {
  const value = typeof raw === 'string' ? raw.trim() : raw;
  if (value === '' || value === undefined) return null;
  switch (field.type) {
    case 'number':
      return Number(value);
    case 'select':
      return typeof field.options?.[0]?.value === 'number' ? Number(value) : value;
    case 'bool':
    case 'boolRequired':
      return value === 'true';
    case 'countries': {
      const codes = value.split(/[\s,;]+/).filter(Boolean).map((c) => c.toUpperCase());
      return codes.length ? codes : null;
    }
    default:
      return field.upper ? value.toUpperCase() : value;
  }
}

export function formulaireVide(section) {
  return Object.fromEntries(
    section.fields.map((f) => [f.name, f.default === undefined ? '' : String(f.default)]),
  );
}
