// « Mes notes » : toutes les notes personnelles du compte connecté, tous registres confondus, avec un
// accès direct à la ligne annotée. Les notes ne sont visibles que par leur auteur.
import { useCallback, useEffect, useMemo, useState } from 'react';
import PropTypes from 'prop-types';
import { SECTIONS } from './registreConfig';
import { messageErreur } from './erreursBase';
import { chargerMesNotes, chargerTout, filtrerParRecherche, supprimerNote } from './donnees';
import { libelleValeur } from './formulaire';
import ChampRecherche from './ChampRecherche';

const SECTION = Object.fromEntries(SECTIONS.map((s) => [s.key, s]));
const cleLigne = (section, ligne) => section.pk.map((c) => ligne[c]).join('|');
const date = (v) => new Date(v).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

// Libellé lisible des lignes annotées : lignes des tableaux concernés et des tableaux qu'ils citent
async function decrireLignes(notes) {
  const cache = new Map();
  const lire = (table, annee) => {
    const cle = `${annee}|${table}`;
    if (!cache.has(cle)) cache.set(cle, chargerTout(table, annee).then((r) => r.data || []));
    return cache.get(cle);
  };
  const libelles = new Map();
  for (const n of notes) {
    const section = SECTION[n.section];
    if (!section) continue;
    const lignes = await lire(section.table, n.annee);
    const ligne = lignes.find((l) => cleLigne(section, l) === n.ligne);
    if (!ligne) {
      libelles.set(n.id, null); // ligne supprimée du registre
      continue;
    }
    const champs = section.fields.filter((f) => f.list).slice(0, 3);
    const valeurs = [];
    for (const f of champs) {
      const fkLignes = f.type === 'fk' ? await lire(f.fk.table, n.annee) : [];
      valeurs.push(libelleValeur(f, ligne[f.name], fkLignes));
    }
    libelles.set(n.id, valeurs.filter((v) => v !== '—').join(' · ') || n.ligne);
  }
  return libelles;
}

export default function MesNotes({ onOuvrir }) {
  const [notes, setNotes] = useState(null);
  const [libelles, setLibelles] = useState(new Map());
  const [erreur, setErreur] = useState('');
  const [recherche, setRecherche] = useState('');
  const [annee, setAnnee] = useState('');

  const charger = useCallback(async () => {
    const { data, error } = await chargerMesNotes();
    if (error) {
      setErreur(['42P01', 'PGRST205'].includes(error.code) || /registre_notes/.test(error.message ?? '')
        ? "Les notes personnelles ne sont pas encore installées dans la base : la migration 20261015000000_notes_personnelles doit être appliquée."
        : messageErreur(error));
      setNotes([]);
      return;
    }
    setNotes(data);
    setLibelles(await decrireLignes(data));
  }, []);
  useEffect(() => {
    charger();
  }, [charger]);

  const annees = useMemo(() => [...new Set((notes || []).map((n) => n.annee))].sort((a, b) => b - a), [notes]);
  const parAnnee = (notes || []).filter((n) => !annee || n.annee === Number(annee));
  const affichees = filtrerParRecherche(parAnnee, recherche,
    (n) => [n.texte, SECTION[n.section]?.title, libelles.get(n.id), n.ligne, `registre ${n.annee}`]);

  const supprimer = async (n) => {
    if (!globalThis.confirm('Supprimer définitivement cette note ?')) return;
    const { error } = await supprimerNote(n.id);
    if (error) setErreur(messageErreur(error));
    await charger();
  };

  if (notes === null) return <p className="text-sm opacity-70">Chargement de vos notes…</p>;

  return (
    <div>
      <p className="text-sm opacity-80 mb-4 max-w-3xl">
        Vos notes personnelles sur les lignes des registres. Elles ne sont visibles que par vous et ne sont pas
        transmises à l&apos;ACPR. « Ouvrir » vous amène directement à la ligne annotée.
      </p>
      {erreur && <div className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300 text-sm">{erreur}</div>}

      {notes.length === 0 && !erreur ? (
        <p className="p-4 rounded-lg bg-gray-50 dark:bg-gray-800 text-sm">
          Vous n&apos;avez encore aucune note. Pour en ajouter une, ouvrez une ligne d&apos;un registre et cliquez sur
          « ＋ Note personnelle » en bas du formulaire.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-start gap-3">
            {annees.length > 1 && (
              <select aria-label="Registre" value={annee} onChange={(e) => setAnnee(e.target.value)}
                className="px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm">
                <option value="">Tous les registres</option>
                {annees.map((a) => <option key={a} value={a}>Registre {a}</option>)}
              </select>
            )}
            <div className="flex-1">
              <ChampRecherche valeur={recherche} onChange={setRecherche} resultats={affichees.length} total={parAnnee.length}
                placeholder="Rechercher dans vos notes, un tableau, une ligne…" />
            </div>
          </div>
          {affichees.length === 0 ? (
            <p className="p-4 rounded-lg bg-gray-50 dark:bg-gray-800 text-sm">Aucune note ne correspond à « {recherche.trim()} ».</p>
          ) : (
            <ul className="list-none p-0 m-0 divide-y dark:divide-gray-700 rounded-xl border dark:border-gray-700">
              {affichees.map((n) => {
                const libelle = libelles.get(n.id);
                const supprimee = libelles.has(n.id) && libelle === null;
                return (
                  <li key={n.id} className="flex flex-wrap items-start gap-x-6 gap-y-2 px-5 py-4">
                    <div className="w-60 shrink-0 text-sm">
                      <span className="block font-medium">{SECTION[n.section]?.title ?? n.section}</span>
                      <span className="block text-xs opacity-60">Registre {n.annee}</span>
                      <span className={`block text-xs mt-1 ${supprimee ? 'text-red-700 dark:text-red-300' : 'opacity-80'}`}>
                        {supprimee ? 'Ligne supprimée du registre' : libelle ?? n.ligne}
                      </span>
                    </div>
                    <p className="flex-1 min-w-[16rem] text-sm whitespace-pre-line">{n.texte}</p>
                    <div className="flex flex-col items-end gap-2 shrink-0">
                      <span className="text-xs opacity-50">Modifiée le {date(n.modifie_le)}</span>
                      <span className="flex gap-2">
                        {!supprimee && (
                          <button type="button" onClick={() => onOuvrir(n)}
                            className="px-3 py-1 rounded-lg text-xs bg-indigo-600 text-white hover:bg-indigo-700">
                            Ouvrir
                          </button>
                        )}
                        <button type="button" onClick={() => supprimer(n)}
                          className="px-3 py-1 rounded-lg text-xs bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300 hover:bg-red-100">
                          Supprimer
                        </button>
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

MesNotes.propTypes = {
  onOuvrir: PropTypes.func.isRequired,
};
