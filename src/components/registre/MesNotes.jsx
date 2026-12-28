// « Mes notes » : toutes les notes personnelles du compte connecté, tous registres confondus.
// Suivi « à traiter / traitée », filtres par registre et par tableau, recherche surlignée, et accès
// direct à la ligne annotée. Les notes ne sont visibles que par leur auteur.
import { useCallback, useEffect, useMemo, useState } from 'react';
import PropTypes from 'prop-types';
import { SECTIONS } from './registreConfig';
import { messageErreur } from './erreursBase';
import { chargerMesNotes, chargerTout, filtrerParRecherche, marquerNote, normaliser, supprimerNote } from './donnees';
import { libelleValeur } from './formulaire';
import ChampRecherche from './ChampRecherche';

const SECTION = Object.fromEntries(SECTIONS.map((s) => [s.key, s]));
const cleLigne = (section, ligne) => section.pk.map((c) => ligne[c]).join('|');
const date = (v) => new Date(v).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
const ETATS = [['a_traiter', 'À traiter'], ['traitees', 'Traitées'], ['', 'Toutes']];
const nombreNotes = (n) => `${n} note${n > 1 ? 's' : ''}`;
const dansLeRegistre = (annee) => (annee ? ` dans le registre ${annee}` : '');
// Note retenue par le filtre d'état : à traiter, traitées, ou toutes ('')
function correspondEtat(note, etat) {
  if (etat === 'a_traiter') return !note.traitee;
  if (etat === 'traitees') return note.traitee;
  return true;
}

// Filtres conservés pendant la session (retour depuis une note ouverte)
const CLE_FILTRES = 'dora-mes-notes-filtres';
// Seules des valeurs connues sont conservées et relues : un contenu altéré du stockage est ignoré
const ETATS_CONNUS = new Set(ETATS.map(([e]) => e));
function filtresValides(f) {
  const valide = {};
  if (typeof f?.etat === 'string' && ETATS_CONNUS.has(f.etat)) valide.etat = f.etat;
  if (typeof f?.annee === 'string' && /^(\d{4})?$/.test(f.annee)) valide.annee = f.annee;
  if (typeof f?.section === 'string' && (f.section === '' || Object.hasOwn(SECTION, f.section))) valide.section = f.section;
  if (typeof f?.recherche === 'string') valide.recherche = f.recherche.slice(0, 200);
  return valide;
}
function lireFiltres() {
  try { return filtresValides(JSON.parse(sessionStorage.getItem(CLE_FILTRES) ?? '{}')); } catch { return {}; }
}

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

// Texte de la note avec les mots recherchés surlignés (sans tenir compte des accents ni de la casse)
function Surligne({ texte, recherche }) {
  const mots = normaliser(recherche).split(/\s+/).filter(Boolean);
  if (!mots.length) return texte;
  const base = normaliser(texte);
  const zones = [];
  for (const m of mots) {
    for (let i = base.indexOf(m); i !== -1; i = base.indexOf(m, i + m.length)) zones.push([i, i + m.length]);
  }
  if (!zones.length) return texte;
  zones.sort((a, b) => a[0] - b[0]);
  const morceaux = [];
  let pos = 0;
  for (const [debut, fin] of zones) {
    if (debut < pos) continue;
    morceaux.push(texte.slice(pos, debut), <mark key={debut} className="bg-amber-200/80 dark:bg-amber-700/60 text-inherit rounded px-0.5">{texte.slice(debut, fin)}</mark>);
    pos = fin;
  }
  morceaux.push(texte.slice(pos));
  return morceaux;
}

export default function MesNotes({ onOuvrir, onChangement }) {
  const [notes, setNotes] = useState(null);
  const [libelles, setLibelles] = useState(new Map());
  const [erreur, setErreur] = useState('');
  const initial = useMemo(lireFiltres, []);
  const [etat, setEtat] = useState(initial.etat ?? 'a_traiter');
  const [annee, setAnnee] = useState(initial.annee ?? '');
  const [section, setSection] = useState(initial.section ?? '');
  const [recherche, setRecherche] = useState(initial.recherche ?? '');
  useEffect(() => {
    try {
      sessionStorage.setItem(CLE_FILTRES, JSON.stringify(filtresValides({ etat, annee: String(annee), section, recherche })));
    } catch { /* stockage indisponible */ }
  }, [etat, annee, section, recherche]);

  const charger = useCallback(async () => {
    const { data, error } = await chargerMesNotes();
    if (error) {
      setErreur(['42P01', 'PGRST205'].includes(error.code) || /registre_notes/.test(error.message ?? '')
        ? "Les notes personnelles ne sont pas encore installées dans la base : les migrations 20261015000000_notes_personnelles et 20261016000000_notes_suivi doivent être appliquées."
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

  // Filtres successifs : état, registre, puis tableau ; chaque compteur reflète les filtres précédents
  const toutes = notes || [];
  const textes = (n) => [n.texte, SECTION[n.section]?.title, libelles.get(n.id), `registre ${n.annee}`];
  const apresRecherche = filtrerParRecherche(toutes, recherche, textes);
  const parEtat = (liste, e) => liste.filter((n) => correspondEtat(n, e));
  const comptesEtat = Object.fromEntries(ETATS.map(([e]) => [e, parEtat(apresRecherche, e).length]));
  const apresEtat = parEtat(apresRecherche, etat);
  const annees = [...new Set(toutes.map((n) => n.annee))].sort((a, b) => b - a);
  const apresAnnee = apresEtat.filter((n) => !annee || n.annee === Number(annee));
  const comptesSection = apresAnnee.reduce((m, n) => m.set(n.section, (m.get(n.section) ?? 0) + 1), new Map());
  const affichees = apresAnnee.filter((n) => !section || n.section === section);
  const groupes = [...new Set(affichees.map((n) => n.annee))].sort((a, b) => b - a)
    .map((a) => [a, affichees.filter((n) => n.annee === a)]);

  const basculer = async (n) => {
    setNotes((liste) => liste.map((x) => (x.id === n.id ? { ...x, traitee: !n.traitee, traitee_le: n.traitee ? null : new Date().toISOString() } : x)));
    const { error } = await marquerNote(n.id, !n.traitee);
    if (error) {
      setErreur(messageErreur(error));
      await charger();
    }
    onChangement?.();
  };
  const supprimer = async (n) => {
    if (!globalThis.confirm('Supprimer définitivement cette note ?')) return;
    const { error } = await supprimerNote(n.id);
    if (error) setErreur(messageErreur(error));
    await charger();
    onChangement?.();
  };
  const reinitialiser = () => { setEtat(''); setAnnee(''); setSection(''); setRecherche(''); };

  if (notes === null) return <p className="text-sm opacity-70">Chargement de vos notes…</p>;

  const nb = (n, actif) => <span className={`ml-1.5 text-xs ${actif ? 'opacity-90' : 'opacity-60'}`}>{n}</span>;

  return (
    <div>
      <p className="text-sm opacity-80 mb-4 max-w-3xl">
        Vos notes personnelles sur les lignes des registres, visibles par vous seul et non transmises à l&apos;ACPR.
        Cochez une note quand le rappel est traité ; « Ouvrir » vous amène directement à la ligne annotée.
      </p>
      {erreur && <div className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300 text-sm">{erreur}</div>}

      {toutes.length === 0 && !erreur ? (
        <p className="p-4 rounded-lg bg-gray-50 dark:bg-gray-800 text-sm">
          Vous n&apos;avez encore aucune note. Pour en ajouter une, ouvrez une ligne d&apos;un registre et cliquez sur
          « ＋ Note personnelle » en bas du formulaire.
        </p>
      ) : (
        <div className="grid grid-cols-12 gap-6">
          {/* Tableaux du registre, comme le panneau de gauche d'un registre */}
          <aside className="col-span-12 md:col-span-3" aria-label="Tableaux">
            <p className="text-xs font-semibold uppercase tracking-wide opacity-60 mb-2">Tableaux</p>
            <ul className="list-none p-0 m-0 space-y-1">
              <li>
                <button type="button" onClick={() => setSection('')}
                  className={`w-full text-left px-3 py-2 rounded-lg text-sm flex justify-between gap-2 transition-colors ${!section
                    ? 'bg-indigo-50 dark:bg-indigo-900/30 font-medium' : 'hover:bg-gray-100/70 dark:hover:bg-gray-800/50'}`}>
                  <span>Tous les tableaux</span>
                  <span className="text-xs self-center opacity-60">{apresAnnee.length}</span>
                </button>
              </li>
              {SECTIONS.map((t) => {
                const n = comptesSection.get(t.key) ?? 0;
                return (
                  <li key={t.key}>
                    <button type="button" onClick={() => setSection(section === t.key ? '' : t.key)} disabled={!n && section !== t.key}
                      className={`w-full text-left px-3 py-2 rounded-lg text-sm flex justify-between gap-2 transition-colors disabled:opacity-40 disabled:cursor-default ${section === t.key
                        ? 'bg-indigo-50 dark:bg-indigo-900/30 font-medium' : 'enabled:hover:bg-gray-100/70 dark:enabled:hover:bg-gray-800/50'}`}>
                      <span>
                        <span className="block">{t.title}</span>
                        <span className="block text-xs opacity-50 font-normal">{t.code}</span>
                      </span>
                      {n > 0 && <span className="text-xs self-center text-amber-700 dark:text-amber-300">✎ {n}</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </aside>

          <div className="col-span-12 md:col-span-9">
        {/* État et registre */}
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div role="radiogroup" aria-label="Suivi des notes" className="inline-flex p-1 rounded-xl bg-gray-100 dark:bg-gray-800">
            {ETATS.map(([e, libelle]) => (
              <button key={e || 'toutes'} type="button" role="radio" aria-checked={etat === e} onClick={() => setEtat(e)}
                className={`px-3 py-1.5 rounded-lg text-sm transition-colors ${etat === e
                  ? 'bg-white dark:bg-gray-700 shadow font-medium' : 'opacity-70 hover:opacity-100'}`}>
                {libelle}{nb(comptesEtat[e], false)}
              </button>
            ))}
          </div>
          {annees.length > 1 && (
            <select aria-label="Registre des notes" value={annee} onChange={(e) => { setAnnee(e.target.value); setSection(''); }}
              className="px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm">
              <option value="">Tous les registres</option>
              {annees.map((a) => <option key={a} value={a}>Registre {a}</option>)}
            </select>
          )}
        </div>

        <ChampRecherche valeur={recherche} onChange={setRecherche} resultats={affichees.length} total={parEtat(toutes, etat).length}
          placeholder="Rechercher dans vos notes, un tableau, un contrat, un prestataire…" />

        {affichees.length === 0 ? (
          <div className="p-4 rounded-lg bg-gray-50 dark:bg-gray-800 text-sm flex flex-wrap items-center justify-between gap-3">
            <span>
              {etat === 'a_traiter' && !recherche.trim() && !section
                ? `Aucune note à traiter${dansLeRegistre(annee)} : tout est à jour.`
                : 'Aucune note ne correspond à ces filtres.'}
            </span>
            <button type="button" onClick={reinitialiser} className="text-indigo-700 dark:text-indigo-300 hover:underline">Afficher toutes les notes</button>
          </div>
        ) : (
          groupes.map(([a, liste]) => (
            <section key={a} className="mb-5">
              {(groupes.length > 1 || annees.length > 1) && (
                <h3 className="text-xs font-semibold uppercase tracking-wide opacity-60 mb-2">Registre {a} · {nombreNotes(liste.length)}</h3>
              )}
              <ul className="list-none p-0 m-0 divide-y dark:divide-gray-700 rounded-xl border dark:border-gray-700">
                {liste.map((n) => {
                  const libelle = libelles.get(n.id);
                  const supprimee = libelles.has(n.id) && libelle === null;
                  return (
                    <li key={n.id} className={`flex items-start gap-4 px-5 py-4 transition-colors ${n.traitee ? 'bg-gray-50/70 dark:bg-gray-800/30' : ''}`}>
                      <button type="button" onClick={() => basculer(n)} role="checkbox" aria-checked={n.traitee}
                        aria-label={n.traitee ? 'Marquer à traiter' : 'Marquer comme traitée'}
                        title={n.traitee ? 'Marquer à traiter' : 'Marquer comme traitée'}
                        className={`mt-0.5 w-5 h-5 shrink-0 rounded-full border-2 flex items-center justify-center text-xs transition-colors ${n.traitee
                          ? 'bg-green-600 border-green-600 text-white' : 'border-gray-300 dark:border-gray-500 hover:border-green-600'}`}>
                        {n.traitee ? '✓' : ''}
                      </button>
                      <div className="flex-1 min-w-0 flex flex-wrap gap-x-6 gap-y-2">
                        <div className="w-60 shrink-0 text-sm">
                          <span className="block font-medium">{SECTION[n.section]?.title ?? n.section}</span>
                          <span className={`block text-xs mt-0.5 ${supprimee ? 'text-red-700 dark:text-red-300' : 'opacity-70'}`}>
                            {supprimee ? 'Ligne supprimée du registre' : <Surligne texte={libelle ?? n.ligne} recherche={recherche} />}
                          </span>
                        </div>
                        <p className={`flex-1 min-w-[14rem] text-sm whitespace-pre-line ${n.traitee ? 'opacity-60' : ''}`}>
                          <Surligne texte={n.texte} recherche={recherche} />
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-2 shrink-0">
                        <span className="text-xs opacity-50">
                          {n.traitee && n.traitee_le ? `Traitée le ${date(n.traitee_le)}` : `Modifiée le ${date(n.modifie_le)}`}
                        </span>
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
            </section>
          ))
        )}
          </div>
        </div>
      )}
    </div>
  );
}

MesNotes.propTypes = {
  onOuvrir: PropTypes.func.isRequired,
  onChangement: PropTypes.func,
};
