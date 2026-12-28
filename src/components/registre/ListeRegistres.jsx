// Liste des registres d'information (un par année) : nom, statut, anomalies et lignes en attente.
// Un clic ouvre le registre. Création d'un registre (copie d'une année ou registre vierge), clôture et
// réouverture à l'initiative du gestionnaire.
import { useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import { supabase } from '../../supabaseClient';

const bouton = 'px-3 py-1.5 rounded-lg text-xs font-medium transition-colors disabled:opacity-50';
const date = (v) => (v ? new Date(v).toLocaleDateString('fr-FR') : '');
const nombre = (n) => n.toLocaleString('fr-FR');

function FenetreNouvelleAnnee({ annees, onCreer, onFermer }) {
  const derniere = annees.length ? Math.max(...annees.map((a) => a.annee)) : null;
  const [annee, setAnnee] = useState(String(derniere ? derniere + 1 : new Date().getFullYear()));
  const [mode, setMode] = useState(derniere ? 'copie' : 'vierge'); // copie | vierge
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
          {derniere && <label className="flex items-start gap-2 cursor-pointer">
            <input type="radio" name="mode-annee" checked={mode === 'copie'} onChange={() => setMode('copie')} className="mt-1" />
            <span>
              Copie du registre{' '}
              <select value={depuis} onChange={(e) => setDepuis(e.target.value)} disabled={mode !== 'copie'} aria-label="Registre à copier"
                className="px-1 py-0.5 rounded border dark:border-gray-600 bg-white dark:bg-gray-800">
                {[...annees].reverse().map((a) => <option key={a.annee} value={a.annee}>{a.annee}</option>)}
              </select>
              <span className="block text-xs opacity-70">Recommandé : toutes ses lignes sont reprises, il ne reste qu'à mettre à jour ce qui a changé.</span>
            </span>
          </label>}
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

// Anomalies du registre (hors lignes en attente) et lignes en attente d'une année, comptées par la base
async function compter(annee) {
  const anomalies = () => supabase.rpc('ri_anomalies', { p_annee: annee }, { count: 'exact', head: true }).is('rejet_id', null);
  const [total, bloquantes, attente] = await Promise.all([
    anomalies(),
    anomalies().eq('gravite', 'bloquant'),
    supabase.from('ri_import_rejets').select('*', { count: 'exact', head: true }).eq('annee', annee),
  ]);
  if (total.error || bloquantes.error) return { erreur: true };
  return { total: total.count ?? 0, bloquantes: bloquantes.count ?? 0, attente: attente.count ?? 0 };
}

export default function ListeRegistres({ annees, gestionnaire, onOuvrir, onCreer, onCloturer, onRouvrir }) {
  const [fenetre, setFenetre] = useState(false);
  const [comptes, setComptes] = useState({});

  // Comptes recalculés à chaque changement de la liste (création, clôture, réouverture)
  useEffect(() => {
    let annule = false;
    setComptes({});
    for (const a of annees) {
      compter(a.annee).then((c) => { if (!annule) setComptes((prec) => ({ ...prec, [a.annee]: c })); });
    }
    return () => { annule = true; };
  }, [annees]);

  const liste = [...annees].reverse();

  return (
    <div className="p-6 rounded-2xl bg-white/90 dark:bg-white/5 shadow">
      <div className="flex flex-wrap items-start justify-between gap-4 mb-6">
        <div>
          <h2 className="text-xl font-semibold">Registres d&apos;information</h2>
          <p className="text-sm opacity-70 mt-1">
            Règlement d&apos;exécution (UE) 2024/2956 · un registre par année, situation au 31 décembre
          </p>
        </div>
        {gestionnaire && (
          <button type="button" onClick={() => setFenetre(true)}
            className="px-4 py-2 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 transition-colors">
            + Nouveau registre
          </button>
        )}
      </div>

      {liste.length === 0 ? (
        <p className="p-4 rounded-lg bg-gray-50 dark:bg-gray-800 text-sm">
          Aucun registre pour le moment.{gestionnaire ? ' Créez le premier avec « Nouveau registre ».' : ''}
        </p>
      ) : (
        <ul className="list-none p-0 m-0 divide-y dark:divide-gray-700 rounded-xl border dark:border-gray-700 overflow-hidden">
          {liste.map((a) => {
            const cloture = a.statut === 'cloture';
            const c = comptes[a.annee];
            return (
              <li key={a.annee} className="flex flex-wrap items-center gap-4 px-5 py-4 hover:bg-indigo-50/60 dark:hover:bg-indigo-900/20 transition-colors">
                <button type="button" onClick={() => onOuvrir(a.annee)} className="flex-1 min-w-[16rem] flex flex-wrap items-center gap-x-8 gap-y-2 text-left">
                  <span className="min-w-[12rem]">
                    <span className="block text-base font-semibold">Registre {a.annee}</span>
                    <span className="block text-xs opacity-60">Situation au 31/12/{a.annee}</span>
                  </span>
                  <span className={`px-2.5 py-0.5 rounded-full text-xs whitespace-nowrap ${cloture
                    ? 'bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-200'
                    : 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200'}`}>
                    {cloture ? `Clôturé${a.cloture_le ? ` le ${date(a.cloture_le)}` : ''}` : 'Ouvert'}
                  </span>
                  <span className="text-sm min-w-[14rem]">
                    {!c && <span className="opacity-50">Comptage des anomalies…</span>}
                    {c?.erreur && <span className="opacity-60">Anomalies non disponibles</span>}
                    {c && !c.erreur && (
                      <>
                        <span className="block">
                          {c.total === 0 ? 'Aucune anomalie' : `${nombre(c.total)} anomalie${c.total > 1 ? 's' : ''}`}
                          {c.bloquantes > 0
                            ? <span className="text-red-700 dark:text-red-300 font-medium"> dont {nombre(c.bloquantes)} bloquante{c.bloquantes > 1 ? 's' : ''}</span>
                            : c.total > 0 && <span className="opacity-70">, aucune bloquante</span>}
                        </span>
                        <span className={`block text-xs ${c.attente > 0 ? 'text-orange-700 dark:text-orange-300' : 'opacity-60'}`}>
                          {c.attente === 0 ? 'Aucune ligne en attente d’import' : `${nombre(c.attente)} ligne${c.attente > 1 ? 's' : ''} en attente d’import`}
                        </span>
                      </>
                    )}
                  </span>
                </button>
                {gestionnaire && (
                  <button type="button" onClick={() => (cloture ? onRouvrir(a.annee) : onCloturer(a.annee))}
                    className={`${bouton} bg-white dark:bg-gray-700 border dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-600`}>
                    {cloture ? 'Rouvrir' : 'Clôturer'}
                  </button>
                )}
                <span aria-hidden="true" className="opacity-40">›</span>
              </li>
            );
          })}
        </ul>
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

ListeRegistres.propTypes = {
  annees: PropTypes.arrayOf(PropTypes.shape({ annee: PropTypes.number, statut: PropTypes.string, cloture_le: PropTypes.string })).isRequired,
  gestionnaire: PropTypes.bool,
  onOuvrir: PropTypes.func.isRequired,
  onCreer: PropTypes.func.isRequired,
  onCloturer: PropTypes.func.isRequired,
  onRouvrir: PropTypes.func.isRequired,
};
