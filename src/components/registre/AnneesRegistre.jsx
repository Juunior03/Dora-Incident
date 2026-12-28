// Année du registre affichée : choix de l'année, création d'une nouvelle année (copie d'une année
// existante ou registre vierge), clôture et réouverture à l'initiative du gestionnaire.
import { useState } from 'react';
import PropTypes from 'prop-types';

const bouton = 'px-3 py-1.5 rounded-lg text-xs font-medium transition-colors disabled:opacity-50';
const date = (v) => (v ? new Date(v).toLocaleDateString('fr-FR') : '');

function FenetreNouvelleAnnee({ annees, onCreer, onFermer }) {
  const derniere = Math.max(...annees.map((a) => a.annee));
  const [annee, setAnnee] = useState(String(derniere + 1));
  const [mode, setMode] = useState('copie'); // copie | vierge
  const [depuis, setDepuis] = useState(String(derniere));
  const [erreur, setErreur] = useState('');
  const [enCours, setEnCours] = useState(false);

  const valeur = Number(annee);
  const invalide = !/^\d{4}$/.test(annee) || valeur < 2020 || valeur > 2100;
  const existe = annees.some((a) => a.annee === valeur);

  const creer = async () => {
    setEnCours(true);
    setErreur('');
    const message = await onCreer(valeur, mode === 'copie' ? Number(depuis) : null);
    setEnCours(false);
    if (message) setErreur(message);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="titre-nouvelle-annee">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-gray-900 p-6 shadow-xl">
        <h4 id="titre-nouvelle-annee" className="text-lg font-semibold">Nouveau registre</h4>
        <p className="mt-1 text-sm opacity-70">Un registre par année, arrêté au 31 décembre.</p>

        <label htmlFor="nouvelle-annee" className="block mt-4 text-sm font-medium">Année</label>
        <input id="nouvelle-annee" value={annee} onChange={(e) => setAnnee(e.target.value.trim())} inputMode="numeric" maxLength={4}
          className="mt-1 w-32 p-2 rounded-lg border dark:border-gray-600 bg-white dark:bg-gray-800" />
        {!invalide && existe && <p className="mt-1 text-xs text-red-600 dark:text-red-400">Le registre {valeur} existe déjà.</p>}

        <fieldset className="mt-4 space-y-2 text-sm">
          <legend className="font-medium mb-1">Contenu de départ</legend>
          <label className="flex items-start gap-2 cursor-pointer">
            <input type="radio" name="mode-annee" checked={mode === 'copie'} onChange={() => setMode('copie')} className="mt-1" />
            <span>
              Copie du registre{' '}
              <select value={depuis} onChange={(e) => setDepuis(e.target.value)} disabled={mode !== 'copie'} aria-label="Registre à copier"
                className="px-1 py-0.5 rounded border dark:border-gray-600 bg-white dark:bg-gray-800">
                {[...annees].reverse().map((a) => <option key={a.annee} value={a.annee}>{a.annee}</option>)}
              </select>
              <span className="block text-xs opacity-70">Recommandé : toutes ses lignes sont reprises, il ne reste qu'à mettre à jour ce qui a changé.</span>
            </span>
          </label>
          <label className="flex items-start gap-2 cursor-pointer">
            <input type="radio" name="mode-annee" checked={mode === 'vierge'} onChange={() => setMode('vierge')} className="mt-1" />
            <span>
              Registre vierge
              <span className="block text-xs opacity-70">Pour repartir d'un import Excel complet.</span>
            </span>
          </label>
        </fieldset>

        {erreur && <p className="mt-4 p-2 rounded-lg bg-red-50 dark:bg-red-900/30 text-sm text-red-700 dark:text-red-300">{erreur}</p>}

        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={onFermer} className="px-4 py-2 rounded-lg bg-gray-200 dark:bg-gray-700 hover:bg-gray-300">Annuler</button>
          <button type="button" onClick={creer} disabled={invalide || existe || enCours}
            className="px-4 py-2 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50">
            {enCours ? 'Création…' : `Créer le registre ${invalide ? '' : valeur}`}
          </button>
        </div>
      </div>
    </div>
  );
}

FenetreNouvelleAnnee.propTypes = {
  annees: PropTypes.array.isRequired,
  onCreer: PropTypes.func.isRequired,
  onFermer: PropTypes.func.isRequired,
};

export default function AnneesRegistre({ annees, annee, onChoisir, gestionnaire, onCreer, onCloturer, onRouvrir }) {
  const [fenetre, setFenetre] = useState(false);
  const courante = annees.find((a) => a.annee === annee);
  const cloture = courante?.statut === 'cloture';

  return (
    <div className="mb-4 p-3 rounded-xl bg-gray-50 dark:bg-gray-800/60">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor="annee-registre" className="text-xs font-medium opacity-70">Année du registre</label>
        <span className={`px-2 py-0.5 rounded-full text-xs ${cloture
          ? 'bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-200'
          : 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200'}`}>
          {cloture ? 'Clôturé' : 'Ouvert'}
        </span>
      </div>
      <select id="annee-registre" value={annee} onChange={(e) => onChoisir(Number(e.target.value))}
        className="mt-1 w-full p-2 rounded-lg border dark:border-gray-600 bg-white dark:bg-gray-800 font-medium">
        {[...annees].reverse().map((a) => (
          <option key={a.annee} value={a.annee}>Registre {a.annee}{a.statut === 'cloture' ? ' (clôturé)' : ''}</option>
        ))}
      </select>
      <p className="mt-1 text-xs opacity-60">
        Situation au 31/12/{annee}{cloture && courante.cloture_le ? ` · clôturé le ${date(courante.cloture_le)}` : ''}
      </p>
      {gestionnaire && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={() => setFenetre(true)} className={`${bouton} bg-indigo-600 text-white hover:bg-indigo-700`}>
            Nouveau registre
          </button>
          {cloture ? (
            <button type="button" onClick={onRouvrir} className={`${bouton} bg-white dark:bg-gray-700 border dark:border-gray-600 hover:bg-gray-100`}>
              Rouvrir {annee}
            </button>
          ) : (
            <button type="button" onClick={onCloturer} className={`${bouton} bg-white dark:bg-gray-700 border dark:border-gray-600 hover:bg-gray-100`}>
              Clôturer {annee}
            </button>
          )}
        </div>
      )}
      {fenetre && (
        <FenetreNouvelleAnnee
          annees={annees}
          onFermer={() => setFenetre(false)}
          onCreer={async (nouvelle, depuis) => {
            const message = await onCreer(nouvelle, depuis);
            if (!message) setFenetre(false);
            return message;
          }}
        />
      )}
    </div>
  );
}

AnneesRegistre.propTypes = {
  annees: PropTypes.arrayOf(PropTypes.shape({ annee: PropTypes.number, statut: PropTypes.string, cloture_le: PropTypes.string })).isRequired,
  annee: PropTypes.number.isRequired,
  onChoisir: PropTypes.func.isRequired,
  gestionnaire: PropTypes.bool,
  onCreer: PropTypes.func.isRequired,
  onCloturer: PropTypes.func.isRequired,
  onRouvrir: PropTypes.func.isRequired,
};
