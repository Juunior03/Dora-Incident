// Liste des registres d'information (un par année) : nom, statut, anomalies et lignes en attente.
// Un clic ouvre le registre. Création d'un registre (copie d'une année ou registre vierge), clôture et
// réouverture à l'initiative du gestionnaire.
import { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { supabase } from '../../supabaseClient';
import ExportExcel from './ExportExcel';
import { chargerToutesAnomalies, compterGroupes, regrouperAnomalies } from './regroupementAnomalies';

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
  const anneeAffichee = invalide ? '' : valeur;

  const creer = async () => {
    setEnCours(true);
    setErreur('');
    const message = await onCreer(valeur, mode === 'copie' ? Number(depuis) : null);
    setEnCours(false);
    if (message) setErreur(message);
  };

  return (
    <dialog open className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 m-0 h-full max-h-none w-full max-w-none border-0 text-inherit" aria-modal="true" aria-labelledby="titre-nouvelle-annee">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-gray-900 p-6 shadow-xl">
        <h4 id="titre-nouvelle-annee" className="text-lg font-semibold">Nouveau registre</h4>
        <p className="mt-1 text-sm opacity-70">Un registre par année, arrêté au 31 décembre.</p>

        <label htmlFor="nouvelle-annee" className="block mt-4 text-sm font-medium">Année</label>
        <input id="nouvelle-annee" value={annee} onChange={(e) => setAnnee(e.target.value.trim())} inputMode="numeric" maxLength={4}
          className="mt-1 w-32 p-2 rounded-lg border dark:border-gray-600 bg-white dark:bg-gray-800" />
        {!invalide && existe && <p className="mt-1 text-xs text-red-600 dark:text-red-400">Le registre {valeur} existe déjà.</p>}

        <fieldset className="mt-4 space-y-2 text-sm">
          <legend className="font-medium mb-1">Contenu de départ</legend>
          {derniere !== null && <label className="flex items-start gap-2 cursor-pointer">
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
              <span className="block">Registre vierge</span>
              <span className="block text-xs opacity-70">Pour repartir d'un import Excel complet.</span>
            </span>
          </label>
        </fieldset>

        {erreur && <p className="mt-4 p-2 rounded-lg bg-red-50 dark:bg-red-900/30 text-sm text-red-700 dark:text-red-300">{erreur}</p>}

        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={onFermer} className="px-4 py-2 rounded-lg bg-gray-200 dark:bg-gray-700 hover:bg-gray-300">Annuler</button>
          <button type="button" onClick={creer} disabled={invalide || existe || enCours}
            className="px-4 py-2 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50">
            {enCours ? 'Création…' : `Créer le registre ${anneeAffichee}`}
          </button>
        </div>
      </div>
    </dialog>
  );
}

FenetreNouvelleAnnee.propTypes = {
  annees: PropTypes.array.isRequired,
  onCreer: PropTypes.func.isRequired,
  onFermer: PropTypes.func.isRequired,
};

// Anomalies du registre (hors lignes en attente), une par ligne du registre, et lignes en attente d'une année
async function compter(annee) {
  const nombreDe = (table) => supabase.from(table).select('*', { count: 'exact', head: true }).eq('annee', annee);
  const [anomalies, attente, contrats, prestataires] = await Promise.all([
    chargerToutesAnomalies(annee),
    nombreDe('ri_import_rejets'),
    nombreDe('ri_contrats'),
    nombreDe('ri_prestataires'),
  ]);
  if (anomalies.error) return { erreur: true };
  const groupes = regrouperAnomalies(anomalies.data);
  return {
    total: groupes.length,
    bloquantes: compterGroupes(groupes).bloquant,
    attente: attente.count ?? 0,
    contrats: contrats.count ?? null,
    prestataires: prestataires.count ?? null,
  };
}

// Chiffre d'une ligne : valeur, libellé ; rouge pour les anomalies bloquantes, zéro grisé
function Chiffre({ valeur, libelle, alerte = false }) {
  // undefined : en cours de calcul ; null : indisponible
  const absent = valeur === undefined || valeur === null;
  let texte = nombre(valeur ?? 0);
  if (valeur === undefined) texte = '…';
  else if (valeur === null) texte = '—';
  let couleur = '';
  if (alerte && valeur > 0) couleur = 'text-red-700 dark:text-red-400';
  else if (valeur === 0 || absent) couleur = 'text-gray-400 dark:text-gray-500';
  return (
    <div className="min-w-[6.5rem]">
      <p className={`text-base font-semibold tabular-nums leading-tight ${couleur}`}>{texte}</p>
      <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{libelle}</p>
    </div>
  );
}

Chiffre.propTypes = {
  valeur: PropTypes.number,
  libelle: PropTypes.string.isRequired,
  alerte: PropTypes.bool,
};

// Menu « ⋯ » d'une ligne : actions moins fréquentes (exports)
function MenuActions({ annee, onExporter, onExporterExcel }) {
  const [ouvert, setOuvert] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!ouvert) return undefined;
    const fermer = (e) => { if (!ref.current?.contains(e.target)) setOuvert(false); };
    const echap = (e) => { if (e.key === 'Escape') setOuvert(false); };
    document.addEventListener('mousedown', fermer);
    document.addEventListener('keydown', echap);
    return () => { document.removeEventListener('mousedown', fermer); document.removeEventListener('keydown', echap); };
  }, [ouvert]);
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOuvert((o) => !o)} aria-haspopup="menu" aria-expanded={ouvert}
        aria-label={`Autres actions sur le registre ${annee}`} title="Autres actions"
        className="w-8 h-8 rounded-lg flex items-center justify-center text-lg leading-none text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 hover:text-gray-800 dark:hover:text-gray-200 transition-colors">
        ⋯
      </button>
      {ouvert && (
        <div role="menu" className="absolute right-0 top-full mt-1 z-20 min-w-[13rem] py-1 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-lg">
          <button type="button" role="menuitem" onClick={() => { setOuvert(false); onExporter(annee); }}
            className="w-full text-left px-4 py-2 text-sm hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
            Exporter pour l&apos;ACPR
          </button>
          <button type="button" role="menuitem" onClick={() => { setOuvert(false); onExporterExcel(annee); }}
            className="w-full text-left px-4 py-2 text-sm hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
            Exporter en Excel
          </button>
        </div>
      )}
    </div>
  );
}

MenuActions.propTypes = {
  annee: PropTypes.number.isRequired,
  onExporter: PropTypes.func.isRequired,
  onExporterExcel: PropTypes.func.isRequired,
};

// « Clôturé le 31/03/2025 » ou « Ouvert · au 31/12/2025 »
function statutRegistre(a) {
  if (a.statut !== 'cloture') return `Ouvert · au 31/12/${a.annee}`;
  const le = a.cloture_le ? ` le ${date(a.cloture_le)}` : '';
  return `Clôturé${le}`;
}

function LigneRegistre({ registre: a, comptes: c, gestionnaire, onOuvrir, onExporter, onExporterExcel, onCloturer, onRouvrir }) {
  const cloture = a.statut === 'cloture';
  // undefined : en cours de calcul ; null : indisponible
  const v = (n) => {
    if (!c) return undefined;
    return c.erreur || n === null || n === undefined ? null : n;
  };
  const autres = c && !c.erreur ? c.total - c.bloquantes : null;
  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-3 px-1 py-5 border-t first:border-t-0 border-gray-200 dark:border-gray-700/70 hover:bg-gray-50/70 dark:hover:bg-white/5 transition-colors">
      <div className="w-36 shrink-0">
        <h3 className="text-lg font-semibold leading-tight">
          <span className="sr-only">Registre d&apos;information </span>{a.annee}
        </h3>
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
          {statutRegistre(a)}
        </p>
      </div>

      <div className="flex flex-1 flex-wrap gap-x-8 gap-y-3">
        <Chiffre valeur={v(c?.bloquantes)} libelle="bloquantes" alerte />
        <Chiffre valeur={v(autres)} libelle="autres anomalies" />
        <Chiffre valeur={v(c?.attente)} libelle="en attente d’import" />
        <Chiffre valeur={v(c?.contrats)} libelle="contrats" />
        <Chiffre valeur={v(c?.prestataires)} libelle="prestataires" />
      </div>

      <div className="flex items-center gap-4 ml-auto text-sm">
        {gestionnaire && (
          <button type="button" onClick={() => (cloture ? onRouvrir(a.annee) : onCloturer(a.annee))}
            aria-label={`${cloture ? 'Rouvrir' : 'Clôturer'} le registre ${a.annee}`}
            className="text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200 transition-colors">
            {cloture ? 'Rouvrir' : 'Clôturer'}
          </button>
        )}
        <button type="button" onClick={() => onOuvrir(a.annee)}
          aria-label={`${cloture ? 'Consulter' : 'Ouvrir'} le registre ${a.annee}`}
          className="font-medium text-indigo-700 dark:text-indigo-300 hover:text-indigo-900 dark:hover:text-indigo-100 transition-colors">
          {cloture ? 'Consulter →' : 'Ouvrir →'}
        </button>
        <MenuActions annee={a.annee} onExporter={onExporter} onExporterExcel={onExporterExcel} />
      </div>
    </li>
  );
}

LigneRegistre.propTypes = {
  registre: PropTypes.shape({ annee: PropTypes.number, statut: PropTypes.string, cloture_le: PropTypes.string }).isRequired,
  comptes: PropTypes.object,
  gestionnaire: PropTypes.bool,
  onOuvrir: PropTypes.func.isRequired,
  onExporter: PropTypes.func.isRequired,
  onExporterExcel: PropTypes.func.isRequired,
  onCloturer: PropTypes.func.isRequired,
  onRouvrir: PropTypes.func.isRequired,
};

export default function ListeRegistres({ annees, gestionnaire, onOuvrir, onExporter, onCreer, onCloturer, onRouvrir }) {
  const [fenetre, setFenetre] = useState(false);
  const [exportExcel, setExportExcel] = useState(null); // année à exporter en Excel
  const [comptes, setComptes] = useState({});

  // Comptes recalculés à chaque changement de la liste (création, clôture, réouverture)
  useEffect(() => {
    let annule = false;
    setComptes({});
    for (const a of annees) {
      compter(a.annee)
        .catch(() => ({ erreur: true }))
        .then((c) => { if (!annule) setComptes((prec) => ({ ...prec, [a.annee]: c })); });
    }
    return () => { annule = true; };
  }, [annees]);

  const liste = [...annees].reverse();

  return (
    <div className="px-8 py-7 rounded-2xl bg-white/90 dark:bg-white/5 shadow">
      <div className="flex flex-wrap items-start justify-between gap-4 mb-6">
        <div>
          <h2 className="text-xl font-semibold">Registres d&apos;information</h2>
          <p className="text-sm opacity-70 mt-1">
            Règlement d&apos;exécution (UE) 2024/2956 · un registre par année, situation au 31 décembre
          </p>
        </div>
        {gestionnaire && (
          <button type="button" onClick={() => setFenetre(true)}
            className="text-sm font-medium text-indigo-700 dark:text-indigo-300 hover:text-indigo-900 dark:hover:text-indigo-100 transition-colors">
            + Nouveau registre
          </button>
        )}
      </div>

      {liste.length === 0 ? (
        <p className="p-4 rounded-lg bg-gray-50 dark:bg-gray-800 text-sm">
          Aucun registre pour le moment.{gestionnaire ? ' Créez le premier avec « Nouveau registre ».' : ''}
        </p>
      ) : (
        <ul className="list-none p-0 m-0 border-y border-gray-200 dark:border-gray-700/70">
          {liste.map((a) => (
            <LigneRegistre key={a.annee} registre={a} comptes={comptes[a.annee]} gestionnaire={gestionnaire}
              onOuvrir={onOuvrir} onExporter={onExporter} onExporterExcel={setExportExcel} onCloturer={onCloturer} onRouvrir={onRouvrir} />
          ))}
        </ul>
      )}

      {exportExcel && <ExportExcel annee={exportExcel} onFermer={() => setExportExcel(null)} />}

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
  onExporter: PropTypes.func.isRequired,
  onCreer: PropTypes.func.isRequired,
  onCloturer: PropTypes.func.isRequired,
  onRouvrir: PropTypes.func.isRequired,
};
