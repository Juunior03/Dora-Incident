// Champ de recherche des listes du registre, avec le nombre de résultats
import PropTypes from 'prop-types';

export default function ChampRecherche({ valeur, onChange, resultats, total, placeholder }) {
  return (
    <div className="flex flex-wrap items-center gap-3 mb-3">
      <input
        type="search"
        value={valeur}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="flex-1 min-w-[16rem] px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
      />
      {valeur.trim() && (
        <span className="text-xs opacity-70 whitespace-nowrap">
          {resultats.toLocaleString('fr-FR')} résultat{resultats > 1 ? 's' : ''} sur {total.toLocaleString('fr-FR')}
        </span>
      )}
    </div>
  );
}

ChampRecherche.propTypes = {
  valeur: PropTypes.string.isRequired,
  onChange: PropTypes.func.isRequired,
  resultats: PropTypes.number.isRequired,
  total: PropTypes.number.isRequired,
  placeholder: PropTypes.string,
};
