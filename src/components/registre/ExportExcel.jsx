// Fenêtre d'export du registre en Excel : format lisible (onglets de l'application) ou modèles EBA
// réimportables, pour tout le registre ou une sélection d'onglets.
// Seul le contenu du registre est exporté : ni notes personnelles, ni annuaire, ni lignes en attente d'import.
import { useEffect, useMemo, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { chargerRegistre } from './donnees';
import { messageErreur } from './erreursBase';
import { classeurXlsx, feuillesEba, feuillesLisibles, modelesEba, ongletsLisibles, tableauxEba } from './classeurExcel';

const aujourdhui = () => new Date().toISOString().slice(0, 10);
const nombre = (n) => n.toLocaleString('fr-FR');

const FORMATS = [
  {
    valeur: 'lisible',
    titre: "Lisible, comme dans l'application",
    aide: "Une feuille par onglet, libellés en français et valeurs telles qu'affichées. Pour relire, filtrer et partager. Ne se réimporte pas tel quel.",
  },
  {
    valeur: 'eba',
    titre: 'Modèles EBA, réimportable',
    aide: "Une feuille par modèle B_01.01 à B_99.01 avec les codes EBA, comme la remise ACPR. Se réimporte avec « Importer un fichier Excel ».",
  },
];

function telecharger(nom, octets) {
  const url = URL.createObjectURL(new Blob([octets], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const lien = document.createElement('a');
  lien.href = url;
  lien.download = nom;
  lien.click();
  URL.revokeObjectURL(url);
}

export default function ExportExcel({ annee, onFermer }) {
  const [donnees, setDonnees] = useState(null);
  const [erreur, setErreur] = useState('');
  const [format, setFormat] = useState('lisible');
  const [choix, setChoix] = useState(null); // null = tout le registre
  const [enCours, setEnCours] = useState(false);
  const refTout = useRef(null);

  useEffect(() => {
    let annule = false;
    chargerRegistre(annee)
      .then((d) => { if (!annule) setDonnees(d); })
      .catch((e) => { if (!annule) setErreur(`Lecture du registre impossible : ${e.code ? messageErreur(e) : e.message}`); });
    return () => { annule = true; };
  }, [annee]);

  useEffect(() => {
    const echap = (e) => { if (e.key === 'Escape') onFermer(); };
    document.addEventListener('keydown', echap);
    return () => document.removeEventListener('keydown', echap);
  }, [onFermer]);

  const tableaux = useMemo(() => (donnees ? tableauxEba(donnees, aujourdhui()) : null), [donnees]);
  const onglets = useMemo(() => {
    if (!donnees) return [];
    return format === 'eba' ? modelesEba(tableaux) : ongletsLisibles(donnees);
  }, [donnees, tableaux, format]);

  const selection = choix ?? onglets.map((o) => o.cle);
  const tout = selection.length === onglets.length;
  const totalLignes = onglets.filter((o) => selection.includes(o.cle)).reduce((n, o) => n + o.lignes, 0);

  useEffect(() => {
    if (refTout.current) refTout.current.indeterminate = selection.length > 0 && !tout;
  }, [selection.length, tout]);

  const changerFormat = (f) => { setFormat(f); setChoix(null); };
  const basculer = (cle) => {
    const suivant = selection.includes(cle) ? selection.filter((c) => c !== cle) : [...selection, cle];
    setChoix(suivant.length === onglets.length ? null : suivant);
  };

  const exporter = () => {
    setEnCours(true);
    setErreur('');
    try {
      const feuilles = format === 'eba' ? feuillesEba(tableaux, selection) : feuillesLisibles(donnees, selection);
      const partiel = tout ? '' : '_extrait';
      telecharger(`Registre_${annee}_${format === 'eba' ? 'EBA' : 'lisible'}${partiel}.xlsx`, classeurXlsx(feuilles));
      onFermer();
    } catch (e) {
      setErreur(`Export impossible : ${e.message}`);
    } finally {
      setEnCours(false);
    }
  };

  return (
    <dialog open className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 m-0 h-full max-h-none w-full max-w-none border-0 text-inherit" aria-modal="true" aria-labelledby="titre-export-excel">
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-gray-900 p-6 shadow-xl">
        <h4 id="titre-export-excel" className="text-lg font-semibold">Exporter le registre {annee} en Excel</h4>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
          Seul le contenu du registre est exporté : vos notes personnelles, l&apos;annuaire et les lignes en attente d&apos;import n&apos;y figurent pas.
        </p>

        <fieldset className="mt-5">
          <legend className="text-sm font-medium mb-2">Format</legend>
          <div className="grid sm:grid-cols-2 gap-3">
            {FORMATS.map((f) => (
              <label key={f.valeur} className={`flex gap-2 p-3 rounded-lg border cursor-pointer text-sm transition-colors ${format === f.valeur
                ? 'border-indigo-400 bg-indigo-50/60 dark:border-indigo-600 dark:bg-indigo-900/20'
                : 'border-gray-200 dark:border-gray-700 hover:border-gray-300'}`}>
                <input type="radio" name="format-excel" checked={format === f.valeur} onChange={() => changerFormat(f.valeur)} className="mt-0.5" />
                <span className="font-medium">
                  {f.titre}
                  <span className="block font-normal text-xs text-gray-500 dark:text-gray-400 mt-0.5">{f.aide}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="mt-5">
          <legend className="text-sm font-medium mb-2">{format === 'eba' ? 'Modèles' : 'Onglets'}</legend>
          {!donnees && !erreur && <p className="text-sm text-gray-500">Lecture du registre…</p>}
          {donnees && (
            <>
              <label className="flex items-center gap-2 py-1.5 text-sm font-medium cursor-pointer border-b border-gray-200 dark:border-gray-700 mb-1">
                <input ref={refTout} type="checkbox" checked={tout} onChange={() => setChoix(tout ? [] : null)} />
                <span>Tout le registre</span>
              </label>
              <ul className="list-none p-0 m-0 grid sm:grid-cols-2 gap-x-6">
                {onglets.map((o) => (
                  <li key={o.cle}>
                    <label className="flex items-start gap-2 py-1 text-sm cursor-pointer">
                      <input type="checkbox" checked={selection.includes(o.cle)} onChange={() => basculer(o.cle)} className="mt-1" />
                      <span className="flex-1 min-w-0">
                        <span className="text-xs text-gray-500 dark:text-gray-400 mr-1.5">{o.code}</span>{o.titre}
                      </span>
                      <span className={`text-xs tabular-nums mt-0.5 ${o.lignes ? 'text-gray-500 dark:text-gray-400' : 'text-gray-300 dark:text-gray-600'}`}>{nombre(o.lignes)}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}
        </fieldset>

        {erreur && <p className="mt-4 p-2 rounded-lg bg-red-50 dark:bg-red-900/30 text-sm text-red-700 dark:text-red-300">{erreur}</p>}

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {donnees && `${selection.length} feuille${selection.length > 1 ? 's' : ''} · ${nombre(totalLignes)} ligne${totalLignes > 1 ? 's' : ''}`}
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={onFermer} className="px-4 py-2 rounded-lg bg-gray-200 dark:bg-gray-700 hover:bg-gray-300">Annuler</button>
            <button type="button" onClick={exporter} disabled={!donnees || !selection.length || enCours}
              className="px-4 py-2 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50">
              {enCours ? 'Préparation…' : 'Télécharger'}
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}

ExportExcel.propTypes = {
  annee: PropTypes.number.isRequired,
  onFermer: PropTypes.func.isRequired,
};
