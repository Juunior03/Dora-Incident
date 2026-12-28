// « Ajouter depuis l'annuaire » : choix de prestataires actifs de l'annuaire, absents du registre de
// l'année, dont l'identité est recopiée dans le tableau B_05.01 du registre
import { useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import { supabase } from '../../supabaseClient';
import { ANNUAIRE } from './registreConfig';
import { messageErreur } from './erreursBase';
import { chargerAnnuaire, filtrerParRecherche } from './donnees';
import ChampRecherche from './ChampRecherche';

const IDENTITE = ANNUAIRE.identite.map((f) => f.name);
const cleCode = (p) => `${p.code}|${p.type_code}`;

const libelleAjout = (n, annee) => {
  const pluriel = n > 1 ? 's' : '';
  return `Ajouter ${n || ''} prestataire${pluriel} au registre ${annee}`;
};

export default function AjoutDepuisAnnuaire({ annee, presents, onFermer, onAjoute }) {
  const [candidats, setCandidats] = useState(null);
  const [erreur, setErreur] = useState('');
  const [recherche, setRecherche] = useState('');
  const [choisis, setChoisis] = useState(new Set());
  const [enCours, setEnCours] = useState(false);

  useEffect(() => {
    const charger = async () => {
      const { data, error } = await chargerAnnuaire();
      if (error) {
        setErreur(messageErreur(error));
        setCandidats([]);
        return;
      }
      const dejaLa = new Set(presents.map(cleCode));
      setCandidats(data.filter((p) => p.statut === 'actif' && !dejaLa.has(cleCode(p))));
    };
    charger().catch((e) => {
      setErreur(messageErreur(e));
      setCandidats([]);
    });
  }, [presents]);

  const affiches = filtrerParRecherche(candidats || [], recherche, (p) => [p.nom_latin, p.raison_sociale, p.code, p.type_code, p.pays_siege, p.responsable_interne]);
  const basculer = (id) => setChoisis((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  const ajouter = async () => {
    setEnCours(true);
    setErreur('');
    const lignes = candidats.filter((p) => choisis.has(p.id))
      .map((p) => ({ ...Object.fromEntries(IDENTITE.map((c) => [c, p[c]])), annee }));
    const { error } = await supabase.from('ri_prestataires').insert(lignes);
    setEnCours(false);
    if (error) {
      setErreur(messageErreur(error));
      return;
    }
    onAjoute(lignes.length);
  };

  return (
    <dialog open className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 m-0 h-full max-h-none w-full max-w-none border-0 text-inherit" aria-modal="true" aria-labelledby="titre-ajout-annuaire">
      <div className="w-full max-w-3xl max-h-[85vh] flex flex-col rounded-2xl bg-white dark:bg-gray-900 p-6 shadow-xl">
        <h4 id="titre-ajout-annuaire" className="text-lg font-semibold">Ajouter au registre {annee} depuis l&apos;annuaire</h4>
        <p className="mt-1 mb-4 text-sm opacity-70">
          Prestataires actifs de l&apos;annuaire qui ne figurent pas encore dans ce registre. Leur identité est recopiée dans
          « Prestataires TIC » ; complétez ensuite les informations propres au registre (dépenses annuelles, monnaie,
          entreprise mère…). Les informations internes de l&apos;annuaire ne sont pas recopiées.
        </p>
        {candidats === null && <p className="text-sm opacity-70">Chargement…</p>}
        {candidats?.length === 0 && !erreur && (
          <p className="p-3 rounded-lg bg-gray-50 dark:bg-gray-800 text-sm">Tous les prestataires actifs de l&apos;annuaire figurent déjà dans ce registre.</p>
        )}
        {candidats && candidats.length > 0 && (
          <>
            <ChampRecherche valeur={recherche} onChange={setRecherche} resultats={affiches.length} total={candidats.length}
              placeholder={`Rechercher parmi ${candidats.length} prestataire${candidats.length > 1 ? 's' : ''} actif${candidats.length > 1 ? 's' : ''}`} />
            <ul className="flex-1 overflow-y-auto list-none p-0 m-0 divide-y dark:divide-gray-700 rounded-xl border dark:border-gray-700">
              {affiches.map((p) => (
                <li key={p.id}>
                  <label className="flex items-center gap-3 px-4 py-2.5 cursor-pointer hover:bg-indigo-50/60 dark:hover:bg-indigo-900/20">
                    <input type="checkbox" checked={choisis.has(p.id)} onChange={() => basculer(p.id)} />
                    <span className="flex-1 font-medium">
                      {p.nom_latin}
                      <span className="block text-xs font-normal opacity-60">{p.type_code} {p.code} · {p.pays_siege}{p.responsable_interne ? ` · ${p.responsable_interne}` : ''}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </>
        )}
        {erreur && <p className="mt-3 p-2 rounded-lg bg-red-50 dark:bg-red-900/30 text-sm text-red-700 dark:text-red-300">{erreur}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onFermer} className="px-4 py-2 rounded-lg bg-gray-200 dark:bg-gray-700 hover:bg-gray-300">Annuler</button>
          <button type="button" onClick={ajouter} disabled={!choisis.size || enCours}
            className="px-4 py-2 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50">
            {enCours ? 'Ajout…' : libelleAjout(choisis.size, annee)}
          </button>
        </div>
      </div>
    </dialog>
  );
}

AjoutDepuisAnnuaire.propTypes = {
  annee: PropTypes.number.isRequired,
  presents: PropTypes.array.isRequired,
  onFermer: PropTypes.func.isRequired,
  onAjoute: PropTypes.func.isRequired,
};
