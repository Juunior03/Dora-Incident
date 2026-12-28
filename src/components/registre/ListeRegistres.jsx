// Liste des registres d'information (un par année) : nom, statut, anomalies et lignes en attente.
// Un clic ouvre le registre. Création d'un registre (copie d'une année ou registre vierge), clôture et
// réouverture à l'initiative du gestionnaire.
import { useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import { supabase } from '../../supabaseClient';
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

// Indicateur chiffré d'une carte : valeur, libellé, couleur selon l'état
function Indicateur({ valeur, libelle, ton = 'neutre' }) {
  const couleurs = {
    rouge: 'text-red-700 dark:text-red-300',
    orange: 'text-orange-700 dark:text-orange-300',
    neutre: '',
    attenue: 'opacity-40',
  };
  return (
    <div className="px-4 py-3">
      <p className={`text-2xl font-semibold tabular-nums leading-tight ${couleurs[ton]}`}>{valeur}</p>
      <p className="text-xs opacity-60 mt-0.5">{libelle}</p>
    </div>
  );
}

Indicateur.propTypes = {
  valeur: PropTypes.node.isRequired,
  libelle: PropTypes.string.isRequired,
  ton: PropTypes.oneOf(['rouge', 'orange', 'neutre', 'attenue']),
};

function CarteRegistre({ registre: a, comptes: c, gestionnaire, onOuvrir, onCloturer, onRouvrir }) {
  const cloture = a.statut === 'cloture';
  const vide = c && !c.erreur && c.contrats === 0;
  const pret = c && !c.erreur && !vide && c.bloquantes === 0 && c.attente === 0;
  const valeur = (n) => (c ? (c.erreur || n === null || n === undefined ? '—' : nombre(n)) : '…');
  const autres = c && !c.erreur ? c.total - c.bloquantes : null;
  return (
    <li className="rounded-xl border dark:border-gray-700 bg-white dark:bg-gray-900/40 shadow-sm hover:shadow-md hover:border-indigo-200 dark:hover:border-indigo-800 transition">
      {/* En-tête : année, nom, statut, ouverture */}
      <div className="flex flex-wrap items-center gap-4 px-5 pt-5 pb-4">
        <span className={`w-14 h-14 shrink-0 rounded-xl flex items-center justify-center text-lg font-semibold ${cloture
          ? 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300'
          : 'bg-indigo-50 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-200'}`}>
          {a.annee}
        </span>
        <div className="flex-1 min-w-[12rem]">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold">Registre d&apos;information {a.annee}</h3>
            <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs ${cloture
              ? 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-200'
              : 'bg-green-50 text-green-800 dark:bg-green-900/40 dark:text-green-200'}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${cloture ? 'bg-gray-400' : 'bg-green-500'}`} />
              {cloture ? `Clôturé${a.cloture_le ? ` le ${date(a.cloture_le)}` : ''}` : 'Ouvert'}
            </span>
          </div>
          <p className="text-xs opacity-60 mt-0.5">Situation au 31/12/{a.annee}{cloture ? ' · consultation seule' : ''}</p>
        </div>
        <button type="button" onClick={() => onOuvrir(a.annee)}
          className="px-4 py-2 rounded-lg text-sm font-medium bg-indigo-600 text-white hover:bg-indigo-700 transition-colors">
          Ouvrir le registre →
        </button>
      </div>

      {/* Indicateurs */}
      <div className="mx-5 grid grid-cols-2 sm:grid-cols-5 divide-x dark:divide-gray-700 rounded-lg bg-gray-50 dark:bg-gray-800/60">
        <Indicateur valeur={valeur(c?.bloquantes)} libelle="Anomalies bloquantes" ton={c?.bloquantes > 0 ? 'rouge' : c ? 'neutre' : 'attenue'} />
        <Indicateur valeur={valeur(autres)} libelle="Autres anomalies" ton={c ? 'neutre' : 'attenue'} />
        <Indicateur valeur={valeur(c?.attente)} libelle="Lignes en attente d’import" ton={c?.attente > 0 ? 'orange' : c ? 'neutre' : 'attenue'} />
        <Indicateur valeur={valeur(c?.contrats)} libelle="Contrats" ton={c ? 'neutre' : 'attenue'} />
        <Indicateur valeur={valeur(c?.prestataires)} libelle="Prestataires TIC" ton={c ? 'neutre' : 'attenue'} />
      </div>

      {/* Pied : état de l'export, action secondaire */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
        <p className="text-sm">
          {!c && <span className="opacity-50">Analyse du registre…</span>}
          {c?.erreur && <span className="opacity-60">Anomalies non disponibles</span>}
          {vide && c.bloquantes === 0 && c.attente === 0 && <span className="opacity-60">Registre vide : aucun contrat déclaré</span>}
          {pret && <span className="text-green-700 dark:text-green-300">✓ Prêt pour l&apos;export ACPR</span>}
          {c && !c.erreur && (c.bloquantes > 0 || c.attente > 0) && (
            <span className="text-red-700 dark:text-red-300">
              Pas encore prêt pour l&apos;export : {[
                c.bloquantes > 0 && `${nombre(c.bloquantes)} anomalie${c.bloquantes > 1 ? 's' : ''} bloquante${c.bloquantes > 1 ? 's' : ''}`,
                c.attente > 0 && `${nombre(c.attente)} ligne${c.attente > 1 ? 's' : ''} en attente d’import`,
              ].filter(Boolean).join(' et ')} à traiter
            </span>
          )}
        </p>
        {gestionnaire && (
          <button type="button" onClick={() => (cloture ? onRouvrir(a.annee) : onCloturer(a.annee))}
            className="px-3 py-1.5 rounded-lg text-xs text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors">
            {cloture ? 'Rouvrir le registre' : 'Clôturer le registre'}
          </button>
        )}
      </div>
    </li>
  );
}

CarteRegistre.propTypes = {
  registre: PropTypes.shape({ annee: PropTypes.number, statut: PropTypes.string, cloture_le: PropTypes.string }).isRequired,
  comptes: PropTypes.object,
  gestionnaire: PropTypes.bool,
  onOuvrir: PropTypes.func.isRequired,
  onCloturer: PropTypes.func.isRequired,
  onRouvrir: PropTypes.func.isRequired,
};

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
            className="px-4 py-2 rounded-lg text-sm font-medium border border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-900/30 transition-colors">
            + Nouveau registre
          </button>
        )}
      </div>

      {liste.length === 0 ? (
        <p className="p-4 rounded-lg bg-gray-50 dark:bg-gray-800 text-sm">
          Aucun registre pour le moment.{gestionnaire ? ' Créez le premier avec « Nouveau registre ».' : ''}
        </p>
      ) : (
        <ul className="list-none p-0 m-0 space-y-4">
          {liste.map((a) => (
            <CarteRegistre key={a.annee} registre={a} comptes={comptes[a.annee]} gestionnaire={gestionnaire}
              onOuvrir={onOuvrir} onCloturer={onCloturer} onRouvrir={onRouvrir} />
          ))}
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
